// Numbered marks on the 3D preview (#235). The objects and their ids come from the plan's list; the page
// says what the fixed camera can actually see of each, by casting rays; the badges are drawn over the
// screenshot without Chrome, so the picture underneath is the unmarked preview's.
import type { Floor, Rect } from '../core/spec.ts';
import { badgeSvg, placeBadges, type Mark, type Target, type Unlabelled } from './marks.ts';
import { DEFAULT_MAX_MARKS, MARK_KINDS, PRIORITY, planObjects, wallIds, type MarkKind } from './render-marks.ts';

export const ISO_MARK_KINDS: MarkKind[] = ['items', 'openings', 'stairs'];
const BADGE = 9.5;

/** How the page finds one object: by the uid or src its meshes carry, or, for a window (drawn into its
 *  wall's shared mesh), by where a window surface is hit. */
export interface IsoTarget {
  id: string; kind: string; name: string; group: MarkKind;
  key?: string;
  window?: { a: [number, number]; b: [number, number]; half: number; z0: number; z1: number };
}
export interface Seen { id: string; kind: string; anchor: [number, number]; box: Rect }   // in image pixels

export function isoTargets(f: Floor, raw: any, kinds: MarkKind[] = ISO_MARK_KINDS): IsoTarget[] {
  // the plan's openings come wall by wall in f.walls' order, then each wall's ops
  const ops = f.walls.flatMap(w => { const ids = wallIds(raw, f.id, w).openings; return w.ops.map((op, i) => ({ w, op, src: ids[i]?.src })); });
  let next = 0;
  return planObjects(f, raw, ['walls', 'furniture', 'devices']).flatMap((o): IsoTarget[] => {
    const opening = o.group === 'openings' ? ops[next++] : undefined;
    if (!kinds.includes(o.group)) return [];
    const base = { id: o.id, kind: o.kind, name: o.name, group: o.group };
    if (!opening) return [{ ...base, key: o.id }];
    const { w, op, src } = opening;
    if (op.kind !== 'window') return [{ ...base, key: src }];
    const [x0, y0, x1, y1] = w.rect, t = w.thickness ?? (w.horiz ? y1 - y0 : x1 - x0);
    const at = (u: number): [number, number] => {
      if (w.angle != null) { const r = w.angle * Math.PI / 180; return [w.origin![0] + u * Math.cos(r), w.origin![1] + u * Math.sin(r)]; }
      return w.horiz ? [u, (y0 + y1) / 2] : [(x0 + x1) / 2, u];
    };
    const sill = f.z + Number(op.sill ?? 0);
    return [{ ...base, window: { a: at(op.a), b: at(op.b), half: t / 2, z0: sill, z1: f.z + f.height } }];
  });
}

/** Runs in the preview page (self-contained: it is serialised). Samples each object's surfaces, casts a
 *  ray from the camera through each sample and keeps those where the object itself is what shows. */
export function seenInPage(targets: IsoTarget[]): { id: string; kind: string; anchor: [number, number]; box: [number, number, number, number] }[] {
  const { vp } = (globalThis as any).studio;
  const rect = vp.renderer.domElement.getBoundingClientRect();
  const Vector = vp.persp.position.constructor;
  vp.root.updateMatrixWorld(true);
  vp.camera.updateMatrixWorld(true);
  const screen = (v: any): [number, number] => { const p = v.clone().project(vp.camera); return [(p.x + 1) / 2 * rect.width, (1 - p.y) / 2 * rect.height]; };
  const matches = (x: any, key: string) => x.src === key || x.uid === key || String(x.uid ?? '').startsWith(key + '/');
  const inWindow = (w: NonNullable<IsoTarget['window']>, [x, y, z]: number[]) => {
    const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], L = Math.hypot(dx, dy) || 1;
    const along = ((x - w.a[0]) * dx + (y - w.a[1]) * dy) / L, off = Math.abs((x - w.a[0]) * dy - (y - w.a[1]) * dx) / L;
    return along >= -.02 && along <= L + .02 && off <= w.half + .08 && z >= w.z0 - .05 && z <= w.z1 + .05;
  };
  // What shows at a screen point: vp.pick's rules, and also the furniture's cut. Its clipping plane
  // hides geometry a ray still hits: that counts as the item only where the item has its lid on.
  const here = vp.floors[vp.floor]?.id;
  const Point = vp.persp.position.clone().set(0, 0, 0).constructor;
  const shows = (x: number, y: number): { extras: any; point: number[] } | null => {
    const r = vp.raycaster;
    r.setFromCamera({ x: x / rect.width * 2 - 1, y: 1 - y / rect.height * 2 }, vp.camera);
    for (const h of r.intersectObjects(vp.model.children, true)) {
      let info: any = null, floor: string | undefined, lidded = false, visible = true;
      for (let o = h.object; o; o = o.parent) {
        const u = o.userData ?? {};
        if (!o.visible) visible = false;
        if (!info && (u.uid || u.src)) info = u;
        if (u.capMesh?.visible) lidded = true;
        floor ??= typeof u.exterior === 'string' ? u.exterior : u.floor !== undefined ? String(u.floor) : undefined;
      }
      if (!visible || h.object.userData.cutPatched && vp.cutaway.hides(h.point)) continue;
      const material = [h.object.material].flat()[0];
      if (!lidded && material?.clippingPlanes?.some((p: any) => p.distanceToPoint(new Point().copy(h.point)) < 0)) continue;
      const extras = info ?? h.object.userData;
      if (!vp.site && extras.role !== 'ground_item' && floor !== here) continue;
      return { extras, point: [h.point.x, -h.point.z, h.point.y] };
    }
    return null;
  };
  const out: ReturnType<typeof seenInPage> = [];
  for (const t of targets) {
    const samples: [number, number][] = [];
    if (t.window) {
      const w = t.window;
      const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], L = Math.hypot(dx, dy) || 1;
      // on the wall's centre line and on both faces: recessed glass shows from one of them
      for (const off of [-w.half, 0, w.half]) for (let i = 1; i < 6; i++) for (let j = 1; j < 24; j++) {
        const x = w.a[0] + dx * i / 6 - dy / L * off, y = w.a[1] + dy * i / 6 + dx / L * off, z = w.z0 + (w.z1 - w.z0) * j / 24;
        samples.push(screen(vp.root.localToWorld(new Vector(x, y, z))));   // the root turns house axes (z up) to the world's
      }
    } else if (t.key) {
      for (const o of vp.objectsWhere((x: any) => matches(x, t.key!))) o.traverse((m: any) => {
        const pos = m.isMesh ? m.geometry?.attributes?.position : undefined;
        if (!pos) return;
        const index = m.geometry.index, triangles = (index?.count ?? pos.count) / 3;
        const step = Math.max(1, Math.floor(triangles / 24));
        for (let i = 0; i < triangles; i += step) {
          const c = new Vector();
          for (let k = 0; k < 3; k++) c.add(new Vector().fromBufferAttribute(pos, index ? index.getX(i * 3 + k) : i * 3 + k));
          samples.push(screen(c.multiplyScalar(1 / 3).applyMatrix4(m.matrixWorld)));
        }
      });
    }
    const hits: [number, number][] = [];
    const every = t.window ? 1 : Math.max(1, Math.floor(samples.length / 80));
    for (let i = 0; i < samples.length && hits.length < 24; i += every) {
      const [x, y] = samples[i];
      if (x < 1 || y < 1 || x > rect.width - 1 || y > rect.height - 1) continue;
      const hit = shows(x, y);
      if (!hit) continue;
      const own = t.window ? hit.extras.role === 'window' && inWindow(t.window, hit.point) : matches(hit.extras, t.key!);
      if (own) hits.push([x, y]);
    }
    if (!hits.length) continue;
    const mx = hits.reduce((s, p) => s + p[0], 0) / hits.length, my = hits.reduce((s, p) => s + p[1], 0) / hits.length;
    const anchor = hits.reduce((a, p) => Math.hypot(p[0] - mx, p[1] - my) < Math.hypot(a[0] - mx, a[1] - my) ? p : a);
    out.push({ id: t.id, kind: t.kind, anchor, box: [Math.min(...hits.map(p => p[0])), Math.min(...hits.map(p => p[1])),
      Math.max(...hits.map(p => p[0])), Math.max(...hits.map(p => p[1]))] });
  }
  return out;
}

/** Numbers what was seen (top to bottom, left to right, in bands of the picture's height, so the same
 *  at any width) and draws the badges over the screenshot. */
export function markIso(png: Uint8Array, width: number, height: number, targets: IsoTarget[], seen: Seen[], opt: { max?: number; family: string }):
  { svg: string; marks: Mark[]; unlabelled?: Unlabelled; hidden?: { count: number; ids: string[] } } {
  const band = (y: number) => Math.round(y / height * 20);
  const found = targets.flatMap(t => {
    const s = seen.find(x => x.id === t.id && x.kind === t.kind);
    return s ? [{ ...t, ...s }] : [];
  }).sort((a, b) => band(a.anchor[1]) - band(b.anchor[1]) || a.anchor[0] - b.anchor[0] || (a.id < b.id ? -1 : 1))
    .map((o, i) => ({ ...o, n: i + 1 }));
  const chosen = [...found].sort((a, b) => PRIORITY[a.group] - PRIORITY[b.group] || a.n - b.n).slice(0, opt.max ?? DEFAULT_MAX_MARKS);
  const boxes: Target[] = chosen.map(o => ({ key: String(o.n), anchor: o.anchor, box: o.box }));
  const placed = placeBadges(boxes, width, height, BADGE);
  const shown = chosen.filter(o => placed.has(String(o.n))).sort((a, b) => a.n - b.n);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">` +
    `<image x="0" y="0" width="${width}" height="${height}" href="data:image/png;base64,${Buffer.from(png).toString('base64')}"/>` +
    shown.map(o => badgeSvg(o.n, placed.get(String(o.n))!, o.anchor, BADGE, opt.family)).join('') + '</svg>';
  const left = found.filter(o => !placed.has(String(o.n)));
  const unseen = targets.filter(t => !found.some(o => o.id === t.id && o.kind === t.kind));
  return { svg, marks: shown.map(({ n, id, kind, name }) => ({ n, id, kind, name })),
    ...(left.length ? { unlabelled: { count: left.length, ids: left.slice(0, 6).map(o => o.id),
      hint: `narrow with --focus <item>, pick --mark-kinds (${MARK_KINDS.slice(0, 3).join(',')}), or raise --max-marks or --width` } } : {}),
    ...(unseen.length ? { hidden: { count: unseen.length, ids: unseen.slice(0, 6).map(t => t.id) } } : {}) };
}

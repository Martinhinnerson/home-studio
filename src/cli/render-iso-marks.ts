// Numbered marks on the 3D preview (#235). The objects and their ids come from the plan's list; the page
// says what the fixed camera can actually see of each, by casting rays; the badges are drawn over the
// screenshot without Chrome, so the picture underneath is the unmarked preview's.
import type { Floor, Rect } from '../core/spec.ts';
import { arcPoint } from '../geom/arc.ts';
import { badgeSvg, placeBadges, type Mark, type Target, type Unlabelled } from './marks.ts';
import { DEFAULT_MAX_MARKS, MARK_KINDS, PRIORITY, planObjects, wallIds, type MarkKind } from './render-marks.ts';

export const ISO_MARK_KINDS: MarkKind[] = ['items', 'openings', 'stairs'];
const BADGE = 9.5;

/** How the page finds one object: by the uid or src its meshes carry, or, for a window (drawn into its
 *  wall's shared mesh), by where a window surface is hit. */
export interface IsoTarget {
  id: string; kind: string; name: string; group: MarkKind;
  key?: string;
  window?: { a: [number, number]; b: [number, number]; half: number; z0: number; z1: number; along?: [number, number][] };   // along: the points of a curved wall's opening, a to b
}
export interface Seen { id: string; kind: string; anchor: [number, number]; box: Rect }   // in image pixels

export function isoTargets(f: Floor, raw: any, kinds: MarkKind[] = ISO_MARK_KINDS): IsoTarget[] {
  // the plan's openings come wall by wall in f.walls' order, then each wall's ops
  const ops = f.walls.flatMap(w => { const ids = wallIds(raw, f.id, w).openings; return w.ops.map((op, i) => ({ w, op, src: ids[i]?.src })); });
  let next = 0;
  const targets = planObjects(f, raw, ['walls', 'furniture', 'devices']).flatMap((o): IsoTarget[] => {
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
    const sill = f.z + Number(op.sill ?? 0), heights = { half: t / 2, z0: sill, z1: f.z + f.height };
    if (w.arc) {
      const n = Math.max(2, Math.ceil((op.b - op.a) / .25));
      const along = Array.from({ length: n + 1 }, (_, i) => arcPoint(w.arc!, op.a + (op.b - op.a) * i / n, 0) as [number, number]);
      return [{ ...base, window: { a: along[0], b: along[n], along, ...heights } }];
    }
    return [{ ...base, window: { a: at(op.a), b: at(op.b), ...heights } }];
  });
  // a thing the plan cannot draw (a house model with no size of its own) still shows in 3D
  if (kinds.includes('items')) for (const [kind, list] of [['item', f.furniture], ['device', f.devices]] as const) {
    for (const it of list) if (!targets.some(t => t.key === it.uid)) targets.push({ id: it.uid, kind, name: it.name ?? it.type, group: 'items', key: it.uid });
  }
  return targets;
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
  const pieces = (w: NonNullable<IsoTarget['window']>) => w.along ? w.along.slice(1).map((b, i) => [w.along![i], b]) : [[w.a, w.b]];
  const inWindow = (w: NonNullable<IsoTarget['window']>, [x, y, z]: number[]) => z >= w.z0 - .05 && z <= w.z1 + .05 && pieces(w).some(([a, b]) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
    const along = ((x - a[0]) * dx + (y - a[1]) * dy) / L, off = Math.abs((x - a[0]) * dy - (y - a[1]) * dx) / L;
    return along >= -.02 && along <= L + .02 && off <= w.half + .08;
  });
  // a pane of glass hides nothing: the ray goes on to what shows through it
  const glass = (h: any) => {
    const m = [h.object.material].flat()[h.face?.materialIndex ?? 0];
    return !!m && (!!m.userData?.glass || m.name === 'Glass' || m.name === 'Glas' || m.transparent && m.opacity < .8);
  };
  // What shows at a screen point: vp.pick's rules. With X-ray on (--xray) the ray goes on through what is
  // see-through, unless that is the thing looked for.
  const here = vp.floors[vp.floor]?.id;
  const shows = (x: number, y: number, wanted: (extras: any, point: number[]) => boolean): { extras: any; point: number[] } | null => {
    const r = vp.raycaster;
    r.setFromCamera({ x: x / rect.width * 2 - 1, y: 1 - y / rect.height * 2 }, vp.camera);
    for (const h of r.intersectObjects(vp.model.children, true)) {
      let info: any = null, floor: string | undefined, visible = true;
      for (let o = h.object; o; o = o.parent) {
        const u = o.userData ?? {};
        if (!o.visible) visible = false;
        if (!info && (u.uid || u.src)) info = u;
        floor ??= typeof u.exterior === 'string' ? u.exterior : u.floor !== undefined ? String(u.floor) : undefined;
      }
      // an undrawn material: the rooms' plates, which lie just over the floor and would hide every rug
      if ([h.object.material].flat()[h.face?.materialIndex ?? 0]?.visible === false) continue;
      if (!visible || h.object.userData.cutPatched && vp.cutaway.hides(h.point)) continue;
      const extras = info ?? h.object.userData;
      if (!vp.site && extras.role !== 'ground_item' && floor !== here) continue;
      const point = [h.point.x, -h.point.z, h.point.y];
      if ((glass(h) || vp.xray?.on && vp.xray.passes(h.object, h.point)) && !wanted(extras, point)) continue;
      return { extras, point };
    }
    return null;
  };
  const out: ReturnType<typeof seenInPage> = [];
  for (const t of targets) {
    const samples: [number, number][] = [];
    if (t.window) {
      const w = t.window;
      // on the wall's centre line and on both faces: recessed glass shows from one of them
      for (const [a, b] of pieces(w)) {
        const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, steps = w.along ? 2 : 6;
        for (const off of [-w.half, 0, w.half]) for (let i = 1; i < steps; i++) for (let j = 1; j < 24; j++) {
          const x = a[0] + dx * i / steps - dy / L * off, y = a[1] + dy * i / steps + dx / L * off, z = w.z0 + (w.z1 - w.z0) * j / 24;
          samples.push(screen(vp.root.localToWorld(new Vector(x, y, z))));   // the root turns house axes (z up) to the world's
        }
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
    const own = (extras: any, point: number[]) => t.window ? extras.role === 'window' && inWindow(t.window, point) : matches(extras, t.key!);
    const every = t.window ? 1 : Math.max(1, Math.floor(samples.length / 80));
    for (let i = 0; i < samples.length && hits.length < 24; i += every) {
      const [x, y] = samples[i];
      if (x < 1 || y < 1 || x > rect.width - 1 || y > rect.height - 1) continue;
      const hit = shows(x, y, own);
      if (hit && own(hit.extras, hit.point)) hits.push([x, y]);
    }
    if (!hits.length) continue;
    const mx = hits.reduce((s, p) => s + p[0], 0) / hits.length, my = hits.reduce((s, p) => s + p[1], 0) / hits.length;
    const anchor = hits.reduce((a, p) => Math.hypot(p[0] - mx, p[1] - my) < Math.hypot(a[0] - mx, a[1] - my) ? p : a);
    out.push({ id: t.id, kind: t.kind, anchor, box: [Math.min(...hits.map(p => p[0])), Math.min(...hits.map(p => p[1])),
      Math.max(...hits.map(p => p[0])), Math.max(...hits.map(p => p[1]))] });
  }
  return out;
}

/** The 3D ID map (--idmap): runs in a preview page whose canvas has no antialiasing (self-contained: it is
 *  serialised). Every object's surfaces get its own unlit colour, everything else of the model black, and one
 *  frame is drawn straight to the canvas: no tone mapping, lights, shadows, fog, blending or colour change
 *  after the colour is written. With X-ray on, what is see-through is left out. */
export function idMapInPage({ targets, colours }: { targets: IsoTarget[]; colours: string[] }): { png: string; pixels: [string, number][] } {
  const { vp } = (globalThis as any).studio;
  const gl = vp.renderer;
  vp.root.updateMatrixWorld(true);
  const matches = (x: any, key: string) => x.src === key || x.uid === key || String(x.uid ?? '').startsWith(key + '/');
  const rgb = (hex: string) => [1, 3, 5].map(i => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(8)).join(',');
  // a window is part of its wall's shared mesh: its colour goes by where the surface is, in house metres
  const windows = targets.flatMap((t, i) => {
    if (!t.window) return [];
    const w = t.window, points = w.along ?? [w.a, w.b], f = (n: number) => n.toFixed(5);
    return points.slice(1).map((b, k) => {
      const a = points[k], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
      const along = `((p.x - (${f(a[0])})) * (${f(dx)}) + (p.y - (${f(a[1])})) * (${f(dy)})) / ${f(L)}`;
      const off = `abs((p.x - (${f(a[0])})) * (${f(dy)}) - (p.y - (${f(a[1])})) * (${f(dx)})) / ${f(L)}`;
      return `{ float u = ${along}; if (u >= -0.02 && u <= ${f(L + .02)} && ${off} <= ${f(w.half + .08)} && p.z >= ${f(w.z0 - .05)} && p.z <= ${f(w.z1 + .05)}) c = vec3(${rgb(colours[i])}); }`;
    });
  }).join('\n');
  const panes: any[] = [];
  const paint = (material: any, colour: string, byWindow: boolean) => {
    const c = material.clone();
    if (material.userData?.glass || material.name === 'Glass' || material.name === 'Glas' || material.transparent && material.opacity < .8) panes.push(c);
    const before = material.onBeforeCompile, key = material.customProgramCacheKey();
    c.onBeforeCompile = function (this: unknown, shader: any, renderer: unknown) {
      before.call(this, shader, renderer);     // what cuts a lowered wall stays
      const end = shader.fragmentShader.lastIndexOf('}');
      const write = byWindow ? `vec3 p = vec3(vIdAt.x, -vIdAt.z, vIdAt.y); vec3 c = vec3(0.0);\n${windows}\ngl_FragColor = vec4(c, 1.0);` : `gl_FragColor = vec4(${rgb(colour)}, 1.0);`;
      shader.fragmentShader = (byWindow ? 'varying vec3 vIdAt;\n' : '') + shader.fragmentShader.slice(0, end) + '{ ' + write + ' }\n}';
      if (byWindow) shader.vertexShader = 'varying vec3 vIdAt;\n' + shader.vertexShader.replace('#include <project_vertex>',
        '#include <project_vertex>\nvIdAt = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    };
    c.customProgramCacheKey = () => `${key}|id ${byWindow ? 'window' : colour}`;
    if (c.transparent && c.opacity < .05) c.visible = false;     // a part faded out of the picture
    Object.assign(c, { transparent: false, blending: 0 /* none */, depthWrite: true, depthTest: true, toneMapped: false, fog: false, dithering: false, alphaToCoverage: false, premultipliedAlpha: false });
    if (c.transmission) c.transmission = 0;
    return c;
  };
  const model = new Set<any>();
  vp.model.traverse((o: any) => model.add(o));
  const jobs: [any, any][] = [];
  vp.scene.traverse((o: any) => {
    if (!(o.isMesh || o.isLine || o.isPoints || o.isSprite)) return;
    if (!model.has(o) || !o.isMesh) { o.layers.disableAll(); return; }     // helpers, sky, lines: not drawn (their children still are)
    let role: string | undefined, target = -1;
    for (let p = o; p && p !== vp.model.parent; p = p.parent) {
      const u = p.userData ?? {};
      role ??= u.role;
      if (target < 0 && (u.uid || u.src)) target = targets.findIndex(t => t.key && matches(u, t.key));
    }
    if (vp.xray?.on && vp.xray.passes(o, o.position)) { o.layers.disableAll(); return; }
    const byWindow = target < 0 && role === 'window' && !!windows;
    const colour = target < 0 ? '#000000' : colours[target];
    const painted = [o.material].flat().map(m => paint(m, colour, byWindow));
    jobs.push([o, Array.isArray(o.material) ? painted : painted[0]]);
  });
  for (const [mesh, material] of jobs) mesh.material = material;
  gl.setPixelRatio(1);
  gl.toneMapping = 0;                 // none
  gl.shadowMap.enabled = false;
  gl.setClearColor(0x000000, 1);
  gl.setRenderTarget(null);
  vp.scene.background = null;
  vp.scene.fog = null;
  vp.scene.overrideMaterial = null;
  const context = gl.getContext(), w = context.drawingBufferWidth, h = context.drawingBufferHeight;
  const frame = () => {
    gl.clear();
    gl.render(vp.scene, vp.camera);
    const data = new Uint8Array(w * h * 4);
    context.readPixels(0, 0, w, h, context.RGBA, context.UNSIGNED_BYTE, data);
    return data;
  };
  // Twice: with the panes of glass, and without them. What shows through glass keeps its own colour; where
  // there is nothing of the legend behind a pane, the pane's (its window's) colour stays.
  const withGlass = frame();
  for (const m of panes) m.visible = false;
  const through = frame();
  const out = new ImageData(w, h), count = new Map<number, number>();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, from = through[i] || through[i + 1] || through[i + 2] ? through : withGlass;
    const k = from[i] << 16 | from[i + 1] << 8 | from[i + 2];
    count.set(k, (count.get(k) ?? 0) + 1);
    out.data.set([from[i], from[i + 1], from[i + 2], 255], ((h - 1 - y) * w + x) * 4);   // WebGL reads from the bottom up
  }
  const sheet = document.createElement('canvas');
  sheet.width = w; sheet.height = h;
  sheet.getContext('2d')!.putImageData(out, 0, 0);
  const png = sheet.toDataURL('image/png').split(',')[1];
  return { png, pixels: [...count].map(([k, n]) => ['#' + k.toString(16).padStart(6, '0'), n]) };
}

/** The colour lookup of a 3D ID map: the objects that got a pixel. A colour that is none of them is an error. */
export function isoColours(targets: IsoTarget[], colours: string[], pixels: [string, number][], marks: Mark[]) {
  const out: Record<string, { id: string; kind: string; n?: number }> = {};
  for (const [colour] of pixels.slice().sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (colour === '#000000') continue;
    const t = targets[colours.indexOf(colour)];
    if (!t) throw Error(`The ID map came out with a blended colour ${colour}: this graphics setup cannot draw exact colours`);
    const mark = marks.find(m => m.id === t.id && m.kind === t.kind);
    out[colour] = { id: t.id, kind: t.kind, ...(mark ? { n: mark.n } : {}) };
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

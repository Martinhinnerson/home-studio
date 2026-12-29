// Roof windows from the Openings tool (#202): with "Roof window" chosen, the roof under the pointer
// (picked in 3D; in the plan the viewed floor's roof whose walls hold the pointer) shows a ghost of
// the window centred on the pointer in the slope it is over, and a click writes roof_window.add.
import { saidIn } from '../core/display-units.ts';
import type { House, Roof } from '../core/spec.ts';
import { roofInfo } from '../core/ops/roof.ts';
import { roofIndexOfSrc, roofRef } from '../core/roof-level.ts';
import { slopeOf } from '../geom/dormer.ts';
import { gableShape } from '../geom/gable-shape.ts';
import type { EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { ACCENT, DRAW, polyline } from './overlay.ts';
import type { P } from './snap.ts';
import { dryRun } from './tool-dry.ts';
import { toolOverlay } from './tool-overlay.ts';
import { docHouse } from './tool-roof.ts';
import { t } from './i18n.ts';

type P3 = [number, number, number];
const r2 = (v: number) => Math.round(v * 100) / 100;
const r05 = (v: number) => Math.round(v * 20) / 20;
export const ROOF_WINDOW_SIZE = { width: 0.78, height: 1.18 };

export interface RoofWindowSpot { i: number; roof: Roof; side: string; at: number; up: number; width: number; height: number; corners: P3[]; cmd: EditCommand }

/** Where a roof window centred on plan point p would go on roof i: the slope it is over, `at` along the
 *  ridge and `up` the slope (5 cm steps), and its four corners on the roof (house coordinates). Null
 *  for a flat roof or a point outside the roof's walls. */
export function roofWindowSpot(h: House, i: number, p: P, size = ROOF_WINDOW_SIZE): RoofWindowSpot | null {
  const roof = h.site.roofs[i], info = roofInfo(h, i);
  if (!roof || !info || roof.type === 'flat') return null;
  const [x0, y0, x1, y1] = info.rect;
  if (p[0] < x0 || p[0] > x1 || p[1] < y0 || p[1] > y1) return null;
  const axis = info.axis;
  const v = axis === 'x' ? p[1] : p[0], u = axis === 'x' ? p[0] : p[1];
  // the ridge: in the middle, or off centre (#887)
  let sh = null;
  try { sh = gableShape(roof, (axis === 'x' ? y1 - y0 : x1 - x0) / 2); } catch { /* drawn in the middle */ }
  const mid = (axis === 'x' ? y0 : x0) + (sh ? sh.r0 : (axis === 'x' ? y1 - y0 : x1 - x0) / 2);
  const side = roof.type === 'shed' ? roof.low ?? 's' : v < mid ? (axis === 'x' ? 's' : 'w') : (axis === 'x' ? 'n' : 'e');
  const { edge, inn, pitch: deg } = slopeOf(roof, axis, info.rect, side as Roof['low'] & string);
  const pitch = (deg * Math.PI) / 180, cos = Math.cos(pitch), tan = Math.tan(pitch);
  const s = Math.max(0, inn * (v - edge)) / cos;
  const { width, height } = size;
  const up = Math.max(0, r05(s - height / 2)), at = r05(u);
  const floor = h.floors.find((f) => f.id === info.floor);
  const z0 = (floor?.z ?? 0) + info.eave + 0.25;
  const corner = (uu: number, ss: number): P3 => {
    const vv = edge + inn * ss * cos;
    const [x, y] = axis === 'x' ? [uu, vv] : [vv, uu];
    return [x, y, z0 + ss * cos * tan];
  };
  const corners = [corner(at - width / 2, up), corner(at + width / 2, up), corner(at + width / 2, up + height), corner(at - width / 2, up + height)];
  const cmd = { op: 'roof_window.add', roof: roofRef(h, i), side, at, up, width, height } as EditCommand;
  return { i, roof, side, at, up, width, height, corners, cmd };
}

/** The roof window placement of the Openings tool. */
export class RoofWindowPlacer {
  private checked: { key: string; error: string | null } = { key: '', error: null };
  constructor(private ed: Editor, private commit: (cmds: EditCommand[]) => Record<string, any>[] | null) {}

  private get ov() { return toolOverlay(this.ed.vp); }

  /** The roof under the pointer and the window's spot on it. */
  spotAt(ev: PointerEvent | MouseEvent, width?: number): RoofWindowSpot | null {
    const h = docHouse(this.ed);
    if (!h?.site.roofs.length) return null;
    const size = { width: width && width > 0.3 ? width : ROOF_WINDOW_SIZE.width, height: ROOF_WINDOW_SIZE.height };
    const vp = this.ed.vp;
    if (vp.mode !== 'plan' && this.ed.ready) {
      const hit = vp.pick(ev, (x) => roofIndexOfSrc(String(x.src ?? '')) !== null);
      if (hit) return roofWindowSpot(h, roofIndexOfSrc(String(hit.extras.src))!, [hit.point[0], hit.point[1]], size);
    }
    const p = vp.floorPoint(ev);
    if (!p) return null;
    const fid = h.floors[vp.floor]?.id;
    for (let i = 0; i < h.site.roofs.length; i++) {
      if (roofInfo(h, i)?.floor !== fid) continue;
      const s = roofWindowSpot(h, i, p, size);
      if (s) return s;
    }
    return null;
  }

  /** Why the window would be refused here, or null (asked on a copy, remembered per spot). */
  private refusal(s: RoofWindowSpot): string | null {
    const key = JSON.stringify(s.cmd) + '|' + (this.ed.doc?.toString().length ?? 0);
    if (key !== this.checked.key) {
      const dry = this.ed.doc ? dryRun(this.ed.doc, [s.cmd]) : null;
      this.checked = { key, error: dry && !dry.ok ? dry.message : null };
    }
    return this.checked.error;
  }

  /** A ghost of the window on the roof under the pointer; false when there is no roof there. */
  hover(ev: PointerEvent, width?: number): boolean {
    const s = this.spotAt(ev, width);
    if (!s) { this.clear(); return false; }
    const bad = this.refusal(s);
    const flat = this.ed.vp.mode === 'plan';
    const pts = s.corners.map(([x, y, z]) => [x, y, flat ? this.ed.vp.floorZ() + 0.05 : z] as P3);
    this.ov.set('roofwin-ghost', polyline(pts, bad ? ACCENT : DRAW, true));
    const top = pts[2];
    this.ov.tag('roofwin', bad ? t('Roof window: {why}', { why: bad.replace(/^[^.\s]+\.roofs\[\d+\]\.windows\[\d+\]: /, '') }) : saidIn(t('Roof window · {name} · {side} slope · at {at} m · up {up} m', { name: s.roof.name, side: t(s.side), at: r2(s.at), up: r2(s.up) }), [[r2(s.at), s.at], [r2(s.up), s.up]]), [top[0], top[1], top[2] + 0.2], bad ? 'warning' : 'plain');
    return true;
  }

  /** Add the window at the pointer and select it; false when there is no roof there. */
  click(ev: PointerEvent, width?: number): boolean {
    const s = this.spotAt(ev, width);
    this.clear();
    if (!s) return false;
    const changes = this.commit([s.cmd]);
    const id = String(changes?.[0]?.id ?? '');
    if (id) {
      const sel = this.ed.selectionFrom({ src: id });
      if (sel) this.ed.select(sel);
    }
    return true;
  }

  clear(): void {
    this.ov.set('roofwin-ghost', null);
    this.ov.tag('roofwin', null);
  }
}

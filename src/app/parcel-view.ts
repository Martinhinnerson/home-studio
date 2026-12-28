// The property line in the plot view (#384), plan and 3D: an SVG over the drawing with the outline, the setback
// guide as a dashed inner line, and a quiet red mark on the parts of a building that stand over the line or
// inside a setback. The mark is the building's footprint (as `health` takes it) masked to the ground outside the
// line or closer to a side than its setback, so the two cannot disagree. The Property line tool adds its corners,
// side lengths and draft. Nothing here leaves the page.
import * as THREE from 'three';
import { showLength } from '../core/display-units.ts';
import type { House, P2 } from '../core/spec.ts';
import { setbackGuide } from '../geom/setbacks.ts';
import { groundAt, solveTerrain } from '../geom/terrain.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { ACCENT } from './overlay.ts';
import { capsule, flags, sides } from './parcel-logic.ts';

export type ParcelPick = { kind: 'corner' | 'side'; index: number };
/** What the tool is doing, for the drawing: the selection, or a line being drawn. */
export interface ParcelState { selected: ParcelPick | null; draft: P2[]; cursor: P2 | null; closing: boolean }

const LINE = '#5a3d8a', BAD = '#d4231c';
const n1 = (v: number) => Math.round(v * 10) / 10;
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

/** Where a side's length stands: beside its middle, on the far side from the middle of the plot, clear of the line. */
function outside(a: P2, b: P2, middle: P2): P2 {
  const m: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  let nx = -(b[1] - a[1]) / length, ny = (b[0] - a[0]) / length;
  if (nx * (m[0] - middle[0]) + ny * (m[1] - middle[1]) < 0) { nx = -nx; ny = -ny; }
  const off = 10 + Math.abs(nx) * 20;      // the text is wider than it is high
  return [m[0] + nx * off, m[1] + ny * off + 4];
}

/** Show ▸ Property line (#865), kept in this browser. */
const SHOWN_KEY = 'home-studio:property-line';

const instances = new WeakMap<Editor, ParcelView>();
export const parcelView = (ed: Editor): ParcelView => instances.get(ed) ?? new ParcelView(ed);

export class ParcelView {
  private svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private markup = '';
  /** The tool's state while it is the active tool. */
  state: (() => ParcelState) | null = null;
  /** Takes up the tool with this selected (main.ts). */
  open: (pick: ParcelPick | null) => void = () => {};

  private read: House | null = null;
  private kept = true;
  /** Off: the line, its guide and marks are neither drawn nor picked, except while the Property line tool has them. */
  get shown(): boolean { return this.kept; }
  set shown(on: boolean) {
    this.kept = on;
    try { localStorage.setItem(SHOWN_KEY, String(on)); } catch { /* storage unavailable */ }
    this.ed.vp.requestRender();
  }

  constructor(private ed: Editor) {
    instances.set(ed, this);
    try { this.kept = localStorage.getItem(SHOWN_KEY) !== 'false'; } catch { /* storage unavailable */ }
    const vp = ed.vp;
    this.svg.id = 'plan-parcel';
    vp.renderer.domElement.after(this.svg);
    ed.on((what) => { if (what === 'doc') this.read = null; vp.requestRender(); });
    ed.onLive?.add(() => vp.requestRender());
    const before = vp.onRender;
    vp.onRender = () => { before?.(); this.render(); };
  }

  /** The house as the file has it now (ed.house follows only when the model is built), or as a drag would leave it. */
  get house(): House | null {
    if (!this.ed.doc) return null;
    if (this.ed.trialHouse) return this.ed.trialHouse;
    try { return (this.read ??= this.ed.doc.house()); } catch { return this.ed.house; }
  }
  get visible(): boolean { const vp = this.ed.vp; return !!this.ed.doc && vp.site && !vp.roof && !vp.filming; }

  /** The height of the ground at p as it is shown: flat in the plan, the terrain in 3D. */
  private z(p: P2): number {
    const site = this.house?.site, grid = this.ed.vp.mode !== 'plan' && site?.terrain && solveTerrain(site);
    return grid ? groundAt(grid, p[0], p[1]) : site?.grade ?? this.ed.vp.floorZ();
  }

  /** A line or ring on the ground as screen points; what is behind the camera is cut off. */
  private project(points: P2[], closed: boolean): P2[] {
    const vp = this.ed.vp, camera = vp.camera, follow = vp.mode !== 'plan' && !!this.house?.site.terrain;
    camera.updateMatrixWorld();
    const all: THREE.Vector3[] = [];
    const n = closed ? points.length : points.length - 1;
    for (let i = 0; i < points.length; i++) {
      const a = points[i]!, b = points[(i + 1) % points.length]!;
      const parts = follow && i < n ? Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1.5)) : 1;
      for (let k = 0; k < parts; k++) {
        const p: P2 = [a[0] + ((b[0] - a[0]) * k) / parts, a[1] + ((b[1] - a[1]) * k) / parts];
        all.push(new THREE.Vector3(p[0], this.z(p) + 0.02, -p[1]).applyMatrix4(camera.matrixWorldInverse));
      }
    }
    const near = camera instanceof THREE.PerspectiveCamera ? -camera.near : Infinity, seen: THREE.Vector3[] = [];
    const cut = (a: THREE.Vector3, b: THREE.Vector3) => a.clone().lerp(b, (near - a.z) / (b.z - a.z));
    all.forEach((a, i) => {
      const b = all[(i + 1) % all.length]!, edge = closed || i < all.length - 1;
      if (a.z <= near) seen.push(a);
      if (edge && (a.z <= near) !== (b.z <= near)) seen.push(cut(a, b));
    });
    const W = vp.el.clientWidth, H = vp.el.clientHeight;
    return seen.map((v) => { const s = v.clone().applyMatrix4(camera.projectionMatrix); return [n1(((s.x + 1) / 2) * W), n1(((1 - s.y) / 2) * H)] as P2; });
  }

  private screen(p: P2): P2 { return this.ed.vp.toScreen([p[0], p[1], this.z(p) + 0.02]) as P2; }
  private path(points: P2[], closed = true): string {
    const s = this.project(points, closed);
    return s.length ? `M${s.map((p) => p.join(' ')).join('L')}${closed ? 'Z' : ''}` : '';
  }

  private text(at: P2, text: string, fill: string, extra = ''): string {
    return `<text x="${n1(at[0])}" y="${n1(at[1])}" text-anchor="middle" font-size="12" font-weight="600" fill="${fill}" stroke="#fff" stroke-width="3" stroke-linejoin="round" paint-order="stroke"${extra}>${esc(text)}</text>`;
  }
  private lineLength(a: P2, b: P2): string { return showLength(Math.hypot(b[0] - a[0], b[1] - a[1]), (m) => `${m.toFixed(2)} m`); }

  private dash(d: string, colour: string, width: number, dash: string, data: string): string {
    return `<path d="${d}" fill="none" stroke="#fff" stroke-opacity=".75" stroke-width="${width + 2.5}"/><path ${data} d="${d}" fill="none" stroke="${colour}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
  }

  private drawLine(house: House, state: ParcelState | null): string {
    const parcel = house.site.parcel!, list = sides(house);
    let s = '';
    const bad = flags(house);
    if (bad.length) {
      const W = this.ed.vp.el.clientWidth, H = this.ed.vp.el.clientHeight;
      s += `<mask id="parcel-forbidden" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#fff"/><path d="${this.path(parcel.outline)}" fill="#000"/>`;
      for (const side of list) if (side.setback > 0) s += `<path d="${this.path(capsule(side.from, side.to, side.setback))}" fill="#fff"/>`;
      s += '</mask>';
      for (const f of bad) s += `<path data-parcel-bad="${esc(f.building ?? '')}" mask="url(#parcel-forbidden)" d="${this.path(f.report.poly)}" fill="${BAD}" fill-opacity=".4" stroke="${BAD}" stroke-width="2.5"/>`;
    }
    s += this.dash(this.path(parcel.outline), LINE, 2, '12 4 2 4', 'data-parcel-outline=""');
    if (list.some((x) => x.setback > 0)) {
      const guide = setbackGuide(parcel);
      if (guide) s += this.dash(this.path(guide), LINE, 1.2, '5 4', 'data-parcel-guide=""');
    }
    for (const f of bad) {
      const r = f.report.rect, at = this.screen([(r[0] + r[2]) / 2, (r[1] + r[3]) / 2]);
      s += this.text([at[0], at[1] + 26], f.over ? t('Over the property line') : t('{length} inside the setback', { length: showLength(f.short, (m) => `${m.toFixed(2)} m`) }), BAD, ' data-parcel-flag=""');
    }
    if (!state) return s;
    const sel = state.selected;
    if (sel?.kind === 'side' && list[sel.index]) s += `<path data-parcel-picked="" d="${this.path([list[sel.index]!.from, list[sel.index]!.to], false)}" fill="none" stroke="${ACCENT}" stroke-width="4"/>`;
    const corners = parcel.outline.map((p) => this.screen(p));
    const middle: P2 = [corners.reduce((m, c) => m + c[0], 0) / corners.length, corners.reduce((m, c) => m + c[1], 0) / corners.length];
    for (const side of list) {
      const a = this.screen(side.from), b = this.screen(side.to);
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 46) continue;
      s += this.text(outside(a, b, middle), this.lineLength(side.from, side.to), LINE, ` data-parcel-side="${side.index}"`);
    }
    parcel.outline.forEach((p, i) => {
      const c = this.screen(p), on = sel?.kind === 'corner' && sel.index === i;
      s += `<circle data-parcel-corner="${i}" cx="${n1(c[0])}" cy="${n1(c[1])}" r="${on ? 8 : 6}" fill="${on ? ACCENT : '#fff'}" stroke="${on ? '#fff' : ACCENT}" stroke-width="2.5"/>`;
    });
    return s;
  }

  private drawDraft(state: ParcelState): string {
    const pts = state.cursor ? [...state.draft, state.cursor] : state.draft;
    if (!state.draft.length) return '';
    let s = this.dash(this.path(pts, false), ACCENT, 2, '', 'data-parcel-draft=""');
    if (state.draft.length > 2) s += `<path d="${this.path([pts[pts.length - 1]!, pts[0]!], false)}" fill="none" stroke="${ACCENT}" stroke-width="1" stroke-dasharray="3 4"/>`;
    for (let i = 1; i < pts.length; i++) {
      const a = this.screen(pts[i - 1]!), b = this.screen(pts[i]!);
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= 30) s += this.text([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 4], this.lineLength(pts[i - 1]!, pts[i]!), LINE);
    }
    state.draft.forEach((p, i) => {
      const c = this.screen(p), big = i === 0 && state.closing;
      s += `<circle data-parcel-point="${i}" cx="${n1(c[0])}" cy="${n1(c[1])}" r="${big ? 9 : i === 0 ? 6 : 4}" fill="${big ? ACCENT : '#fff'}" stroke="${ACCENT}" stroke-width="2"/>`;
    });
    return s;
  }

  private render(): void {
    const house = this.visible ? this.house : null, state = this.state?.() ?? null;
    const markup = !house ? '' : (house.site.parcel && (this.kept || state) ? this.drawLine(house, state) : '') + (state ? this.drawDraft(state) : '');
    if (markup !== this.markup) this.svg.innerHTML = this.markup = markup;
  }

  private at(ev: { clientX: number; clientY: number }): P2 {
    const r = this.ed.vp.el.getBoundingClientRect();
    return [ev.clientX - r.left, ev.clientY - r.top];
  }

  /** The pointer is within `reach` pixels of this point on the ground. */
  near(ev: { clientX: number; clientY: number }, p: P2, reach: number): boolean {
    const a = this.at(ev), b = this.screen(p);
    return Math.hypot(a[0] - b[0], a[1] - b[1]) <= reach;
  }

  /** The corner, else the side, of the property line under the pointer. */
  pick(ev: { clientX: number; clientY: number; pointerType?: string }): ParcelPick | null {
    const parcel = this.visible && (this.kept || this.state) ? this.house?.site.parcel : null;
    if (!parcel) return null;
    const p = this.at(ev), touch = ev.pointerType === 'touch';
    let best: ParcelPick | null = null, near = touch ? 22 : 10;
    parcel.outline.forEach((q, index) => {
      const s = this.screen(q), d = Math.hypot(p[0] - s[0], p[1] - s[1]);
      if (d <= near) { best = { kind: 'corner', index }; near = d; }
    });
    if (best) return best;
    near = touch ? 16 : 7;
    parcel.outline.forEach((from, index) => {
      const line = this.project([from, parcel.outline[(index + 1) % parcel.outline.length]!], false);
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1]!, b = line[i]!, dx = b[0] - a[0], dy = b[1] - a[1];
        const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
        const d = Math.hypot(p[0] - a[0] - dx * k, p[1] - a[1] - dy * k);
        if (d <= near) { best = { kind: 'side', index }; near = d; }
      }
    });
    return best;
  }
}

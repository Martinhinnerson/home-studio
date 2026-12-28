// The Roof tool (#117): put a gable, hip, shed or flat roof on the viewed floor's outer walls (one
// click) or over an outline (two corners), with a wireframe preview of the roof it will make; then
// change it with handles (drag the ridge marker up or down for the pitch, the eave marker out or in
// for the overhang, a dormer or the chimney to move it) and with the fields in the tool bar and in
// Properties (roofSection). Every change is a roof.* or dormer.* command through the command layer
// (this.commit: ed.edit + applyCommands), one undo step each.
import { gambrelOf } from '../geom/gambrel.ts';
import { showLength, saidIn } from '../core/display-units.ts';
import * as THREE from 'three';
import { ROOF_PITCH_LIMIT, ROOF_TYPES, roofInfo, type RoofInfo, type RoofType } from '../core/ops/roof.ts';
import { HouseDocument } from '../core/document.ts';
import type { House, Roof } from '../core/spec.ts';
import { rawRoofs, roofAt, roofIndexOfSrc, roofRef, roofsPath } from '../core/roof-level.ts';
import { inherited, summarize } from '../core/inherit.ts';
import { mark } from './inherited-field.ts';
import { roofPick } from './plan-roof.ts';
import { frameKey } from '../core/frame.ts';
import { bayOutline, eavesOf, hipFaces, hipLines } from '../geom/roof-outline.ts';
import { outerBox } from '../geom/site.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor, Selection } from './editor.ts';
import { ACCENT, DRAW, marker, polyline } from './overlay.ts';
import type { P } from './snap.ts';
import { Tool } from './tool-base.ts';
import { t } from './i18n.ts';
import { inGroup } from './panel-sections.ts';
import { inBrackets } from './shortcuts.ts';
import { inlineError, lengthText, numberField } from './controls.ts';
import { optionBar } from './option-bar.ts';

type P3 = [number, number, number];
type Handle = { kind: 'pitch' | 'overhang' | 'dormer' | 'chimney'; at: P3; k?: number };

/** The lines of a roof's wireframe: the eaves, the ridge and the edges between them, in house coordinates. */
export function roofWire(r: Pick<Roof, 'type' | 'pitch' | 'overhang' | 'verge' | 'low' | 'outline' | 'lower_pitch' | 'break'>, info: RoofInfo, z0: number): P3[][] {
  const [x0, y0, x1, y1] = info.rect, o = r.overhang, g = r.verge ?? o;
  const s = r.type === 'flat' ? 0 : Math.tan((r.pitch * Math.PI) / 180);
  const e = z0 + info.eave, lo = e - o * s;
  if (r.outline) {                            // along the walls (#546)
    const edge = eavesOf(r.outline, o), z = r.type === 'flat' ? e + 0.25 : lo;
    return [[...edge, edge[0]].map(([x, y]): P3 => [x, y, z]), ...(r.type === 'hip' ? hipLines(hipFaces(edge, r.outline.against, lo, s)) : [])];
  }
  if (r.type === 'flat') {
    const z = e + 0.25;
    return [[[x0 - o, y0 - o, z], [x1 + o, y0 - o, z], [x1 + o, y1 + o, z], [x0 - o, y1 + o, z], [x0 - o, y0 - o, z]]];
  }
  if (r.type === 'shed') {
    const low = r.low ?? 's';
    const across = low === 'n' || low === 's' ? y1 - y0 : x1 - x0;
    const hi = e + (across + o) * s;
    // corners: the low edge, then the high edge (u across from the low side)
    const pt = (u: number, v: number, z: number): P3 => low === 's' ? [v, y0 + u, z] : low === 'n' ? [v, y1 - u, z] : low === 'w' ? [x0 + u, v, z] : [x1 - u, v, z];
    const [a0, a1] = low === 'n' || low === 's' ? [x0 - g, x1 + g] : [y0 - g, y1 + g];
    return [[pt(-o, a0, lo), pt(-o, a1, lo), pt(across + o, a1, hi), pt(across + o, a0, hi), pt(-o, a0, lo)]];
  }
  const ax = info.axis === 'x';
  const half = info.half, ridge = e + half * s;
  // u along the ridge, v across it
  const pt = (u: number, v: number, z: number): P3 => (ax ? [u, v, z] : [v, u, z]);
  const [u0, u1] = ax ? [x0, x1] : [y0, y1];
  const [v0, v1] = ax ? [y0, y1] : [x0, x1];
  const mid = (v0 + v1) / 2;
  if (r.type === 'hip') {
    const r0 = Math.min(u0 + half, (u0 + u1) / 2), r1 = Math.max(u1 - half, (u0 + u1) / 2);
    const c = [pt(u0 - o, v0 - o, lo), pt(u1 + o, v0 - o, lo), pt(u1 + o, v1 + o, lo), pt(u0 - o, v1 + o, lo)];
    const a = pt(r0, mid, ridge), b = pt(r1, mid, ridge);
    return [[...c, c[0]], [a, b], [c[0], a, c[3]], [c[1], b, c[2]]];
  }
  const gam = gambrelOf(r, half);
  if (gam) {                       // a gambrel (#871): the eaves on its steep slopes, the breaks, the ridge, and the gables' five sides
    const zl = e - o * gam.s1, zb = e + gam.breakRise, zr = e + gam.ridgeRise;
    const prof = (u: number): P3[] => [pt(u, v0 - o, zl), pt(u, v0 + gam.run, zb), pt(u, mid, zr), pt(u, v1 - gam.run, zb), pt(u, v1 + o, zl)];
    const p0 = prof(u0 - g), p1 = prof(u1 + g);
    return [...p0.map((p, k) => [p, p1[k]]), p0, p1];
  }
  const a = pt(u0 - g, mid, ridge), b = pt(u1 + g, mid, ridge);
  return [[pt(u0 - g, v0 - o, lo), pt(u1 + g, v0 - o, lo)], [pt(u0 - g, v1 + o, lo), pt(u1 + g, v1 + o, lo)], [a, b],
    [pt(u0 - g, v0 - o, lo), a, pt(u0 - g, v1 + o, lo)], [pt(u1 + g, v0 - o, lo), b, pt(u1 + g, v1 + o, lo)]];
}

/** The roof (and dormer) a selection is: its index among the roofs. */
export function roofOfSelection(s: Selection | null): { i: number; k?: number; w?: number } | null {
  return s?.kind === 'roof' ? roofAt(s.path) : null;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** The house as the file is now (the built model, ed.house, catches up only after the build). */
let houseCache: { text: string; house: House | null } | null = null;
export function docHouse(ed: Editor): House | null {
  const text = ed.doc?.toString();
  if (text === undefined) return null;
  if (houseCache?.text !== text) {
    let house: House | null = null;
    try { house = ed.doc!.house(); } catch { house = ed.house ?? null; }
    houseCache = { text, house };
  }
  return houseCache.house;
}

/** A dormer.add for roof i: in the middle of its first slope, or beside the dormers already there. */
export function dormerCommand(h: House, i: number): EditCommand | null {
  const info = roofInfo(h, i), roof = h.site.roofs[i];
  if (!info || !roof || roof.type === 'flat') return null;
  const [u0, u1] = info.axis === 'x' ? [info.rect[0], info.rect[2]] : [info.rect[1], info.rect[3]];
  const taken = (roof.dormers ?? []).map((d) => d.at);
  let at = (u0 + u1) / 2;
  for (let n = 1; taken.some((t) => Math.abs(t - at) < 2.2) && n < 8; n++) at = (u0 + u1) / 2 + (n % 2 ? 1 : -1) * Math.ceil(n / 2) * 2.4;
  return { op: 'dormer.add', roof: roofRef(h, i), at: r2(at) } as EditCommand;
}

/** A roof_window.add for roof i: in the middle of its first slope, beside the windows already there. */
export function roofWindowCommand(h: House, i: number): EditCommand | null {
  const info = roofInfo(h, i), roof = h.site.roofs[i];
  if (!info || !roof || roof.type === 'flat') return null;
  const [u0, u1] = info.axis === 'x' ? [info.rect[0], info.rect[2]] : [info.rect[1], info.rect[3]];
  const taken = (roof.windows ?? []).map((w) => w.at);
  let at = (u0 + u1) / 2;
  for (let n = 1; taken.some((t) => Math.abs(t - at) < 1) && n < 8; n++) at = (u0 + u1) / 2 + (n % 2 ? 1 : -1) * Math.ceil(n / 2) * 1.0;
  return { op: 'roof_window.add', roof: roofRef(h, i), at: r2(at) } as EditCommand;
}

export class RoofTool extends Tool {
  readonly name = 'roof';
  readonly hint = t('Click inside the floor\'s outer walls to put a roof on them (or choose Outline and click two corners). Drag the ridge marker up or down for the pitch, the eave marker for the overhang, a dormer or the chimney to move it. Alt: no snapping.');
  private type: RoofType = 'gable';
  private pitch = 35;
  private overhang = 0.4;
  private ridge: '' | 'x' | 'y' = '';
  private mode: 'walls' | 'outline' = 'walls';
  private on: string | null = null;          // on the roof level: the floor a new roof rests on (null: the top one)
  private corner: P | null = null;
  private overField: ReturnType<ReturnType<typeof optionBar>['number']> | null = null;
  private grab: { h: Handle; i: number; sy: number; start: P; value: number; now: number | P } | null = null;
  private bar: HTMLElement | null = null;
  private errors: { set(message: string): void }[] = [];

  constructor(ed: Editor) {
    super(ed);
    ed.on?.((what) => { if ((what === 'doc' || what === 'selection') && this.active) { this.draw(); this.fill(); } });
    ed.onLive?.add(() => { if (this.active) ed.asDrawn(() => this.draw()); });      // the outline and handles go along
  }
  private active = false;

  get guidance() {
    return { step: this.corner ? t('Click the opposite corner of the roof.') : this.mode === 'outline' ? t('Click the first corner of the roof\'s outline.') : t('Click inside the outer walls to put a roof on them.'), finish: false, cancel: !!this.corner };
  }

  activate(): void { super.activate(); this.active = true; this.draw(); }
  deactivate(): void { this.active = false; this.corner = null; this.grab = null; this.bar = null; super.deactivate(); }

  // ---- the roof being changed ---------------------------------------------------------------------

  private get house(): House | null { return docHouse(this.ed); }
  /** The selected roof's index (a roof or one of its dormers). */
  private get current(): number | null { return roofOfSelection(this.ed.selection)?.i ?? null; }
  /** Roof i's place in the file, as commands and selections name it. */
  private ref(i: number): string { return roofRef(this.house!, i); }
  /** The floor a new roof rests on. */
  private get restsOn(): string {
    if (this.vp.roof && this.vp.roofBuilding) {       // a detached building's roofs go on its own floors (#603, #738)
      const own = this.house?.floors.filter((f) => f.building === this.vp.roofBuilding) ?? [];
      const f = own.find((x) => x.id === this.on) ?? own.sort((a, b) => b.z - a.z)[0];
      if (f) return f.id;
    }
    return this.vp.roof && this.on && this.house?.floors.some((f) => f.id === this.on) ? this.on : this.floorId;
  }
  /** The level of the floor a roof rests on. */
  private base(info: RoofInfo): number { return this.house?.floors.find((f) => f.id === info.floor)?.z ?? this.fz; }
  /** The roofs on the viewed floor with what they come to (on the roof level: all of them). */
  private roofsHere(): { i: number; roof: Roof; info: RoofInfo }[] {
    const h = this.house;
    if (!h) return [];
    return h.site.roofs.map((roof, i) => ({ i, roof, info: roofInfo(h, i)! })).filter((x) => x.info && (this.vp.roof ? frameKey(h.floors.find((f) => f.id === x.info.floor) ?? {}) === frameKey({ frame: this.vp.placedAs }) && !this.vp.otherRoof(roofIndexOfSrc(x.roof.src) ?? x.i) : x.info.floor === this.floorId));
  }
  private z(): number { return this.vp.mode === 'plan' ? this.fz + 0.05 : this.fz; }
  private flat(p: P3): P3 { return this.vp.mode === 'plan' ? [p[0], p[1], this.fz + 0.05] : p; }

  private handles(i: number): Handle[] {
    const h = this.house, info = h && roofInfo(h, i);
    if (!h || !info) return [];
    const roof = h.site.roofs[i], z0 = this.base(info);
    const [x0, y0, x1, y1] = info.rect, ax = info.axis === 'x';
    const out: Handle[] = [];
    if (roof.type !== 'flat') {
      const rz = z0 + info.ridgeHeight;
      out.push({ kind: 'pitch', at: roof.type === 'shed' ? [(x0 + x1) / 2, (y0 + y1) / 2, rz] : ax ? [(x0 + x1) / 2, (y0 + y1) / 2, rz] : [(x0 + x1) / 2, (y0 + y1) / 2, rz] });
    }
    const s = roof.type === 'flat' ? 0 : Math.tan((roof.pitch * Math.PI) / 180);
    const ez = z0 + info.eave - roof.overhang * s;
    out.push({ kind: 'overhang', at: ax || roof.type === 'flat' ? [(x0 + x1) / 2, y0 - roof.overhang, ez] : [x0 - roof.overhang, (y0 + y1) / 2, ez] });
    (roof.dormers ?? []).forEach((d, k) => {
      const into = d.setback + 0.6;
      const at: P = d.side === 's' ? [d.at, y0 + into] : d.side === 'n' ? [d.at, y1 - into] : d.side === 'w' ? [x0 + into, d.at] : [x1 - into, d.at];
      out.push({ kind: 'dormer', k, at: [at[0], at[1], z0 + info.eave + into * s] });
    });
    if (roof.chimney) out.push({ kind: 'chimney', at: [roof.chimney.at[0], roof.chimney.at[1], z0 + info.ridgeHeight + 0.7] });
    return out;
  }

  private handleAt(ev: PointerEvent): Handle | null {
    const i = this.current;
    if (i === null) return null;
    const box = this.vp.el.getBoundingClientRect();
    const x = ev.clientX - box.left, y = ev.clientY - box.top;
    let best: Handle | null = null, bd = 14;
    for (const h of this.handles(i)) {
      const [sx, sy] = this.vp.toScreen(this.flat(h.at));
      const d = Math.hypot(sx - x, sy - y);
      if (d < bd) { bd = d; best = h; }
    }
    return best;
  }

  // ---- drawing --------------------------------------------------------------------------------------

  private draw(preview?: { roof: Pick<Roof, 'type' | 'pitch' | 'overhang' | 'verge' | 'low' | 'outline'>; info: RoofInfo } | null): void {
    const g = new THREE.Group();
    const cur = this.current;
    for (const { i, roof, info } of this.roofsHere()) {
      const color = i === cur ? ACCENT : '#7a7f87';
      for (const line of roofWire(roof, info, this.base(info))) g.add(polyline(line.map((p) => this.flat(p)), color));
    }
    if (cur !== null) for (const h of this.handles(cur)) g.add(marker(this.flat(h.at), h.kind === 'pitch' || h.kind === 'overhang' ? ACCENT : DRAW, Math.max(0.07, this.tol(6))));
    if (preview) for (const line of roofWire(preview.roof, preview.info, this.base(preview.info))) g.add(polyline(line.map((p) => this.flat(p)), DRAW));
    this.ov.set('roofs', g.children.length ? g : null);
    const c = cur !== null ? this.house?.site.roofs[cur] : null, ci = cur !== null && this.house ? roofInfo(this.house, cur) : null;
    this.ov.tag('roof', c && ci ? `${c.name} · ${t(c.type)}${c.type !== 'flat' ? saidIn(t(' · {pitch}° · ridge {height} m', { pitch: r2(c.pitch), height: r2(ci.ridgeHeight) }), [[r2(ci.ridgeHeight), ci.ridgeHeight]]) : ''} ${saidIn(t('· overhang {o} m', { o: r2(c.overhang) }), [[r2(c.overhang), c.overhang]])}` : null,
      c && ci ? this.flat([ci.rect[2] + c.overhang, ci.rect[3] + c.overhang + 0.3, this.base(ci) + ci.eave]) : undefined, 'plain');   // beside the roof, clear of its handles
  }

  /** What roof.add would make from here (staged on a copy), for the preview; null when it would be refused. */
  private staged(cmd: EditCommand): { roof: Roof; info: RoofInfo } | null {
    if (!this.ed.doc) return null;
    try {
      const d = HouseDocument.parse(this.ed.doc.toString());
      applyCommands(d, [cmd]);
      const h = d.house(), i = h.site.roofs.length - 1;
      const info = roofInfo(h, i);
      return info ? { roof: h.site.roofs[i], info } : null;
    } catch { return null; }
  }
  private stagedKey = '';
  private stagedValue: { roof: Roof; info: RoofInfo } | null = null;
  private preview(cmd: EditCommand): { roof: Roof; info: RoofInfo } | null {
    const key = JSON.stringify(cmd) + '|' + (this.ed.doc?.toString().length ?? 0);
    if (key !== this.stagedKey) { this.stagedKey = key; this.stagedValue = this.staged(cmd); }
    return this.stagedValue;
  }

  /** The roof.add a click at p would commit. */
  private addCommand(p: P | null): EditCommand {
    const cmd: Record<string, unknown> = { op: 'roof.add', floor: this.restsOn, type: this.type, overhang: this.overhang };
    if (this.type !== 'flat') cmd.pitch = this.pitch;
    if (this.ridge) cmd.ridge = this.ridge;
    if (this.mode === 'outline' && this.corner && p) {
      const a = this.corner;
      cmd.rect = [Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[0], p[0]), Math.max(a[1], p[1])];
    }
    return cmd as EditCommand;
  }

  private insideWalls(p: P): boolean {
    const f = this.house?.floors.find((x) => x.id === this.restsOn);
    const q = f && outerBox(f);
    return !!q && p[0] >= q[0] && p[0] <= q[2] && p[1] >= q[1] && p[1] <= q[3];
  }
  private roofUnder(p: P): number | null {
    for (const { i, roof, info } of this.roofsHere().reverse()) {
      const q = info.rect, o = roof.overhang;
      if (p[0] >= q[0] - o && p[0] <= q[2] + o && p[1] >= q[1] - o && p[1] <= q[3] + o) return i;
    }
    return null;
  }

  // ---- pointer --------------------------------------------------------------------------------------

  hover(ev: PointerEvent): void {
    this.ov.track(ev);
    const h = this.handleAt(ev);
    this.vp.el.style.cursor = h ? (h.kind === 'pitch' ? 'ns-resize' : 'move') : '';
    const s = this.snap(ev);
    this.showSnap(s);
    if (!s || h) return this.draw();
    if (this.mode === 'outline') return this.draw(this.corner ? this.preview(this.addCommand(s.p)) : null);
    if (this.roofUnder(s.p) === null && this.insideWalls(s.p)) return this.draw(this.preview(this.addCommand(null)));
    this.draw();
  }

  /** Where the pointer is for a handle: at its height in 3D on the roof level, else on the viewed floor. */
  private pointAt(ev: PointerEvent, h: Handle): P | null { return this.vp.floorPoint(ev, this.vp.roof && this.vp.mode !== 'plan' ? h.at[2] : this.fz); }

  down(ev: PointerEvent): boolean {
    const h = this.handleAt(ev), i = this.current;
    const p = h ? this.pointAt(ev, h) : null;
    if (!h || i === null || !p || !this.house) return false;
    const roof = this.house.site.roofs[i];
    const value = h.kind === 'pitch' ? roof.pitch : h.kind === 'overhang' ? roof.overhang : 0;
    this.grab = { h, i, sy: ev.clientY, start: p, value, now: value };
    this.showSnap(null);
    return true;
  }

  drag(ev: PointerEvent): void {
    const g = this.grab;
    if (!g) return;
    this.dragTo(g, ev);
    const cmd = this.dragged(g);
    this.ed.live(cmd ? [cmd] : []);
  }
  private dragTo(g: NonNullable<RoofTool['grab']>, ev: PointerEvent): void {
    const h = this.house;
    if (!h) return;
    const info = roofInfo(h, g.i)!, roof = h.site.roofs[g.i];
    const p = this.pointAt(ev, g.h);
    if (g.h.kind === 'pitch') {
      g.now = Math.round(Math.min(75, Math.max(3, g.value + (g.sy - ev.clientY) * 0.25)) * 2) / 2;
      const rh = info.eave + info.half * Math.tan(((g.now as number) * Math.PI) / 180);
      this.ov.tag('grab', saidIn(t('{pitch}° · ridge {height} m', { pitch: g.now, height: r2(rh) }), [[r2(rh), rh]]), this.flat([g.h.at[0], g.h.at[1], this.base(info) + rh]), 'dim');
      return;
    }
    if (!p) return;
    if (g.h.kind === 'overhang') {
      const ax = info.axis === 'x' || roof.type === 'flat';
      const out = ax ? g.start[1] - p[1] : g.start[0] - p[0];
      g.now = Math.round(Math.max(0, g.value + out) * 100) / 100;
      this.ov.tag('grab', `overhang ${typeof g.now === 'number' ? showLength(g.now, (m) => `${m} m`) : g.now}`, this.flat(g.h.at), 'dim');
      return;
    }
    const s = ev.altKey || (this.vp.roof && this.vp.mode !== 'plan') ? p : this.snap(ev)?.p ?? p;
    g.now = [r2(s[0]), r2(s[1])];
    this.ov.tag('grab', g.h.kind === 'dormer' ? `at ${info.axis === 'x' ? r2(s[0]) : r2(s[1])}` : `${r2(s[0])}, ${r2(s[1])}`, this.flat([s[0], s[1], g.h.at[2]]), 'dim');
  }

  up(ev: PointerEvent, moved: boolean): void {
    const g = this.grab;
    this.grab = null;
    this.ov.set('grab', null);
    this.ov.tag('grab', null);
    if (!g) return;
    if (!moved) return this.click(ev);
    const cmd = this.dragged(g);
    if (cmd) this.commit([cmd]);
    this.draw();
  }

  /** The command that a drag comes to so far; null when nothing changed. */
  private dragged(g: NonNullable<RoofTool['grab']>): EditCommand | null {
    const name = this.ref(g.i), info = this.house && roofInfo(this.house, g.i);
    if (g.now === g.value) return null;
    if (g.h.kind === 'pitch') return { op: 'roof.set', roof: name, pitch: g.now } as EditCommand;
    if (g.h.kind === 'overhang') return this.overhangCommand(g.i, g.now as number);
    if (!Array.isArray(g.now)) return null;
    if (g.h.kind === 'dormer') return info && ({ op: 'dormer.set', dormer: `${name}.dormers[${g.h.k}]`, at: info.axis === 'x' ? g.now[0] : g.now[1] } as EditCommand);
    return { op: 'roof.set', roof: name, chimney: { at: g.now } } as EditCommand;
  }

  /** Change the eaves' overhang (a roof with its own gables' overhang keeps that). */
  private overhangTo(i: number, v: number): void { this.commit([this.overhangCommand(i, v)]); }
  private overhangCommand(i: number, v: number): EditCommand {
    const raw = rawRoofs(this.ed.raw)[i];
    const value = raw && typeof raw.overhang === 'object' && raw.overhang ? { ...raw.overhang, eaves: v } : v;
    return { op: 'roof.set', roof: this.ref(i), overhang: value } as EditCommand;
  }

  cancel(): void { this.showSnap(null); this.grab = null; this.ov.set('grab', null); this.ov.tag('grab', null); this.draw(); }

  click(ev: PointerEvent): void {
    if (this.vp.roof && this.mode !== 'outline') {      // the roof level: take the roof, dormer or roof window itself
      const p = this.vp.mode === 'plan' ? this.vp.floorPoint(ev) : null;
      const src = this.vp.mode === 'plan' ? p && this.house && roofPick(this.house, [p[0], p[1]], this.vp.placedAs, (i) => this.vp.otherRoof(i)) : String(this.ed.pickSelection(ev)?.src ?? '');
      if (src) { this.ed.select(this.ed.selectionFrom({ src })); return; }
      if (this.vp.mode !== 'plan') return;
    }
    const s = this.snap(ev);
    if (!s) return;
    if (this.mode === 'outline') {
      if (!this.corner) { this.corner = s.p; this.ov.note(t('Click the opposite corner.'), 'info'); return; }
      if (Math.abs(this.corner[0] - s.p[0]) < 0.3 || Math.abs(this.corner[1] - s.p[1]) < 0.3) { this.ov.note(t('The outline is too narrow: click a corner further away.'), 'warning', 3000); return; }
      const cmd = this.addCommand(s.p);
      this.corner = null;
      return this.place(cmd);
    }
    const under = this.roofUnder(s.p);
    if (under !== null) { this.ed.select(this.ed.selectionFrom({ src: this.ref(under) })); return; }
    if (!this.insideWalls(s.p)) { this.ov.note(t('Click inside the outer walls of this floor (or choose Outline).'), 'warning', 3000); return; }
    this.place(this.addCommand(null));
  }

  private place(cmd: EditCommand): void {
    const r = this.commit([cmd]);
    const src = r?.[0]?.src;
    if (typeof src === 'string') {
      this.ed.select(this.ed.selectionFrom({ src }));
      if (!this.vp.site && !this.vp.roof) this.ov.note(t('Roof added. Whole plot{key} shows it built.', { key: inBrackets('site') }), 'info', 4000);
    }
  }

  key(e: KeyboardEvent): boolean {
    if (e.key === 'Escape' && this.corner) { this.corner = null; this.ov.clearNote(); this.draw(); return true; }
    return false;
  }

  // ---- the tool bar -------------------------------------------------------------------------------------

  options(el: HTMLElement): void {
    // the overhang is a length: the shared bar field shows and reads the chosen units (#731); it is made first
    // (optionBar empties the bar) and put in place after the rest
    const overField = optionBar(el).number({ id: 'roof-overhang', label: t('Overhang'), unit: 'm', step: 0.05, min: 0, required: true, width: '4.5em', value: String(this.overhang), onInput: () => {} });
    overField.el.remove();
    this.overField = overField;
    el.innerHTML = `<label>${t('Type')} <select aria-label="${t('Roof type')}">${ROOF_TYPES.map((kind) => `<option value="${kind}">${t(kind)}</option>`).join('')}</select></label>`
      + `<label>${t('Pitch')} <input aria-label="${t('Pitch')}" type="number" min="0" max="${ROOF_PITCH_LIMIT}" step="0.5" style="width:4.5em"> °</label>`
      + `<label>${t('Ridge')} <select aria-label="${t('Ridge direction')}"><option value="">${t('along the long side')}</option><option value="x">${t('along x')}</option><option value="y">${t('along y')}</option></select></label>`
      + `<label>${t('On')} <select aria-label="${t('Roof outline')}"><option value="walls">${t('the outer walls')}</option><option value="outline">${t('an outline')}</option></select></label>`
      + `<button type="button" data-act="dormer" title="${t('Add a dormer to the selected roof')}">${t('+ Dormer')}</button>`
      + `<button type="button" data-act="window" title="${t('Add a roof window to the selected roof')}">${t('+ Roof window')}</button>`
      + `<button type="button" data-act="chimney" title="${t('Add a chimney to the selected roof (drag it into place)')}">${t('+ Chimney')}</button>`;
    this.bar = el;
    const [type, ridge, mode] = el.querySelectorAll('select');
    const floors = this.house?.floors ?? [];
    if (this.vp.roof && floors.length > 1) {
      const on = document.createElement('select');
      on.setAttribute('aria-label', t('Rests on'));
      on.replaceChildren(...floors.map((f) => new Option(f.name, f.id)));
      on.value = this.restsOn;
      on.onchange = () => { this.on = on.value; };
      const label = document.createElement('label');
      label.append(t('Rests on') + ' ', on);
      el.querySelector('[data-act="dormer"]')!.before(label);
    }
    const [pitch] = el.querySelectorAll('input');
    pitch.parentElement!.after(overField.el);
    const over = overField.input;
    const cur = () => this.current;
    const set = (fields: Record<string, unknown>) => { const i = cur(); if (i !== null) this.commit([{ op: 'roof.set', roof: this.ref(i), ...fields } as EditCommand]); };
    type.onchange = () => { this.type = type.value as RoofType; set({ type: this.type }); };
    // a value the core would refuse is said beside the field and never used (#464)
    const checked = (input: HTMLInputElement, problem: (v: number) => string, use: (v: number) => void) => {
      const error = inlineError(input);
      input.parentElement!.append(error.el);
      const wrong = () => (input.validity.badInput || !input.value.trim() ? t('Enter a number') : problem(Number(input.value)));
      input.oninput = () => { if (!wrong()) error.set(''); };
      input.onchange = () => { const message = wrong(); error.set(message); if (!message) use(Number(input.value)); };
      return error;
    };
    this.errors = [
      checked(pitch, (v) => (v < 0 ? t('At least {min}{u}', { min: 0, u: '°' }) : v >= ROOF_PITCH_LIMIT ? t('Under {max}°', { max: ROOF_PITCH_LIMIT }) : ''), (v) => { this.pitch = v; set({ pitch: v }); }),
    ];
    over.addEventListener('change', () => { const g = overField.get(); if (g === '') return; const v = Number(g); this.overhang = v; const i = cur(); if (i !== null) this.overhangTo(i, v); });
    ridge.onchange = () => { this.ridge = ridge.value as '' | 'x' | 'y'; set({ ridge: this.ridge || null }); };
    mode.onchange = () => { this.mode = mode.value as 'walls' | 'outline'; this.corner = null; };
    el.querySelector<HTMLButtonElement>('[data-act="dormer"]')!.onclick = () => this.addDormer();
    el.querySelector<HTMLButtonElement>('[data-act="window"]')!.onclick = () => this.addWindow();
    el.querySelector<HTMLButtonElement>('[data-act="chimney"]')!.onclick = () => this.addChimney();
    this.fill();
  }

  /** The tool bar shows the selected roof's values (or the next roof's). */
  private fill(): void {
    const el = this.bar;
    if (!el || !el.isConnected) return;
    const [type, ridge, mode] = el.querySelectorAll('select');
    const [pitch] = el.querySelectorAll('input');
    const i = this.current, roof = i !== null ? this.house?.site.roofs[i] : null;
    type.value = roof?.type ?? this.type;
    pitch.value = String(roof ? r2(roof.pitch) : this.pitch);
    pitch.disabled = (roof?.type ?? this.type) === 'flat';
    this.overField?.set(String(roof ? roof.overhang : this.overhang));
    ridge.value = roof ? (roof.ridge ?? '') : this.ridge;
    mode.value = this.mode;
    for (const e of this.errors) e.set('');
    for (const b of el.querySelectorAll<HTMLButtonElement>('button[data-act]')) b.disabled = !roof || ((b.dataset.act === 'dormer' || b.dataset.act === 'window') && roof.type === 'flat') || (b.dataset.act === 'chimney' && !!roof.chimney);
  }

  addDormer(): void {
    const i = this.current, h = this.house;
    const cmd = i !== null && h ? dormerCommand(h, i) : null;
    if (cmd && this.commit([cmd])) this.ov.note(t('Dormer added: drag it along the roof; Properties has its size and window.'), 'info', 4000);
  }

  addWindow(): void {
    const i = this.current, h = this.house;
    const cmd = i !== null && h ? roofWindowCommand(h, i) : null;
    if (cmd && this.commit([cmd])) this.ov.note(t('Roof window added: Properties (roof_window.set) has its position and size.'), 'info', 4000);
  }

  addChimney(): void {
    const i = this.current;
    if (i === null) return;
    this.commit([{ op: 'roof.set', roof: this.ref(i), chimney: true } as EditCommand]);
  }
}

// ---- Properties: the friendly fields of a selected roof or dormer (panel.ts calls this) ----------------

function el(tag: string, attrs: Record<string, string> = {}, ...kids: (string | Node)[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}
function row(label: string, control: HTMLElement): HTMLElement {
  return el('div', { class: 'f' }, el('span', {}, label), el('div', { class: 'vals' }, control));
}

/** The roof.add for a curved outer wall that bends outwards and has no roof along it; pitched and covered like the
 *  first sloped roof. Null: it needs none. */
export function bayRoofCommand(ed: Editor, src: string): EditCommand | null {
  const h = docHouse(ed), floor = h?.floors.find((f) => f.walls.some((w) => w.src === src)), wall = floor?.walls.find((w) => w.src === src);
  if (!h || !floor || !wall?.arc || !wall.outer) return null;
  const o = bayOutline(wall)!, q = outerBox({ ...floor, walls: floor.walls.filter((w) => !w.arc) });
  const [a, b] = [o.points[o.against!], o.points[0]], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], tip = o.points[Math.floor(o.points.length / 2)];
  const c = q ? [(q[0] + q[2]) / 2, (q[1] + q[3]) / 2] : m;
  if (q && (tip[0] - m[0]) * (m[0] - c[0]) + (tip[1] - m[1]) * (m[1] - c[1]) <= 0) return null;      // bends into the house
  const along = (r: Roof) => !!r.outline?.points.some((p) => Math.hypot(p[0] - tip[0], p[1] - tip[1]) < 0.3);
  if (h.site.roofs.some(along)) return null;
  const like = h.site.roofs.findIndex((r) => r.type !== 'flat'), raw = like >= 0 ? rawRoofs(ed.raw)[like] : null;
  return { op: 'roof.add', type: 'hip', wall: src, ...(raw?.pitch ? { pitch: raw.pitch } : {}), ...(raw?.material ? { material: raw.material } : {}) } as EditCommand;
}

/** The ridge and eaves heights are above the floor the roof rests on: say which, and the height above the ground floor too (#739). */
function heightsRow(h: House, info: RoofInfo | null, roof: Roof): HTMLElement | false {
  const on = h.floors.find((f) => f.id === info?.floor);
  if (!info || !on) return false;
  const ground = h.floors.reduce((a, f) => (f.z < a.z ? f : a), h.floors[0]!);
  const name = (f: { name?: string; id: string }) => f.name || f.id;
  const part = (label: string, v: number) => {
    const above = t('{height} above {floor}', { height: showLength(v), floor: name(on) });
    return `${label} ${ground.id === on.id ? above : `${above}, ${t('{height} above {floor}', { height: showLength(v + on.z - ground.z), floor: name(ground) })}`}`;
  };
  const eave = roof.eave ?? info.eave;
  const lines = [...(roof.type !== 'flat' ? [part(t('Ridge'), info.ridgeHeight)] : []), part(t('Eaves'), eave)];
  return el('div', { class: 'f', 'data-roof': 'heights' }, el('span', {}, t('Heights')), el('div', { class: 'vals' }, ...lines.map((l) => el('div', { class: 'ro' }, l))));
}

/** The Roof (or Dormer) section of Properties: type, pitch, ridge height, overhang, eaves, ridge direction; a
 *  dormer's side, position and size; buttons for a dormer and a chimney. Each change is one command. */
export function roofSection(ed: Editor, s: Selection, done: () => void): HTMLElement[] {
  const target = roofOfSelection(s), h = docHouse(ed);
  if (!target || !h) return [];
  const roof = h.site.roofs[target.i], info = roofInfo(h, target.i);
  if (!roof) return [];
  const name = roofRef(h, target.i);
  const run = (cmd: Record<string, unknown>): boolean => { const ok = ed.edit((d) => { applyCommands(d, [cmd as EditCommand]); }); done(); return ok; };
  const num = (label: string, value: number | null | undefined, unit: string, onSet: (v: number | null) => void) => {
    // the shared field: it shows and reads the chosen units (#731) and steps and copies as a length
    const f = numberField({ label, unit: unit === '°' ? '°' : 'm', value: value === null || value === undefined ? '' : String(r2(value)), commit: (v) => { onSet(v); } });
    f.input.dataset.copyShown = f.input.value;
    if (value !== null && value !== undefined) f.input.dataset.copyValue = String(value);
    return row(label, el('span', { class: 'unit' }, ...f.nodes));
  };
  const choose = (label: string, values: [string, string][], value: string, onSet: (v: string) => void) => {
    const sel = el('select', { 'aria-label': label }) as HTMLSelectElement;
    sel.replaceChildren(...values.map(([v, l]) => new Option(l, v)));
    sel.value = value;
    sel.onchange = () => onSet(sel.value);
    return row(label, sel);
  };
  if (target.w !== undefined) {               // a roof window (#202)
    const w = roof.windows?.[target.w];
    if (!w) return [];
    const ws = `${name}.windows[${target.w}]`;
    const set = (f: Record<string, unknown>) => run({ op: 'roof_window.set', window: ws, ...f });
    const text = (label: string, value: string | null | undefined, hint: string, onSet: (v: string | null) => void) => {
      const i = el('input', { type: 'text', 'aria-label': label, placeholder: hint, value: value ?? '' }) as HTMLInputElement;
      i.onchange = () => onSet(i.value.trim() || null);
      return row(label, i);
    };
    const slopes = roof.type === 'shed' ? [roof.low ?? 's'] : info?.axis === 'y' ? ['e', 'w'] : ['n', 's'];
    const rm = el('button', { type: 'button', 'data-act': 'remove-roof-window' }, t('Remove roof window')) as HTMLButtonElement;
    rm.onclick = () => { run({ op: 'roof_window.remove', window: ws }); const sel = ed.selectionFrom({ src: name }); if (sel) ed.select(sel); };
    return [el('div', { class: 'sec' }, el('h4', {}, t('Roof window · {name}', { name: roof.name })),
      choose(t('Slope'), slopes.map((x) => [x, t(x)] as [string, string]), w.side, (v) => set({ side: v })),
      num(t('Middle at'), w.at, 'm', (v) => v !== null && set({ at: v })),
      num(t('Up the slope'), w.up, 'm', (v) => v !== null && set({ up: v })),
      num(t('Width'), w.width, 'm', (v) => v !== null && set({ width: v })),
      num(t('Height'), w.height, 'm', (v) => v !== null && set({ height: v })),
      inGroup(text(t('Frame'), w.frame, 'frame', (v) => set({ frame: v })), 'appearance'),
      inGroup(text(t('Entity'), w.entity, 'binary_sensor.…', (v) => set({ entity: v })), 'ha'),
      el('div', { class: 'actions' }, rm))];
  }
  if (target.k !== undefined) {
    const d = roof.dormers?.[target.k];
    if (!d) return [];
    const ds = `${name}.dormers[${target.k}]`;
    const set = (f: Record<string, unknown>) => run({ op: 'dormer.set', dormer: ds, ...f });
    return [el('div', { class: 'sec' }, el('h4', {}, t('Dormer')),
      choose(t('Type'), [['gable', t('gable')], ['shed', t('shed')]], d.type, (v) => set({ type: v })),
      choose(t('Slope'), (info?.axis === 'y' ? ['e', 'w'] : ['n', 's']).map((x) => [x, t(x)] as [string, string]), d.side, (v) => set({ side: v })),
      num(t('Middle at'), d.at, 'm', (v) => v !== null && set({ at: v })),
      num(t('Width'), d.width, 'm', (v) => v !== null && set({ width: v })),
      num(t('Setback'), d.setback, 'm', (v) => set({ setback: v })),
      num(t('Pitch'), d.pitch, '°', (v) => set({ pitch: v })),
      num(t('Window width'), d.window?.width ?? null, 'm', (v) => set({ window: v === null ? false : { width: v } })))];
  }
  const set = (f: Record<string, unknown>) => run({ op: 'roof.set', roof: name, ...f });
  const raw = rawRoofs(ed.raw)[target.i];
  // pitch and overhang, when left out, are the built-in ones (#346): shown as such, with a reset when written
  const own = (label: string, key: 'pitch' | 'overhang', unit: string, onSet: (v: number | null) => void, reset: () => void) => {
    const info = inherited(ed.raw, [...roofsPath(ed.raw), target.i], key);
    const line = num(label, info && !info.set ? null : roof[key], unit, onSet);
    if (!info) return line;
    const input = line.querySelector('input')!;
    if (!info.set) {
      input.placeholder = String(lengthText(info.value as number, unit === '°' ? '°' : 'm'));
      input.dataset.copyShown = input.placeholder;
      input.dataset.copyValue = String(info.value);
    }
    mark({ row: line, label, key, raw: ed.raw, vals: line.querySelector<HTMLElement>('.vals')!, inputs: [input], summary: summarize([info]), reset });
    return line;
  };
  const eaves = (v: number | null) => set({ overhang: v === null ? null : raw && typeof raw.overhang === 'object' ? { ...raw.overhang, eaves: v } : v });
  // what it covers, where walls are curved (#546)
  const coversRow = () => {
    const now = roof.wall ? 'wall' : roof.outline ? 'walls' : 'box';
    return choose(t('Covers'), [...(roof.wall ? [['wall', t('one curved wall')] as [string, string]] : []), ['walls', t('along the outer walls')], ['box', t('a rectangle')]], now,
      (v) => { if (v !== 'wall') set({ follow: v === 'walls', ...(roof.wall ? { wall: null } : {}) }); });
  };
  const rows = [
    // a refused change leaves the roof as it was: say so (#739)
    choose(t('Type'), ROOF_TYPES.map((x) => [x, t(x)] as [string, string]), roof.type, (v) => { if (!set({ type: v })) ed.toast(t('{why} The roof is still {type}.', { why: ed.refusal, type: t(roof.type) })); }),
    roof.type !== 'flat' && own(t('Pitch'), 'pitch', '°', (v) => v !== null && set({ pitch: v }), () => set({ pitch: null })),
    roof.type === 'gambrel' && num(t('Lower pitch'), roof.lower_pitch ?? 60, '°', (v) => set({ lower_pitch: v })),
    roof.type === 'gambrel' && num(t('Break'), roof.break ?? (info ? Math.min(info.half, info.half * 0.25) : null), 'm', (v) => set({ break: v })),
    roof.type !== 'flat' && info && num(t('Ridge height'), info.ridgeHeight, 'm', (v) => v !== null && set({ ridge_height: v })),
    own(t('Overhang'), 'overhang', 'm', eaves, () => {   // the gables' own overhang stays
      const verge = (raw?.overhang as { gables?: number } | undefined)?.gables;
      set({ overhang: verge === undefined ? null : { gables: verge } });
    }),
    (roof.type === 'gable' || roof.type === 'gambrel') && num(t('Gable overhang'), roof.verge ?? null, 'm', (v) => set({ overhang: v === null ? roof.overhang : { eaves: roof.overhang, gables: v } })),
    num(t('Eaves height'), roof.eave ?? info?.eave ?? null, 'm', (v) => set({ eave: v })),
    heightsRow(h, info, roof),
    (roof.type === 'gable' || roof.type === 'hip' || roof.type === 'gambrel') && choose(t('Ridge'), [['', t('along the long side')], ['x', t('along x')], ['y', t('along y')]], roof.ridge && raw?.ridge ? roof.ridge : '', (v) => set({ ridge: v || null })),
    (roof.type === 'flat' || roof.type === 'hip') && !!(roof.outline || roof.follow !== undefined) && coversRow(),
    roof.type === 'shed' && choose(t('Low side'), ['n', 's', 'e', 'w'].map((x) => [x, t(x)] as [string, string]), roof.low ?? 's', (v) => set({ low: v })),
  ].filter(Boolean) as HTMLElement[];
  const parts = el('div', { class: 'actions' });
  if (roof.type !== 'flat' && roof.type !== 'gambrel' && !roof.outline) {
    const b = el('button', { type: 'button' }, t('+ Dormer')) as HTMLButtonElement;
    b.onclick = () => { const cmd = dormerCommand(h, target.i); if (cmd) run(cmd as Record<string, unknown>); };
    parts.append(b);
  }
  if (roof.type !== 'flat' && roof.type !== 'gambrel' && !roof.outline) {
    const w = el('button', { type: 'button' }, t('+ Roof window')) as HTMLButtonElement;
    w.onclick = () => { const cmd = roofWindowCommand(h, target.i); if (cmd) run(cmd as Record<string, unknown>); };
    parts.append(w);
  }
  const c = el('button', { type: 'button' }, roof.chimney ? t('− Chimney') : t('+ Chimney')) as HTMLButtonElement;
  c.onclick = () => set({ chimney: roof.chimney ? null : true });
  parts.append(c);
  return [el('div', { class: 'sec' }, el('h4', {}, t('Roof · {name}', { name: roof.name })), ...rows,
    row(t('Dormers'), el('span', { class: 'ro' }, String(roof.dormers?.length ?? 0))), row(t('Roof windows'), el('span', { class: 'ro' }, String(roof.windows?.length ?? 0))), parts)];
}

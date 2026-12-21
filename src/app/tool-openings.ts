// The openings tool (W04): hover a wall for a ghost of the opening with the free wall either side
// (openingHost), click to add it (opening.add), drag one along its wall (opening.move), type an
// exact offset from either end, X / Shift+X flip a door's hinge / swing (opening.set flip).
import type { Editor } from './editor.ts';
import type { EditCommand } from './commands.ts';
import { floorSetting, openingAt } from './edits.ts';
import { DRAW, prismEdges, wallPoly } from './overlay.ts';
import { dist, project, wallAt, type P, type WallLine } from './snap.ts';
import { Tool } from './tool-base.ts';
import { FloatInput } from './tool-input.ts';
import { centreOf, parseOffset, type OffsetAt } from './tool-logic.ts';
import { ERROR } from './tool-overlay.ts';
import { offsetsOf, openingHost, type OpeningHost, type OpeningValidation } from '../geom/openings.ts';
import type { House } from '../core/spec.ts';

/** The wall under the pointer and how far along it (t, metres from `from`). */
export function wallHit(ed: Editor, ev: PointerEvent | MouseEvent, walls: WallLine[]): { wall: WallLine; t: number } | null {
  if (ed.vp.drafting) {
    // The plan's own geometry: an opening counts as its host wall; hidden walls can't be hit.
    if (ed.vp.hiddenLayers.has('walls')) return null;
    const h = ed.planPick(ev, { only: ['walls', 'openings'], active: null });
    const own = h && walls.find((x) => x.src === (h.wall ?? h.src));
    return own && h.t !== undefined ? { wall: own, t: h.t } : null;
  }
  // the walls' objects hold every wall of the floor: the wall is the one where the pointer hit them
  const hit = ed.ready && ed.vp.pick(ev, (x) => !!x.wallPart && x.role !== 'window');
  if (hit) {
    const w = ed.wallAtPoint(String(hit.extras.floor), hit.point);
    const own = w && walls.find((x) => x.src === w.wall.src);
    if (own) return { wall: own, t: project([hit.point[0], hit.point[1]], own).t };
  }
  const p = ed.vp.floorPoint(ev);
  if (!p) return null;
  const a = wallAt(p, walls, 0.1);
  return a ? { wall: a.wall, t: a.t } : null;
}

type Kind = 'window' | 'door' | 'open';
interface Slide { src: string; j: number; ops: number; grab: number; centre: number; width: number; kind: Kind }

export class OpeningTool extends Tool {
  readonly name = 'openings';
  readonly hint = 'Click a wall to add a window, door or opening; drag one along its wall. Type an offset (1.2 from the start, 0.8 e from the end, 2 c centre). X flips a door\'s hinge, Shift+X its swing. Shift: no snapping.';
  private kind: Kind = 'window';
  private width = '';
  private slide: Slide | null = null;
  /** The last free place hovered (a typed offset adds there when nothing is selected). */
  private spot: { src: string; centre: number } | null = null;
  private lastEv: PointerEvent | null = null;
  private input: FloatInput | null = null;
  private hosts: { house: House | null; map: Map<string, OpeningHost | null> } = { house: null, map: new Map() };

  options(el: HTMLElement): void {
    el.innerHTML = `<select id="op-kind"><option value="window">window</option><option value="door">door</option><option value="open">opening</option></select>
      <label>width <input type="number" id="op-w" step="0.05" min="0.2" placeholder="default"></label>`;
    const k = el.querySelector<HTMLSelectElement>('#op-kind')!, w = el.querySelector<HTMLInputElement>('#op-w')!;
    k.value = this.kind;
    w.value = this.width;
    k.onchange = () => { this.kind = k.value as Kind; };
    w.onchange = () => { this.width = w.value; };
  }

  deactivate(): void { this.slide = null; this.spot = null; this.input?.close(); super.deactivate(); }

  cancel(): void {
    this.slide = null;
    this.clearHover();
  }

  private clearHover(): void {
    this.ov.clear('op');
    this.ed.overlay.set('tool-ghost', null);
    this.ed.overlay.label('tool-off', null);
    this.ov.note(null);
  }

  private widthFor(kind = this.kind): number {
    const w = parseFloat(this.width);
    if (w > 0) return w;
    const raw = this.ed.raw, fi = this.vp.floor;
    return kind === 'door' ? floorSetting(raw, fi, 'door_width', 0.9) : kind === 'open' ? 1.0 : floorSetting(raw, fi, 'window_width', 1.2);
  }

  /** The host of a wall on the viewed floor, from the normalized house (cached per build). */
  private host(src: string): OpeningHost | null {
    const house = this.ed.house ?? null;
    if (this.hosts.house !== house) this.hosts = { house, map: new Map() };
    if (!this.hosts.map.has(src)) {
      const f = house?.floors[this.vp.floor];
      const i = f ? f.walls.findIndex((w) => w.src === src) : -1;
      this.hosts.map.set(src, f && i >= 0 ? openingHost(f.walls, i, f) : null);
    }
    return this.hosts.map.get(src)!;
  }

  /** The index in the host's ops (sorted) of the house file's opening j. */
  private opsIndex(h: OpeningHost, src: string, j: number): number {
    const o = (this.ed.doc!.get([...this.ed.doc!.pathOf(src), 'openings', j]) as any) ?? {};
    const off = +(o.offset ?? 0);
    let best = -1, bd = Infinity;
    h.wall.ops.forEach((op, k) => { const d = Math.abs(offsetsOf(h.frame, op).fromStart - off); if (d < bd) { bd = d; best = k; } });
    return bd < 0.01 ? best : -1;
  }

  /** Ghost and spans of an opening centred `centre` m along the wall; its validation. */
  private preview(w: WallLine, centre: number, width: number, kind: Kind, ignore?: number): OpeningValidation | null {
    const h = this.host(w.src);
    const off = centre - width / 2;
    const f = this.ed.house?.floors[this.vp.floor];
    const sill = kind === 'window' ? (f?.sill ?? 0.9) : 0;
    const head = kind === 'door' ? (f?.door_height ?? 2.1) : (f?.head ?? 2.1);
    const v = h ? h.check({ kind, width, at: { centre } }, ignore !== undefined && ignore >= 0 ? ignore : undefined) : null;
    const ok = !v || v.ok;
    this.ov.set('op-ghost', prismEdges(wallPoly(w.from, w.to, w.thickness + 0.06, off, off + width), this.fz + sill, this.fz + head, ok ? DRAW : ERROR));
    const L = dist(w.from, w.to);
    const along = (t: number): P => [w.from[0] + ((w.to[0] - w.from[0]) * t) / L, w.from[1] + ((w.to[1] - w.from[1]) * t) / L];
    if (v) {
      const { before, after } = v.sides;
      this.ov.tag('op-before', before.width > 0.005 ? `${before.width.toFixed(2)} m` : null, this.at3(along((before.from + before.to) / 2), 0.05), 'dim');
      this.ov.tag('op-after', after.width > 0.005 ? `${after.width.toFixed(2)} m` : null, this.at3(along((after.from + after.to) / 2), 0.05), 'dim');
    }
    this.ov.tag('op-at', `${off.toFixed(2)} m from the start · ${(L - off - width).toFixed(2)} m from the end`, this.at3(along(centre), head + 0.2), ok ? 'plain' : 'error');
    const errors = v?.issues.filter((i) => i.severity === 'error') ?? [];
    const warnings = v?.issues.filter((i) => i.severity === 'warning') ?? [];
    this.ov.note(errors.length ? errors.map((i) => i.message).join('; ') : warnings.length ? warnings.map((i) => i.message).join('; ') : null, errors.length ? 'error' : 'warning');
    return v;
  }

  /** Centre for a pointer t along wall w: the near edge on the grid, kept on the wall. */
  private centreAt(w: WallLine, t: number, width: number, free: boolean): number {
    const L = dist(w.from, w.to);
    let off = t - width / 2;
    if (this.ed.gridStep > 0 && !free) off = Math.round(off / this.ed.gridStep) * this.ed.gridStep;
    off = Math.max(0, Math.min(L - width, off));
    return off + width / 2;
  }

  hover(ev: PointerEvent): void {
    this.lastEv = ev;
    this.ov.track(ev);
    if (this.input?.isOpen) { this.input.moveTo(ev); return; }
    const h = wallHit(this.ed, ev, this.walls);
    if (!h) { this.spot = null; return this.clearHover(); }
    const raw = this.ed.doc!.get(this.ed.doc!.pathOf(h.wall.src)) as any;
    const j = openingAt(raw, h.t);
    if (j >= 0) {
      // an opening already there: show where it stands; drag to slide it
      this.spot = null;
      const o = raw.openings[j], kind = (o.type ?? 'window') as Kind, width = +(o.width ?? this.widthFor(kind));
      const host = this.host(h.wall.src);
      this.preview(h.wall, +(o.offset ?? 0) + width / 2, width, kind, host ? this.opsIndex(host, h.wall.src, j) : undefined);
      this.ov.tag('op-at', `drag to slide${kind === 'door' ? ' · select it, then X flips' : ''}`, this.at3(h.wall.from, 0.1), 'plain');
      return;
    }
    const L = dist(h.wall.from, h.wall.to), width = Math.min(this.widthFor(), L);
    const centre = this.centreAt(h.wall, h.t, width, ev.shiftKey);
    this.spot = { src: h.wall.src, centre };
    this.preview(h.wall, centre, width, this.kind);
  }

  down(ev: PointerEvent): boolean {
    this.ov.clearNote();
    const h = wallHit(this.ed, ev, this.walls);
    if (!h) return false;
    const raw = this.ed.doc!.get(this.ed.doc!.pathOf(h.wall.src)) as any;
    const j = openingAt(raw, h.t);
    if (j < 0) return false;
    const o = raw.openings[j], kind = (o.type ?? 'window') as Kind;
    const width = +(o.width ?? this.widthFor(kind)), centre = +(o.offset ?? 0) + width / 2;
    this.ed.select(this.ed.openingSel(h.wall.src, j));
    const host = this.host(h.wall.src);
    this.slide = { src: h.wall.src, j, ops: host ? this.opsIndex(host, h.wall.src, j) : -1, grab: h.t - centre, centre, width, kind };
    return true;
  }

  drag(ev: PointerEvent): void {
    const s = this.slide;
    if (!s) return;
    this.ov.track(ev);
    const w = this.walls.find((x) => x.src === s.src);
    const p = this.vp.floorPoint(ev);
    if (!w || !p) return;
    s.centre = this.centreAt(w, project(p, w).t - s.grab, s.width, ev.shiftKey);
    this.preview(w, s.centre, s.width, s.kind, s.ops);
  }

  up(_ev: PointerEvent, moved: boolean): void {
    const s = this.slide;
    this.slide = null;
    this.clearHover();
    if (!s || !moved) return;
    if (this.commit([{ op: 'opening.move', opening: `${s.src}.openings[${s.j}]`, centre: +s.centre.toFixed(3) }])) {
      this.ed.select(this.ed.openingSel(s.src, s.j));
    }
  }

  click(ev: PointerEvent): void {
    // The hover tags and ghost go with the click (task #8); the next pointer move shows them again.
    this.clearHover();
    const h = wallHit(this.ed, ev, this.walls);
    if (!h) return this.ed.select(this.ed.pickSelection(ev));
    const raw = this.ed.doc!.get(this.ed.doc!.pathOf(h.wall.src)) as any;
    const j = openingAt(raw, h.t);
    if (j >= 0) return this.ed.select(this.ed.openingSel(h.wall.src, j));
    const L = dist(h.wall.from, h.wall.to), width = Math.min(this.widthFor(), L);
    this.add(h.wall.src, { centre: +this.centreAt(h.wall, h.t, width, ev.shiftKey).toFixed(3) }, width);
  }

  private add(src: string, at: OffsetAt, width: number): boolean {
    const cmd = { op: 'opening.add', wall: src, kind: this.kind, width: +width.toFixed(3), ...at } as EditCommand;
    const changes = this.commit([cmd]);
    const j = Number(/openings\[(\d+)\]$/.exec(String(changes?.[0]?.id ?? ''))?.[1]);
    if (!changes || !Number.isInteger(j)) return false;
    this.ed.select(this.ed.openingSel(src, j));
    if (changes[0].warnings?.length) this.ov.note(changes[0].warnings.join('; '), 'warning', 5000);
    return true;
  }

  /** The selected opening, when it is on the viewed floor. */
  private selected(): { src: string; j: number; o: any } | null {
    const s = this.ed.selection;
    if (s?.kind !== 'opening' || !s.wall || s.index === undefined || !this.walls.some((w) => w.src === s.wall)) return null;
    const o = this.ed.doc!.get([...this.ed.doc!.pathOf(s.wall), 'openings', s.index]);
    return o ? { src: s.wall, j: s.index, o } : null;
  }

  // ---- typed offsets ----------------------------------------------------------------------------

  private get inp(): FloatInput {
    this.input ??= new FloatInput(this.vp.el, '1.2 · 0.8 e · 2 c', {
      input: (text) => this.typedPreview(text),
      enter: (text) => this.typedEnter(text),
      close: () => this.clearHover(),
    }, 'opening-input');
    return this.input;
  }

  /** What a typed offset applies to: the selected opening (move), else the hovered free place (add). */
  private typedTarget(): { w: WallLine; width: number; kind: Kind; move?: { j: number; ops: number } } | null {
    const sel = this.selected();
    if (sel) {
      const w = this.walls.find((x) => x.src === sel.src)!;
      const kind = (sel.o.type ?? 'window') as Kind, width = +(sel.o.width ?? this.widthFor(kind));
      const host = this.host(sel.src);
      return { w, width, kind, move: { j: sel.j, ops: host ? this.opsIndex(host, sel.src, sel.j) : -1 } };
    }
    const w = this.spot && this.walls.find((x) => x.src === this.spot!.src);
    return w ? { w, width: Math.min(this.widthFor(), dist(w.from, w.to)), kind: this.kind } : null;
  }

  private typedPreview(text: string): void {
    const t = this.typedTarget();
    if (!t || !text.trim()) { this.input?.error(null); return; }
    const r = parseOffset(text);
    if (!r.ok) { this.input?.error(r.message); return; }
    this.input?.error(null);
    this.preview(t.w, centreOf(r.at, t.width, dist(t.w.from, t.w.to)), t.width, t.kind, t.move?.ops);
  }

  private typedEnter(text: string): boolean {
    const t = this.typedTarget();
    if (!t) { this.input?.close(); return false; }
    if (!text.trim()) { this.input?.close(); return false; }
    const r = parseOffset(text);
    if (!r.ok) { this.input?.error(r.message); return false; }
    let ok: boolean;
    if (t.move) {
      ok = !!this.commit([{ op: 'opening.move', opening: `${t.w.src}.openings[${t.move.j}]`, ...r.at } as EditCommand]);
      if (ok) this.ed.select(this.ed.openingSel(t.w.src, t.move.j));
    } else ok = this.add(t.w.src, r.at, t.width);
    if (!ok) { this.input?.error(this.ov.noteText ?? 'refused'); return false; }
    this.input?.close();
    return true;
  }

  key(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key.toLowerCase() === 'x') {
      const sel = this.selected();
      if (!sel) return false;
      const flip = e.shiftKey ? 'swing' : 'hinge';
      if (this.commit([{ op: 'opening.set', opening: `${sel.src}.openings[${sel.j}]`, flip: [flip] }])) {
        this.ed.select(this.ed.openingSel(sel.src, sel.j));
        this.ov.note(flip === 'hinge' ? 'hinge flipped' : 'swing flipped', 'info', 2000);
      }
      return true;
    }
    if (/^[0-9.,]$/.test(e.key) && (this.selected() || this.spot)) {
      this.inp.open(e.key, this.lastEv);
      return true;
    }
    return false;
  }
}

// The openings tool (W04): hover a wall for a ghost of the opening with the free wall either side
// (openingHost), click to add it (opening.add), drag one along its wall (opening.move), type an
// exact offset from either end, X / Shift+X flip a door's hinge / swing (opening.set flip).
import { showLength } from '../core/display-units.ts';
import type { Editor } from './editor.ts';
import type { EditCommand } from './commands.ts';
import { openingAt } from './edits.ts';
import { optionBar } from './option-bar.ts';
import { dist, faceSide, project, wallAt, type WallLine } from './snap.ts';
import { Tool } from './tool-base.ts';
import { FloatInput } from './tool-input.ts';
import { centreOf, parseOffset, type OffsetAt } from './tool-logic.ts';
import { OpeningSlider } from './tool-opening-drag.ts';
import { RoofWindowPlacer } from './tool-roofwin.ts';
import { t } from './i18n.ts';

/** The wall under the pointer, how far along it (t, metres from `from`) and which face the pointer
 *  is on (side: +1 left, -1 right, seen from `from`; in 3D the face hit or the camera's side). */
export function wallHit(ed: Editor, ev: PointerEvent | MouseEvent, walls: WallLine[]): { wall: WallLine; t: number; side: number } | null {
  const sideOf = (w: WallLine, d: number) => (d >= 0 ? 1 : -1);
  if (ed.vp.drafting) {
    // The plan's own geometry: an opening counts as its host wall; hidden walls can't be hit.
    if (ed.vp.hiddenLayers.has('walls')) return null;
    const h = ed.planPick(ev, { only: ['walls', 'openings'], active: null });
    const own = h && walls.find((x) => x.src === (h.wall ?? h.src));
    return own && h.t !== undefined ? { wall: own, t: h.t, side: sideOf(own, project(h.p, own).d) } : null;
  }
  // the walls' (and windows') objects hold every wall of the floor: the wall is the one where the
  // pointer hit them; the face is the one hit, or for the top the one towards the camera (#49)
  const hit = ed.ready && ed.vp.pick(ev, (x) => !!x.wallPart);
  if (hit) {
    const w = ed.wallAtPoint(String(hit.extras.floor), hit.point);
    const own = w && walls.find((x) => x.src === w.wall.src);
    if (own) {
      const q: [number, number] = [hit.point[0], hit.point[1]];
      const L = dist(own.from, own.to) || 1;
      const across = (hit.normal[1] * (own.to[0] - own.from[0]) - hit.normal[0] * (own.to[1] - own.from[1])) / L;
      const near = ed.vp.floorPoint(ev, hit.point[2] + 1);       // up the ray: towards the camera
      const d = Math.abs(across) > 0.5 ? across : near ? project(near, own).d : project(q, own).d;
      return { wall: own, t: project(q, own).t, side: sideOf(own, d) };
    }
  }
  const p = ed.vp.floorPoint(ev);
  if (!p) return null;
  const a = wallAt(p, walls, 0.1);
  return a ? { wall: a.wall, t: a.t, side: sideOf(a.wall, a.d) } : null;
}

type Kind = 'window' | 'door' | 'open';

export class OpeningTool extends Tool {
  readonly name = 'openings';
  readonly hint = t('Click a wall to place it; drag one along its wall. A door opens towards the side you point at. It snaps to the grid and the wall\'s middle. Type an offset (1.2 from the start, 0.8 e from the end, 2 c centre). X flips a door\'s hinge, Shift+X its swing. Roof window: click a roof\'s slope. Alt: no snapping.');
  private kind: Kind = 'door';
  private width = '';
  readonly slider = new OpeningSlider(this.ed, (cmds) => this.commit(cmds));
  /** The last free place hovered (a typed offset adds there when nothing is selected). */
  private spot: { src: string; centre: number; side: number } | null = null;
  private lastEv: PointerEvent | null = null;
  private input: FloatInput | null = null;
  /** "Roof window" chosen: the pointer places a roof window on the roof under it (#202). */
  private onRoof = false;
  readonly roofWin = new RoofWindowPlacer(this.ed, (cmds) => this.commit(cmds));

  options(el: HTMLElement): void {
    const bar = optionBar(el);
    bar.chips({ id: 'op-kinds', label: t('Opening type'), value: this.onRoof ? 'roofwin' : this.kind, native: { id: 'op-kind', label: 'type' },
      options: [{ value: 'door', label: t('Door') }, { value: 'window', label: t('Window') }, { value: 'open', label: t('Opening') }, { value: 'roofwin', label: t('Roof window'), title: t('A window in a roof\'s slope: point at the roof') }],
      onPick: (v) => { this.onRoof = v === 'roofwin'; if (!this.onRoof) this.kind = v as Kind; this.clearHover(); } });
    const presets = bar.chips({ id: 'op-presets', label: t('Width'), value: this.width,
      options: [{ value: '', label: t('Auto'), title: t('The kind\'s usual width') }, ...['0.6', '0.8', '0.9', '1.2', '1.5'].map((v) => ({ value: v, label: showLength(+v, (m) => `${Math.round(m * 100)} cm`) }))],
      onPick: (v) => { this.width = v; custom.set(v); } });
    const custom = bar.number({ id: 'op-w', label: t('custom'), unit: 'm', step: 0.05, min: 0.2, value: this.width,
      onInput: (v) => { this.width = v; presets.set(v); } });
  }

  deactivate(): void { this.slider.cancel(); this.spot = null; this.input?.close(); this.vp.el.style.cursor = ''; super.deactivate(); }

  cancel(): void {
    this.slider.cancel();
    this.clearHover();
  }

  private clearHover(): void {
    this.ed.live([]);
    this.slider.clear();
    this.ed.overlay.set('tool-ghost', null);
    this.ed.overlay.label('tool-off', null);
    this.roofWin.clear();
  }

  private widthFor(kind = this.kind): number {
    const w = parseFloat(this.width);
    return w > 0 ? w : this.slider.widthFor(kind);
  }

  private preview(w: WallLine, centre: number, width: number, kind: Kind, ignore?: number, side = 0) {
    return this.slider.preview(w, centre, width, kind, ignore, side);
  }

  hover(ev: PointerEvent): void {
    this.lastEv = ev;
    this.ov.track(ev);
    if (this.input?.isOpen) { this.input.moveTo(ev); return; }
    if (this.onRoof) { this.spot = null; this.roofWin.hover(ev, parseFloat(this.width)); return; }
    const h = wallHit(this.ed, ev, this.walls);
    if (!h) { this.spot = null; return this.clearHover(); }
    const raw = this.ed.doc!.get(this.ed.doc!.pathOf(h.wall.src)) as any;
    const j = openingAt(raw, h.t);
    if (j >= 0) {
      // an opening already there: show where it stands; drag to slide it
      this.spot = null;
      this.ed.live([]);
      const o = raw.openings[j], kind = (o.type ?? 'window') as Kind, width = +(o.width ?? this.widthFor(kind));
      this.slider.preview(h.wall, +(o.offset ?? 0) + width / 2, width, kind, this.slider.opsIndex(h.wall.src, j), 0, o);
      this.ov.tag('op-at', kind === 'door' ? t('drag to slide · select it, then X flips') : t('drag to slide'), this.at3(h.wall.from, 0.1), 'plain');
      this.vp.el.style.cursor = 'ew-resize';
      return;
    }
    this.vp.el.style.cursor = '';
    const L = dist(h.wall.from, h.wall.to), width = Math.min(this.widthFor(), L);
    const centre = this.slider.centreAt(h.wall, h.t, width, ev.altKey, this.tol(10));
    this.spot = { src: h.wall.src, centre, side: h.side };
    this.preview(h.wall, centre, width, this.kind, undefined, h.side);
    // in 3D the outline is enough: a hole under the pointer would leave no wall to point at (#495)
    if (this.vp.mode === 'plan') this.ed.live([this.addCommand(h.wall.src, { centre: +centre.toFixed(3) }, width, h.side)]);
  }

  down(ev: PointerEvent): boolean {
    this.ov.clearNote();
    if (this.onRoof) return false;
    const h = wallHit(this.ed, ev, this.walls);
    if (!h) return false;
    const raw = this.ed.doc!.get(this.ed.doc!.pathOf(h.wall.src)) as any;
    const j = openingAt(raw, h.t);
    if (j < 0) return false;
    this.ed.select(this.ed.openingSel(h.wall.src, j));
    return this.slider.begin(h.wall.src, j, ev);
  }

  drag(ev: PointerEvent): void { this.slider.move(ev, this.tol(10)); }

  up(_ev: PointerEvent, moved: boolean): void {
    this.slider.end(moved);
    this.clearHover();
  }

  click(ev: PointerEvent): void {
    // The hover tags and ghost go with the click (task #8); the next pointer move shows them again.
    this.clearHover();
    if (this.onRoof && this.roofWin.click(ev, parseFloat(this.width))) return;
    const h = this.onRoof ? null : wallHit(this.ed, ev, this.walls);
    if (!h) return this.ed.select(this.ed.pickSelection(ev));
    const raw = this.ed.doc!.get(this.ed.doc!.pathOf(h.wall.src)) as any;
    const j = openingAt(raw, h.t);
    if (j >= 0) return this.ed.select(this.ed.openingSel(h.wall.src, j));
    const L = dist(h.wall.from, h.wall.to), width = Math.min(this.widthFor(), L);
    this.add(h.wall.src, { centre: +this.slider.centreAt(h.wall, h.t, width, ev.altKey, this.tol(10)).toFixed(3) }, width, h.side);
  }

  /** A door or window where the pointer is, from the canvas menu (#332): as a click with this tool. Returns why not. */
  addAt(kind: 'door' | 'window', ev: PointerEvent): string | null {
    const h = wallHit(this.ed, ev, this.walls);
    if (!h) return t('There is no wall here.');
    const raw = this.ed.doc!.get(this.ed.doc!.pathOf(h.wall.src)) as any;
    if (openingAt(raw, h.t) >= 0) return t('There is already an opening here.');
    const was = this.kind;
    this.kind = kind;
    const width = Math.min(this.widthFor(kind), dist(h.wall.from, h.wall.to));
    this.ov.clearNote();
    const ok = this.add(h.wall.src, { centre: +this.slider.centreAt(h.wall, h.t, width, false, this.tol(10)).toFixed(3) }, width, h.side);
    this.kind = was;
    return ok ? null : this.ov.noteText ?? t('the change was refused');
  }

  private addCommand(src: string, at: OffsetAt, width: number, side: number): EditCommand {
    const cmd = { op: 'opening.add', wall: src, kind: this.kind, width: +width.toFixed(3), ...at } as EditCommand;
    // a door opens towards the side it was added from
    const w = this.walls.find((x) => x.src === src);
    if (this.kind === 'door' && side && w) {
      const L = dist(w.from, w.to) || 1, mid: [number, number] = [(w.from[0] + w.to[0]) / 2, (w.from[1] + w.to[1]) / 2];
      const n: [number, number] = [-(w.to[1] - w.from[1]) / L, (w.to[0] - w.from[0]) / L];
      (cmd as any).door = { opens: faceSide([mid[0] + n[0] * side, mid[1] + n[1] * side], w) };
    }
    return cmd;
  }

  private add(src: string, at: OffsetAt, width: number, side = 0): boolean {
    const cmd = this.addCommand(src, at, width, side);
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
      return { w, width, kind, move: { j: sel.j, ops: this.slider.opsIndex(sel.src, sel.j) } };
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
    } else ok = this.add(t.w.src, r.at, t.width, this.spot?.side ?? 0);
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

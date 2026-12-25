// Size handles of what is selected (#218), with the Select tool: the sides of a piece of furniture (and its top in
// 3D), the jambs of a door or window (and its top and sill in 3D). The other side stays. The release is one step of
// undo, Escape leaves everything as it was, and a tap on a handle takes a typed length. HTML, so they keep their size
// on the screen, as the wall's do (tool-wall-handles.ts). Left out where the thing is too small on the screen.
import { showLength } from '../core/display-units.ts';
import { drawnFromModel } from '../geom/furniture.ts';
import type { EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { readNumber } from './controls.ts';
import { t } from './i18n.ts';
import { point, type Box } from './size-box.ts';
import { facing, jambWidth, newExtent, resized, type Side } from './size-drag.ts';
import { sizeLabels } from './size-labels.ts';
import { wallFrame, wallLength, type P, type WallLine } from './snap.ts';
import { Tool } from './tool-base.ts';
import { FloatInput } from './tool-input.ts';
import { wallClearances } from './tool-item-snap.ts';
import type { OpeningKind, OpeningSlider } from './tool-opening-drag.ts';

type P3 = [number, number, number];
interface Item { kind: 'item'; uid: string; at: P; box: Box; round: boolean }
interface Opening { kind: 'opening'; src: string; j: number; w: WallLine; o: any; type: OpeningKind; offset: number; width: number; sill: number; head: number }
type Thing = Item | Opening;
type Part = Side | 'start' | 'end' | 'head' | 'sill';
interface Handle { part: Part; at: P3; dir: P3 }

/** How near a press counts as on a handle, screen pixels (the wall handles'). */
const REACH = 12, TOUCH_REACH = 24;
/** Two opposite handles nearer than this on the screen are not shown. */
const ROOM = 34, ROOM_3D = 48;

export class SizeHandles extends Tool {
  readonly name = 'size-handles';
  readonly hint = '';
  private box = document.createElement('div');
  private els: HTMLDivElement[] = [];
  private held: { thing: Thing; h: Handle; ox: number; oy: number; shift: number; value: number | null } | null = null;
  private input: FloatInput | null = null;
  private typing: { thing: Thing; part: Part } | null = null;

  constructor(ed: Editor, private readonly on: () => boolean, private readonly slider: OpeningSlider) {
    super(ed);
    this.box.className = 'wall-handles size-handles';
    ed.vp.el.append(this.box);
    const prev = ed.vp.onRender;
    ed.vp.onRender = () => { prev?.(); this.place(); };
    ed.on?.((what) => { if (what === 'selection' || what === 'doc') { this.input?.close(); ed.vp.requestRender(); } });
  }

  private get flat(): boolean { return this.ed.vp.mode === 'plan'; }

  /** What is selected, when it can be sized here. */
  private thing(): Thing | null {
    const ed = this.ed, s = ed.selection;
    if (!this.on() || ed.vp.roof || !ed.ready || !ed.doc || ed.selected.length !== 1 || !s || ed.states.isLocked(s.path) || ed.states.hides(s.uid ?? s.src)) return null;
    if (s.kind === 'opening' && s.wall && s.index !== undefined && !ed.vp.site) {
      const w = this.slider.walls.find((x) => x.src === s.wall), o = w && ed.doc.get([...ed.doc.pathOf(w.src), 'openings', s.index]) as any;
      if (!w || !o) return null;
      const type = (o.type ?? 'window') as OpeningKind;
      return { kind: 'opening', src: w.src, j: s.index, w, o, type, offset: +(o.offset ?? 0), width: +(o.width ?? this.slider.widthFor(type)), ...this.slider.heights(type, o) };
    }
    if (s.kind !== 'item' || !s.uid) return null;
    const hit = ed.doc.findItem(s.uid), it = hit?.item, list = hit?.path[0] === 'site' ? 'outdoor' : hit?.path[2];
    if (!it || !Array.isArray(it.at) || it.points || (list !== 'furniture' && list !== 'outdoor')) return null;
    // only what a size changes: a model, or a shape that has one in the file (not a tree's radius)
    if (!Array.isArray(it.size) && (it.r !== undefined || !drawnFromModel(it, ed.raw?.defaults?.furniture))) return null;
    const box = sizeLabels(ed).boxOf(s);
    return box && { kind: 'item', uid: s.uid, at: [+it.at[0], +it.at[1]], box, round: it.type === 'round_table' };
  }

  private handles(x: Thing): Handle[] {
    const fz = this.ed.vp.floorZ();
    if (x.kind === 'opening') {
      const mid = this.flat ? fz : fz + (x.sill + x.head) / 2, along = (s: number, z: number, part: Part, dir?: P3): Handle => {
        const f = wallFrame(x.w, s);
        return { part, at: [f.p[0], f.p[1], z], dir: dir ?? [f.u[0], f.u[1], 0] };
      };
      const c = x.offset + x.width / 2;
      return [along(x.offset, mid, 'start'), along(x.offset + x.width, mid, 'end'),
        ...(this.flat ? [] : [along(c, fz + x.head, 'head', [0, 0, 1]), ...(x.type === 'window' ? [along(c, fz + x.sill, 'sill', [0, 0, 1])] : [])])];
    }
    const b = x.box, z = this.flat ? fz : b.z0;       // at its foot in 3D: clear of the lift handle over it
    const side = (part: Side, u: number, v: number): Handle => ({ part, at: [...point(b, u, v), z], dir: [...facing(b.rot, part), 0] });
    return [side('left', -1, 0), side('right', 1, 0), side('front', 0, 1), side('back', 0, -1),
      ...(!this.flat && b.h !== null ? [{ part: 'top' as const, at: this.nearEdge(b), dir: [0, 0, 1] as P3 }] : [])];
  }

  /** The middle of the top edge nearest the viewer. */
  private nearEdge(b: Box): P3 {
    const at = ([[0, 1], [0, -1], [1, 0], [-1, 0]] as P[]).map(([u, v]): P3 => [...point(b, u, v), b.z0 + b.h!]);
    return at.sort((p, q) => this.ed.vp.toScreen(q)[1] - this.ed.vp.toScreen(p)[1])[0]!;
  }

  /** The handles with their places on the screen; a pair with no room between it is left out, and one that would lie on another. */
  private shown(x: Thing): { h: Handle; x: number; y: number }[] {
    const all = this.handles(x).map((h) => { const [sx, sy] = this.ed.vp.toScreen(h.at); return { h, x: sx, y: sy }; });
    const pair: Partial<Record<Part, Part>> = { left: 'right', right: 'left', front: 'back', back: 'front', start: 'end', end: 'start', head: 'sill', sill: 'head' };
    const far = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
    return all.filter((a) => { const b = all.find((k) => k.h.part === pair[a.h.part]); return !b || far(a, b) >= (this.flat ? ROOM : ROOM_3D); })
      .filter((a, i, l) => l.slice(0, i).every((b) => far(a, b) >= 18));
  }

  private place(): void {
    const thing = this.held ? this.after(this.held.thing, this.held.h.part, this.held.value) : this.thing();
    const list = thing ? this.shown(thing) : [];
    while (this.els.length < list.length) this.els.push(this.box.appendChild(Object.assign(document.createElement('div'), { className: 'wall-handle size-handle' })));
    this.els.forEach((el, i) => {
      const k = list[i];
      el.hidden = !k;
      if (!k) return;
      el.dataset.part = 'size';
      el.dataset.size = k.h.part;
      el.style.transform = `translate(${k.x}px, ${k.y}px)`;
    });
  }

  private under(ev: PointerEvent): { thing: Thing; h: Handle } | null {
    const thing = this.thing();
    if (!thing) return null;
    const rect = this.ed.vp.el.getBoundingClientRect(), px = ev.clientX - rect.left, py = ev.clientY - rect.top;
    const list = this.shown(thing), near = list.map((k) => ({ k, d: Math.hypot(px - k.x, py - k.y) })).sort((a, b) => a.d - b.d)[0];
    if (!near || near.d > (ev.pointerType === 'touch' || ev.pointerType === 'pen' ? TOUCH_REACH : REACH)) return null;
    // nearer the middle than the handle: the press is the thing's own (a small one can still be moved by a finger)
    const all = this.handles(thing).filter((h) => h.part !== 'top' && h.part !== 'head' && h.part !== 'sill').map((h) => h.at);
    const mid = [0, 1, 2].map((i) => all.reduce((s, p) => s + p[i]!, 0) / all.length) as P3;
    // (in 3D also the middle of its body, over its foot)
    const up = thing.kind === 'item' && !this.flat ? (thing.box.h ?? 0) / 2 : 0;
    const own = [mid, [mid[0], mid[1], mid[2] + up] as P3].some((p) => { const [mx, my] = this.ed.vp.toScreen(p); return Math.hypot(px - mx, py - my) < near.d; });
    return own ? null : { thing, h: near.k.h };
  }

  hover(ev: PointerEvent): void { this.hovering(ev); }
  hovering(ev: PointerEvent): boolean {
    const hit = this.under(ev);
    if (hit) this.ed.vp.el.style.cursor = this.cursor(hit.h);
    return !!hit;
  }
  private cursor(h: Handle): string {
    const [ax, ay] = this.ed.vp.toScreen(h.at), [bx, by] = this.ed.vp.toScreen([h.at[0] + h.dir[0] * 0.1, h.at[1] + h.dir[1] * 0.1, h.at[2] + h.dir[2] * 0.1]);
    const a = ((Math.atan2(by - ay, bx - ax) * 180) / Math.PI + 180) % 180;
    return a < 22.5 || a >= 157.5 ? 'ew-resize' : a < 67.5 ? 'nwse-resize' : a < 112.5 ? 'ns-resize' : 'nesw-resize';
  }

  down(ev: PointerEvent): boolean {
    this.input?.close();
    if (ev.shiftKey) return false;            // Shift at the press is about the selection
    const hit = this.under(ev);
    if (!hit) return false;
    this.ov.clearNote();
    this.pressAlt = false;
    const rect = this.ed.vp.el.getBoundingClientRect();
    this.held = { ...hit, ox: rect.left, oy: rect.top, shift: 0, value: null };
    this.held.shift = this.pulled(ev);
    return true;
  }
  get dragging(): boolean { return !!this.held; }

  /** How far out along its direction the handle is under the pointer, in metres. */
  private pulled(ev: { clientX: number; clientY: number }): number {
    const { h, ox, oy } = this.held!, x = ev.clientX - ox, y = ev.clientY - oy;
    const to = (s: number) => this.ed.vp.toScreen([h.at[0] + h.dir[0] * s, h.at[1] + h.dir[1] * s, h.at[2] + h.dir[2] * s]);
    let s = 0;
    for (let i = 0; i < 6; i++) {             // perspective: a few steps to the nearest point of the line
      const [ax, ay] = to(s), [bx, by] = to(s + 0.01), dx = (bx - ax) / 0.01, dy = (by - ay) / 0.01, l = dx * dx + dy * dy;
      if (l < 25) break;                       // seen end-on
      s += Math.max(-2, Math.min(2, ((x - ax) * dx + (y - ay) * dy) / l));
    }
    return s;
  }

  /** The thing with `value` for the length that `part` changes. */
  private after(x: Thing, part: Part, value: number | null): Thing {
    if (value === null) return x;
    if (x.kind === 'opening') {
      if (part === 'head' || part === 'sill') return { ...x, [part]: value };
      return { ...x, width: value, offset: part === 'start' ? x.offset + x.width - value : x.offset };
    }
    const r = resized(x.box, x.at, part as Side, value, x.round);
    return { ...x, at: r.at, box: { ...x.box, w: r.size[0]!, d: r.size[1]!, h: r.size[2] ?? null, at: [x.box.at[0] + r.at[0] - x.at[0], x.box.at[1] + r.at[1] - x.at[1]] } };
  }
  private command(x: Thing, part: Part, value: number): EditCommand {
    if (x.kind === 'opening') {
      const opening = `${x.src}.openings[${x.j}]`;
      return (part === 'head' || part === 'sill' ? { op: 'opening.set', opening, [part]: value } : { op: 'opening.set', opening, width: value, anchor: part === 'start' ? 'end' : 'start' }) as EditCommand;
    }
    const r = resized(x.box, x.at, part as Side, value, x.round);
    return { op: 'item.set', id: x.uid, size: r.size, ...(r.at[0] === x.at[0] && r.at[1] === x.at[1] ? {} : { at: r.at }) } as EditCommand;
  }
  private was(x: Thing, part: Part): number {
    if (x.kind === 'opening') return part === 'head' ? x.head : part === 'sill' ? x.sill : x.width;
    return part === 'top' ? x.box.h! : part === 'left' || part === 'right' ? x.box.w : x.box.d;
  }

  drag(ev: PointerEvent): void {
    const d = this.held;
    if (!d) return;
    this.ov.track(ev);
    const free = this.unsnapped(ev), step = free ? 0.01 : this.ed.gridStep || 0.01, by = this.pulled(ev) - d.shift, x = d.thing, part = d.h.part;
    if (x.kind === 'opening') {
      if (part === 'head' || part === 'sill') {
        const v = Math.round((this.was(x, part) + by) / step) * step;
        d.value = Math.round((part === 'head' ? Math.max(x.sill + 0.1, v) : Math.min(x.head - 0.1, Math.max(0, v))) * 1000) / 1000;
      } else {
        d.value = jambWidth(x.offset, x.width, part as 'start' | 'end', (part === 'start' ? x.offset : x.offset + x.width) + by, step, wallLength(x.w));
      }
      const now = this.after(x, part, d.value) as Opening;
      this.slider.hideSelectionDims();
      this.slider.preview(x.w, now.offset + now.width / 2, now.width, x.type, this.slider.opsIndex(x.src, x.j), 0, { ...x.o, sill: now.sill, head: now.head });
    } else {
      d.value = newExtent(x.box, part as Side, by * (x.round ? 2 : 1), { step, ...(free || part === 'top' ? {} : { gap: this.gap(x, part as Side), reach: this.tol(10) }) });
    }
    const now = this.after(x, part, d.value), h = this.handles(now).find((k) => k.part === part)!;
    this.ov.clear('mv-');                      // the ring and the distances to walls are of the old size
    this.ov.tag('size-handle', x.kind === 'item' && sizeLabels(this.ed).showing ? null : showLength(d.value), [h.at[0], h.at[1], h.at[2] + 0.1], 'dim');
    this.ed.live(d.value === this.was(x, part) ? [] : [this.command(x, part, d.value)]);
    this.ed.vp.requestRender();
  }

  /** How far the side is from the wall it faces, for a side square to it. */
  private gap(x: Item, side: Side): number | null {
    const [ox, oy] = facing(x.box.rot, side), to = Math.abs(ox) > 0.999 ? (ox > 0 ? 'e' : 'w') : Math.abs(oy) > 0.999 ? (oy > 0 ? 'n' : 's') : null;
    if (!to || x.round || this.ed.vp.site) return null;
    return wallClearances({ id: x.uid, at: x.box.at, size: [x.box.w, x.box.d], rot: x.box.rot }, this.walls).find((c) => c.side === to)?.d ?? null;
  }

  private end(): void {
    const opening = this.held?.thing.kind === 'opening';
    this.held = null;
    this.ov.tag('size-handle', null);
    if (opening) this.slider.clear();
    this.ed.emit('selection');                 // the ring and the distances again
    this.ed.vp.el.style.cursor = '';
    this.ed.vp.requestRender();
  }

  up(ev: PointerEvent, moved: boolean): void {
    const d = this.held;
    if (!d) return;
    this.end();
    if (moved) {
      if (d.value !== null && d.value !== this.was(d.thing, d.h.part)) this.put(d.thing, d.h.part, d.value);
      return;
    }
    // after the tap's own mouse events (a touch screen sends them late), which would take the focus back
    const { clientX, clientY } = ev;
    setTimeout(() => this.ask(d.thing, d.h.part, { clientX, clientY }), 0);
  }
  cancel(): void { this.input?.close(); if (this.held) this.end(); }

  /** Commit it and keep the thing selected. */
  private put(x: Thing, part: Part, value: number): boolean {
    if (!this.commit([this.command(x, part, value)])) return false;
    this.ed.select(x.kind === 'opening' ? this.ed.openingSel(x.src, x.j) : this.ed.selectionFrom({ uid: x.uid }));
    return true;
  }

  private ask(x: Thing, part: Part, at: { clientX: number; clientY: number }): void {
    const label = part === 'head' ? t('top above the floor') : part === 'sill' ? t('sill above the floor') : part === 'top' ? t('height') : part === 'front' || part === 'back' ? t('depth') : t('width');
    const read = (text: string) => (text.trim() ? readNumber(text, { unit: 'm', required: true }) : null);
    this.input ??= new FloatInput(this.ed.vp.el, label, {
      input: (text) => { const r = read(text); this.input?.error(r && !r.ok ? r.message : null); },
      enter: (text) => {
        const r = read(text), k = this.typing;
        if (!k || !r) { this.input?.close(); return false; }
        if (!r.ok) { this.input?.error(r.message); return false; }
        if (!(r.value! > 0) && k.part !== 'sill') { this.input?.error(t('It must be more than 0.')); return false; }
        if (!this.put(k.thing, k.part, r.value!)) { this.input?.error(this.ov.noteText ?? t('the change was refused')); return false; }
        this.input?.close();
        return false;
      },
      close: () => { this.typing = null; },
    }, 'size-length');
    this.typing = { thing: x, part };
    this.input.el.placeholder = `${label} · ${showLength(this.was(x, part))}`;
    this.input.el.setAttribute('aria-label', label);
    this.input.open('', at);
  }
}

// The handle on the top of the selected low wall in 3D (#908), with the Select tool: drag it up or down for the wall's
// height, tap it to type one. A wall up to the ceiling has none. The wall follows while dragged, with its new outline
// drawn at once; the release is the command Properties gives (wall.set) and one step of undo, Escape leaves everything
// as it was. HTML, as the other handles. What a drag comes to is in wall-top-drag.ts.
import { showLength } from '../core/display-units.ts';
import type { Floor, Wall } from '../core/spec.ts';
import { readNumber } from './controls.ts';
import { wallsNow } from './cutaway.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { DRAW, prismEdges } from './overlay.ts';
import { plainRefusal } from './refusals.ts';
import { wallFrame, wallLength, wallShape, type WallLine } from './snap.ts';
import { Tool } from './tool-base.ts';
import { dryRun } from './tool-dry.ts';
import { FloatInput } from './tool-input.ts';
import { draggedTop, lowWall, pulledUp, topCommand, topDrawn, topLines, topSpot, type TopSnap } from './wall-top-drag.ts';

type P3 = [number, number, number];
interface Top { floor: Floor; wall: Wall; line: WallLine; at: P3; height: number }

/** How near a press counts as on the handle, screen pixels (the size handles'). */
const REACH = 12, TOUCH_REACH = 24;
/** How near a height snaps, screen pixels. */
const SNAP = 10;

export class WallTopHandle extends Tool {
  readonly name = 'wall-top';
  readonly hint = '';
  private box = document.createElement('div');
  private el = document.createElement('div');
  private held: { top: Top; ox: number; oy: number; shift: number; height: number } | null = null;
  private input: FloatInput | null = null;
  private typing: Top | null = null;

  constructor(ed: Editor, private readonly on: () => boolean) {
    super(ed);
    this.box.className = 'wall-handles';
    this.el.className = 'wall-handle wall-top-handle';
    this.el.dataset.part = 'size';
    this.el.hidden = true;
    this.box.append(this.el);
    ed.vp.el.append(this.box);
    const prev = ed.vp.onRender;
    ed.vp.onRender = () => { prev?.(); this.place(); };
    ed.on?.((what) => { if (what === 'selection' || what === 'doc') { this.input?.close(); ed.vp.requestRender(); } });
  }

  /** Is this low wall drawn up to its top in the view as it is? */
  private drawn({ floor, wall }: { floor: Floor; wall: Wall }): boolean {
    // the view numbers the walls it was given: those that are not hidden
    const vp = this.ed.vp, index = lowWall(this.ed.shownHouse, vp.floor, wall.src)?.index ?? -1;
    return topDrawn(wall.height!, floor.cut, { whole: wallsNow(vp).whole, lowered: vp.cutaway.progress(floor.id, index) > 0 });
  }

  /** The selected low wall, when its top can be dragged here: in 3D on its own floor, and drawn where it is. */
  private top(): Top | null {
    const ed = this.ed, vp = ed.vp, s = ed.selection;
    if (!this.on() || vp.mode === 'plan' || vp.site || vp.roof || !ed.ready || !ed.doc || ed.alternative || ed.selected.length !== 1 || s?.kind !== 'wall' || s.path[1] !== vp.floor) return null;
    if (vp.hiddenLayers.has('walls') || ed.states.isLocked(s.path) || ed.states.hides(s.src)) return null;
    const low = lowWall(ed.house, vp.floor, s.src), line = low && this.allWalls.find((w) => w.src === s.src);
    if (!low || !line || !this.drawn(low)) return null;
    // the openings are measured along the wall's axis: x or y for a straight one, else from its `from`
    const { wall, floor } = low, own = wall.angle !== undefined || !!wall.arc, len = wallLength(line), c = wall.horiz ? 0 : 1;
    const a = own ? 0 : Math.min(line.from[c], line.to[c]), u = topSpot(wall, a, a + len);
    if (u === null) return null;
    const p = wallFrame(line, own ? u : Math.abs(u - line.from[c])).p;
    return { floor, wall, line, at: [p[0], p[1], vp.floorZ() + wall.height!], height: wall.height! };
  }

  private spot(top: Top, height = top.height): P3 { return [top.at[0], top.at[1], this.ed.vp.floorZ() + height]; }
  private readonly screen = (p: P3): [number, number] => this.ed.vp.toScreen(p);

  private place(): void {
    const top = this.held?.top ?? this.top(), at = top && this.spot(top, this.held?.height);
    this.el.hidden = !at || (!this.held && pulledUp(this.screen, at, 0, 0) === null);      // from right above there is no up
    if (this.el.hidden || !at) return;
    const [x, y] = this.screen(at);
    this.el.style.transform = `translate(${x}px, ${y}px)`;
  }

  private under(ev: PointerEvent): Top | null {
    const top = this.top();
    if (!top || pulledUp(this.screen, top.at, 0, 0) === null) return null;
    const rect = this.ed.vp.el.getBoundingClientRect(), [x, y] = this.screen(top.at);
    const d = Math.hypot(ev.clientX - rect.left - x, ev.clientY - rect.top - y);
    return d <= (ev.pointerType === 'touch' || ev.pointerType === 'pen' ? TOUCH_REACH : REACH) ? top : null;
  }

  hover(ev: PointerEvent): void { this.hovering(ev); }
  hovering(ev: PointerEvent): boolean {
    const hit = this.under(ev);
    if (hit) this.ed.vp.el.style.cursor = 'ns-resize';
    return !!hit;
  }

  down(ev: PointerEvent): boolean {
    this.input?.close();
    if (ev.shiftKey) return false;            // Shift at the press is about the selection
    const top = this.under(ev);
    if (!top) return false;
    this.ov.clearNote();
    this.pressAlt = false;
    const rect = this.ed.vp.el.getBoundingClientRect();
    this.held = { top, ox: rect.left, oy: rect.top, shift: 0, height: top.height };
    this.held.shift = this.pulled(ev) ?? 0;
    return true;
  }
  get dragging(): boolean { return !!this.held; }

  private pulled(ev: { clientX: number; clientY: number }): number | null {
    const { top, ox, oy } = this.held!;
    return pulledUp(this.screen, top.at, ev.clientX - ox, ev.clientY - oy);
  }

  /** SNAP pixels at the handle, in metres up. */
  private reach(at: P3): number {
    const [ax, ay] = this.screen(at), [bx, by] = this.screen([at[0], at[1], at[2] + 0.1]), px = Math.hypot(bx - ax, by - ay);
    return px > 0.5 ? Math.min(0.15, (SNAP * 0.1) / px) : 0.05;
  }

  drag(ev: PointerEvent): void {
    const d = this.held, by = d && this.pulled(ev);
    if (!d || by === null) return;
    this.ov.track(ev);
    const { top } = d, free = this.unsnapped(ev), ceiling = top.floor.height, src = top.wall.src;
    // hidden walls are left out, as in every snap
    const floor = this.ed.shownHouse?.floors.find((f) => f.id === top.floor.id) ?? top.floor;
    const to = by === d.shift ? { height: top.height, on: null }
      : draggedTop(top.height + by - d.shift, free ? [] : topLines(floor, src), ceiling, { step: free ? 0 : this.ed.gridStep, reach: free ? 0 : this.reach(this.spot(top, d.height)) });
    const got = to.height === top.height ? null : dryRun(this.ed.doc!, [topCommand(src, to.height, ceiling)]);
    let on = to.on;
    if (got && !got.ok) { this.ov.note(plainRefusal(got.message, true), 'error', 6000); on = null; }      // the last height that was allowed stays
    else { this.ov.clearNote(); d.height = to.height; }
    const z = this.ed.vp.floorZ();
    this.ov.set('wall-top', prismEdges(wallShape(top.line), z, z + d.height, DRAW));
    const at = this.spot(top, d.height), says = on && this.words(on);
    this.ov.tag('size-handle', showLength(d.height) + (says ? ` · ${says}` : ''), [at[0], at[1], at[2] + 0.1], 'dim');
    this.ed.live(d.height === top.height ? [] : [topCommand(src, d.height, ceiling)]);
    this.ed.vp.requestRender();
  }
  private words(on: TopSnap): string { return on === 'ceiling' ? t('Full height') : on === 'wall' ? t('as another low wall') : t('as a door'); }

  private end(): void {
    this.held = null;
    this.ov.tag('size-handle', null);
    this.ov.set('wall-top', null);
    this.ed.emit('selection');
    this.ed.vp.el.style.cursor = '';
    this.ed.vp.requestRender();
  }

  up(ev: PointerEvent, moved: boolean): void {
    const d = this.held;
    if (!d) return;
    this.end();
    if (moved) {
      this.ov.clearNote();
      if (d.height !== d.top.height) this.put(d.top, d.height);
      return;
    }
    // after the tap's own mouse events (a touch screen sends them late), which would take the focus back
    const { clientX, clientY } = ev;
    setTimeout(() => this.ask(d.top, { clientX, clientY }), 0);
  }
  cancel(): void { this.input?.close(); if (this.held) { this.ov.clearNote(); this.end(); } }

  /** Commit it and keep the wall selected. */
  private put(top: Top, height: number): boolean {
    const { src } = top.wall;
    if (!this.commit([topCommand(src, height, top.floor.height)])) {
      this.ov.note(plainRefusal(this.refusal, true) || t('the change was refused'), 'error', 6000);
      return false;
    }
    this.ed.select(this.ed.selectionFrom({ src }));
    // the handle is gone: say where the height is
    const low = lowWall(this.ed.house, this.ed.vp.floor, src);
    if (!low) this.ov.note(t('The wall now goes up to the ceiling. Height in Properties makes it lower again.'), 'info', 6000);
    else if (!this.drawn(low)) this.ov.note(t('The walls are lowered in this view, so it is drawn lower than it is.'), 'info', 6000);
    return true;
  }

  private ask(top: Top, at: { clientX: number; clientY: number }): void {
    const label = t('height'), read = (text: string) => (text.trim() ? readNumber(text, { unit: 'm', required: true }) : null);
    this.input ??= new FloatInput(this.ed.vp.el, label, {
      input: (text) => { const r = read(text); this.input?.error(r && !r.ok ? r.message : null); },
      enter: (text) => {
        const r = read(text), k = this.typing;
        if (!k || !r) { this.input?.close(); return false; }
        if (!r.ok) { this.input?.error(r.message); return false; }
        if (!this.put(k, r.value!)) { this.input?.error(this.ov.noteText ?? t('the change was refused')); return false; }
        this.input?.close();
        return false;
      },
      close: () => { this.typing = null; },
    }, 'wall-top-height');
    this.typing = top;
    this.input.el.placeholder = `${label} · ${showLength(top.height)}`;
    this.input.el.setAttribute('aria-label', label);
    this.input.open('', at);
  }
}

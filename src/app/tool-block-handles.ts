// The handles of a selected solid block (#223), with the Select tool: one on each side face (plan and 3D) and
// one on the top (3D). A drag moves that face along its normal; the other faces stay, and a turned block is
// pushed along its own sides. The model follows while dragged, the release is one block.push, and Escape
// leaves everything as it was. HTML, so they keep their size on the screen, as the other handles do.
import { showLength } from '../core/display-units.ts';
import { blockOutline } from '../core/ops/block.ts';
import { CHIMNEY_DEFAULTS, chimneyRect } from '../core/chimneys.ts';
import { rectOutline, sideFace } from '../geom/block-solid.ts';
import type { EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { plainRefusal } from './refusals.ts';
import type { P } from './snap.ts';
import { Tool } from './tool-base.ts';
import { dryRun } from './tool-dry.ts';

type P3 = [number, number, number];
type Side = number | 'top';
interface Block { src: string; outline: P[]; height: number }
interface Handle { side: Side; at: P3; dir: P3 }

const REACH = 12, TOUCH_REACH = 24;
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1];
const isBlock = (src: string | undefined) => !!src && /\.(blocks|chimneys)\[\d+\]$/.test(src);
/** A chimney through the floors (#859) has the same handles on every floor it passes, but none on top. */
const isChimney = (src: string) => src.includes('.chimneys[');
const outlineOf = (e: any): P[] => (e.at ? rectOutline(chimneyRect({ at: e.at, size: e.size ?? CHIMNEY_DEFAULTS.size })) : blockOutline(e)) as P[];

/** How far the block reaches behind side i, across it: a rect's width or depth. */
export function extentAcross(outline: readonly P[], i: number): number {
  const f = sideFace(outline, i);
  return Math.max(...outline.map((p) => dot([f.a[0] - p[0], f.a[1] - p[1]], f.n)));
}

export class BlockHandles extends Tool {
  readonly name = 'block-handles';
  readonly hint = '';
  private box = document.createElement('div');
  private els: HTMLDivElement[] = [];
  private held: { block: Block; h: Handle; ox: number; oy: number; shift: number; by: number } | null = null;

  constructor(ed: Editor, private readonly on: () => boolean) {
    super(ed);
    this.box.className = 'wall-handles';
    ed.vp.el.append(this.box);
    const prev = ed.vp.onRender;
    ed.vp.onRender = () => { prev?.(); this.place(); };
    ed.on?.((what) => { if (what === 'selection' || what === 'doc') ed.vp.requestRender(); });
  }

  private get flat(): boolean { return this.ed.vp.mode === 'plan'; }

  /** The selected block with handles here, or null. */
  private block(): Block | null {
    const ed = this.ed, vp = ed.vp, s = ed.selection;
    if (!this.on() || vp.site || vp.roof || !ed.ready || !ed.doc || ed.selected.length !== 1 || !s || !isBlock(s.src) || (s.path[1] !== vp.floor && !isChimney(s.src!))) return null;
    if (vp.hiddenLayers.has('walls') || ed.states.isLocked(s.path) || ed.states.hides(s.src)) return null;
    const b = ed.doc.get(s.path) as { rect?: number[]; points?: number[][]; height?: number } | undefined;
    const floor = ed.house?.floors[vp.floor];
    const part = isChimney(s.src!) ? floor?.blocks?.find((x) => x.src === s.src) : null;
    if (part) return { src: s.src!, outline: outlineOf(b), height: part.height! };
    if (!b || !floor || (!b.rect && !b.points)) return null;
    return { src: s.src!, outline: blockOutline(b), height: Number(b.height ?? floor.height) };
  }

  private handles(b: Block): Handle[] {
    const fz = this.ed.vp.floorZ();
    // in 3D at half the height that shows below the floor view's cut
    const z = this.flat ? fz : fz + Math.min(b.height, this.ed.house?.floors[this.ed.vp.floor]?.cut ?? b.height) / 2;
    const out: Handle[] = b.outline.map((_, i) => {
      const f = sideFace(b.outline, i);
      return { side: i, at: [f.a[0] + f.u[0] * f.len / 2, f.a[1] + f.u[1] * f.len / 2, z], dir: [f.n[0], f.n[1], 0] };
    });
    if (!this.flat && !isChimney(b.src)) {
      // the top: the middle of the top edge nearest the viewer (the furniture's way)
      const near = [...out].sort((p, q) => this.ed.vp.toScreen([q.at[0], q.at[1], fz + b.height])[1] - this.ed.vp.toScreen([p.at[0], p.at[1], fz + b.height])[1])[0]!;
      out.push({ side: 'top', at: [near.at[0], near.at[1], fz + b.height], dir: [0, 0, 1] });
    }
    return out;
  }

  /** The block with its face moved out by `by`. */
  private moved(b: Block, side: Side, by: number): Block {
    if (side === 'top') return { ...b, height: b.height + by };
    const got = dryRun(this.ed.doc!, [this.command(b.src, side, by)]);
    const next = got.ok ? got.doc.get(got.doc.pathOf(b.src)) as { rect?: number[]; points?: number[][] } : null;
    return next ? { ...b, outline: outlineOf(next) } : b;
  }

  private place(): void {
    const block = this.held ? this.moved(this.held.block, this.held.h.side, this.held.by) : this.block();
    const list = block ? this.handles(block) : [];
    while (this.els.length < list.length) this.els.push(this.box.appendChild(Object.assign(document.createElement('div'), { className: 'wall-handle block-handle' })));
    this.els.forEach((el, i) => {
      const h = list[i];
      el.hidden = !h;
      if (!h) return;
      el.dataset.part = 'size';
      el.dataset.side = String(h.side);
      const [x, y] = this.ed.vp.toScreen(h.at);
      el.style.transform = `translate(${x}px, ${y}px)`;
    });
  }

  private under(ev: PointerEvent): { block: Block; h: Handle } | null {
    const block = this.block();
    if (!block) return null;
    const rect = this.ed.vp.el.getBoundingClientRect();
    const far = (p: P3) => { const [x, y] = this.ed.vp.toScreen(p); return Math.hypot(ev.clientX - rect.left - x, ev.clientY - rect.top - y); };
    const near = this.handles(block).map((h) => ({ h, d: far(h.at) })).sort((a, b) => a.d - b.d)[0];
    return near && near.d <= (ev.pointerType === 'touch' ? TOUCH_REACH : REACH) ? { block, h: near.h } : null;
  }

  hover(ev: PointerEvent): void { this.hovering(ev); }
  hovering(ev: PointerEvent): boolean {
    const hit = this.under(ev);
    if (hit) this.ed.vp.el.style.cursor = 'grab';
    return !!hit;
  }

  down(ev: PointerEvent): boolean {
    if (ev.shiftKey) return false;
    const hit = this.under(ev);
    if (!hit) return false;
    this.ov.clearNote();
    this.pressAlt = false;
    const rect = this.ed.vp.el.getBoundingClientRect();
    this.held = { ...hit, ox: rect.left, oy: rect.top, shift: 0, by: 0 };
    this.held.shift = this.pulled(ev);
    this.ed.vp.el.style.cursor = 'grabbing';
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

  /** The nearest face of a wall that runs beside side i, as a distance out from it, within reach. */
  private wallAt(b: Block, i: number, by: number, reach: number): number | null {
    const f = sideFace(b.outline, i);
    let best: number | null = null;
    for (const w of this.walls) {
      const dx = w.to[0] - w.from[0], dy = w.to[1] - w.from[1], l = Math.hypot(dx, dy);
      if (!l || w.arc || Math.abs((dx * f.u[1] - dy * f.u[0]) / l) > 0.01) continue;
      const s0 = dot([w.from[0] - f.a[0], w.from[1] - f.a[1]], f.u), s1 = dot([w.to[0] - f.a[0], w.to[1] - f.a[1]], f.u);
      if (Math.max(s0, s1) < 0 || Math.min(s0, s1) > f.len) continue;
      const d = dot([w.from[0] - f.a[0], w.from[1] - f.a[1]], f.n);
      for (const face of [d - w.thickness / 2, d + w.thickness / 2]) {
        if (Math.abs(face - by) <= reach && (best === null || Math.abs(face - by) < Math.abs(best - by))) best = face;
      }
    }
    return best;
  }

  private command(src: string, side: Side, by: number): EditCommand {
    if (isChimney(src)) return { op: 'chimney.push', chimney: src, side: ['s', 'e', 'n', 'w'][side as number]!, by: r3(by) } as unknown as EditCommand;
    return { op: 'block.push', block: src, side, by: r3(by) } as unknown as EditCommand;
  }

  /** The length the drag changes: the height, or how far the block reaches across the dragged side. */
  private length(b: Block, side: Side): number { return side === 'top' ? b.height : extentAcross(b.outline, side); }

  drag(ev: PointerEvent): void {
    const d = this.held;
    if (!d) return;
    this.ov.track(ev);
    const free = this.unsnapped(ev), step = free ? 0.01 : this.ed.gridStep || 0.01, raw = this.pulled(ev) - d.shift;
    const { block, h } = d, was = this.length(block, h.side);
    // the length across on the step, or the face against a wall beside it
    let by = r3(Math.round((was + raw) / step) * step - was);
    if (!free && h.side !== 'top') by = this.wallAt(block, h.side, raw, this.tol(10)) ?? by;
    const got = by ? dryRun(this.ed.doc!, [this.command(block.src, h.side, by)]) : null;
    if (got && !got.ok) this.ov.note(plainRefusal(got.message), 'error', 6000);      // the last size that was allowed stays
    else { this.ov.clearNote(); d.by = by; }
    const now = this.moved(block, h.side, d.by), at = this.handles(now).find((k) => k.side === h.side)!.at;
    this.ov.tag('size-handle', showLength(this.length(now, h.side)), [at[0], at[1], at[2] + 0.1], 'dim');
    this.ed.live(d.by ? [this.command(block.src, h.side, d.by)] : []);
    this.ed.vp.requestRender();
  }

  private end(): void {
    this.held = null;
    this.ov.tag('size-handle', null);
    this.ed.emit('selection');
    this.ed.vp.el.style.cursor = '';
    this.ed.vp.requestRender();
  }

  up(_ev: PointerEvent, moved: boolean): void {
    const d = this.held;
    if (!d) return;
    this.end();
    if (!moved) return;
    this.ov.clearNote();
    if (!d.by) return;
    if (this.commit([this.command(d.block.src, d.h.side, d.by)])) this.ed.select(this.ed.selectionFrom({ src: d.block.src }));
    else this.ov.note(plainRefusal(this.refusal) || t('the change was refused'), 'error', 6000);
  }
  cancel(): void { if (this.held) { this.ov.clearNote(); this.end(); } }
}

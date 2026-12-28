// The handles of a selected floor opening (#494): the Select tool's and the Stairs tool's "Floor opening" mode.
// A rectangle has corner and edge handles; an outline by points too: an edge slides across its direction and its
// neighbours stretch, a corner takes both its edges along, so every edge stays along x or y. The opening moves
// live while dragged and the release is one void.set. The handles are HTML and keep their size on the screen,
// as the wall's do (tool-wall-handles.ts). Locked and hidden openings have none.
import { pairText } from '../core/display-units.ts';
import { outlineProblem, tidyOutline } from '../core/ops/void.ts';
import type { EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { plainRefusal } from './refusals.ts';
import type { P } from './snap.ts';
import { Tool } from './tool-base.ts';
import { dragHandle, shapeHandles, type Handle, type RoomShape } from './tool-logic.ts';

type Box = [number, number, number, number];
export type VoidShape = { rect: Box } | { points: P[] };

/** A floor opening's outline as the house file has it, tidied: what its handles are on. */
export function voidShape(v: { rect?: readonly number[]; points?: readonly (readonly number[])[] }): VoidShape | null {
  if (v.points) return { points: tidyOutline(v.points) };
  return v.rect ? { rect: [...v.rect] as Box } : null;
}

const room = (s: VoidShape): RoomShape => ('rect' in s ? { rects: [s.rect] } : s);

/** Corner and edge handles. */
export function voidHandles(s: VoidShape): Handle[] {
  return shapeHandles(room(s)).filter((h) => h.kind !== 'mid');
}

/** The outline with handle `h` taken to `to`. */
export function dragVoid(s: VoidShape, h: Handle, to: P): VoidShape {
  if ('rect' in s) return { rect: (dragHandle(room(s), h, h.at, to) as { rects: Box[] }).rects[0]! };
  // an edge: the rooms' own drag, across its direction
  if (h.kind === 'edge') return { points: (dragHandle(s, h, h.at, to) as { points: P[] }).points };
  // a corner: both its edges go with it, each neighbour along the side they share
  const pts = s.points.map((p) => [...p] as P), n = pts.length, at = s.points[h.i]!;
  const d: P = [to[0] - at[0], to[1] - at[1]], r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
  for (const j of [(h.i + n - 1) % n, h.i + 1 === n ? 0 : h.i + 1]) {
    const k = Math.abs(s.points[j]![0] - at[0]) < 1e-6 ? 0 : 1;      // the coordinate the shared side keeps
    pts[j]![k] = r3(pts[j]![k] + d[k]);
  }
  pts[h.i] = [r3(to[0]), r3(to[1])];
  return { points: pts };
}

const ring = (s: VoidShape): P[] => ('points' in s ? s.points
  : [[s.rect[0], s.rect[1]], [s.rect[2], s.rect[1]], [s.rect[2], s.rect[3]], [s.rect[0], s.rect[3]]]);
/** Width and depth of the box round it. */
export function voidSize(s: VoidShape): [number, number] {
  const xs = ring(s).map((p) => p[0]), ys = ring(s).map((p) => p[1]);
  return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
}
/** Why this outline cannot be an opening, or null. */
export const voidProblem = (s: VoidShape): string | null => outlineProblem(ring(s));
/** The shape as void.set takes it (collapsed steps of an outline are dropped). */
export const voidFields = (s: VoidShape): VoidShape => ('rect' in s ? s : { points: tidyOutline(s.points) });

/** How near a press counts as on a handle, screen pixels: a mouse, and a finger (the wall handles'). */
const REACH = 12, TOUCH_REACH = 24;

export class VoidHandles extends Tool {
  readonly name = 'void-handles';
  readonly hint = '';
  private box = document.createElement('div');
  private els: HTMLDivElement[] = [];
  private held: { src: string; shape: VoidShape; h: Handle; to: VoidShape | null } | null = null;

  constructor(ed: Editor, private readonly on: () => boolean) {
    super(ed);
    this.box.className = 'wall-handles';
    ed.vp.el.append(this.box);
    const prev = ed.vp.onRender;
    ed.vp.onRender = () => { prev?.(); this.place(); };
    ed.on?.((what) => { if (what === 'selection' || what === 'doc') ed.vp.requestRender(); });
  }

  /** The selected opening with handles here, or null. */
  private opening(): { src: string; shape: VoidShape } | null {
    const ed = this.ed, vp = ed.vp, s = ed.selection;
    if (!this.on() || vp.site || vp.roof || !ed.ready || ed.selected.length !== 1 || s?.kind !== 'void' || s.path[1] !== vp.floor) return null;
    if (vp.hiddenLayers.has('stairs') || ed.states.isLocked(s.path) || ed.states.hides(s.src)) return null;
    const v = ed.house?.floors[vp.floor]?.voids?.find((x) => x.src === s.src);
    const shape = v && voidShape(v);
    return shape ? { src: s.src!, shape } : null;
  }

  private screen(p: P): [number, number] { return this.ed.vp.toScreen([p[0], p[1], this.fz]); }

  private place(): void {
    const shown = this.held ? { shape: this.held.to ?? this.held.shape } : this.opening();
    const handles = shown ? voidHandles(shown.shape) : [];
    while (this.els.length < handles.length) this.els.push(this.box.appendChild(Object.assign(document.createElement('div'), { className: 'wall-handle void-handle' })));
    this.els.forEach((el, i) => {
      const h = handles[i];
      el.hidden = !h;
      if (!h) return;
      el.dataset.part = h.kind === 'edge' ? 'mid' : 'corner';        // the wall handles' looks: square for a side
      const [x, y] = this.screen(h.at);
      el.style.transform = `translate(${x}px, ${y}px)`;
    });
  }

  /** The handle under the pointer: the nearest within reach. Nearer the opening's middle than any handle, the
   *  press is the opening's own (a small one can still be moved by a finger). */
  private under(ev: PointerEvent): { src: string; shape: VoidShape; h: Handle } | null {
    const o = this.opening();
    if (!o) return null;
    const rect = this.ed.vp.el.getBoundingClientRect();
    const far = (p: P) => { const [x, y] = this.screen(p); return Math.hypot(ev.clientX - rect.left - x, ev.clientY - rect.top - y); };
    const near = voidHandles(o.shape).map((h) => ({ h, d: far(h.at) })).sort((a, b) => a.d - b.d)[0];
    if (!near || near.d > (ev.pointerType === 'touch' ? TOUCH_REACH : REACH)) return null;
    const pts = ring(o.shape), xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    if (far([(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]) < near.d) return null;
    return { ...o, h: near.h };
  }

  hover(ev: PointerEvent): void { this.hovering(ev); }
  /** The pointer is on a handle: its cursor. */
  hovering(ev: PointerEvent): boolean {
    const hit = this.under(ev);
    if (hit) this.ed.vp.el.style.cursor = 'grab';
    return !!hit;
  }

  down(ev: PointerEvent): boolean {
    if (ev.shiftKey) return false;            // Shift at the press is about the selection
    const hit = this.under(ev);
    if (!hit) return false;
    this.ov.clearNote();
    this.pressAlt = false;
    this.held = { ...hit, to: null };
    this.ed.vp.el.style.cursor = 'grabbing';
    return true;
  }
  get dragging(): boolean { return !!this.held; }

  private command(src: string, shape: VoidShape): EditCommand {
    return { op: 'void.set', void: src, ...voidFields(shape) } as unknown as EditCommand;
  }

  drag(ev: PointerEvent): void {
    const d = this.held;
    if (!d) return;
    this.ov.track(ev);
    // Shift keeps a corner on an axis; a side only ever moves across itself
    const s = this.level(this.snap(ev), ev, d.h.kind === 'vertex' ? d.h.at : undefined);
    if (!s) return;
    this.showSnap(s);
    d.to = dragVoid(d.shape, d.h, s.p);
    const problem = voidProblem(d.to);
    this.ov.note(problem ? plainRefusal(problem) : null, 'error');
    this.ov.tag('void-size', pairText(...voidSize(d.to)), this.at3(s.p, 0.1), problem ? 'error' : 'dim');
    if (!problem) this.ed.live([this.command(d.src, d.to)]);      // a refused size: the last allowed one stays
    this.ed.vp.requestRender();
  }

  private end(): void {
    this.held = null;
    this.showSnap(null);
    this.ov.tag('void-size', null);
    this.ov.clearNote();
    this.ed.vp.el.style.cursor = '';
    this.ed.vp.requestRender();
  }

  up(_ev: PointerEvent, moved: boolean): void {
    const d = this.held;
    if (!d) return;
    this.end();
    if (!moved || !d.to || JSON.stringify(voidFields(d.to)) === JSON.stringify(d.shape)) return;
    const problem = voidProblem(d.to);
    if (problem) return this.refused(plainRefusal(problem));
    this.commit([this.command(d.src, d.to)]);
  }

  cancel(): void { if (this.held) this.end(); }
}

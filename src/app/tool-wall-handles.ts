// The Select tool's handles on a selected wall in plan (#354): one at each end and one in the middle,
// and one beside the middle that curves it (#543).
// Dragging one is the Walls tool's own drag (same snapping, preview, commands and refusals, one undo
// step); tapping an end takes an exact length, measured from the other end. The handles are HTML, so they
// keep their size on the screen at any zoom. Locked and hidden walls have none.
import type { Editor } from './editor.ts';
import type { EditCommand } from './commands.ts';
import { floorWalls } from './edits.ts';
import { arcOf } from '../geom/arc.ts';
import { readNumber } from './controls.ts';
import { wallFrame, wallLength, type P, type WallLine } from './snap.ts';
import { FloatInput } from './tool-input.ts';
import { parseDraft } from './tool-logic.ts';
import { toolOverlay } from './tool-overlay.ts';
import { WallTool } from './tool-walls.ts';
import { t } from './i18n.ts';

const PARTS = ['from', 'to', 'mid', 'bend'] as const;
export type WallPart = (typeof PARTS)[number];
/** How near a press counts as on a handle, screen pixels: a mouse, and a finger. */
const REACH = 12, TOUCH_REACH = 24;
/** The curve handle stands this far to the right of the wall's middle, screen pixels: past its length there. */
const BESIDE = 52;

export class WallHandles {
  private drag0: WallTool;
  private box: HTMLDivElement;
  private els: Record<WallPart, HTMLDivElement>;
  private input: FloatInput | null = null;
  private typing: { src: string; end: 'from' | 'to' | 'bend' } | null = null;
  private held: { part: WallPart } | null = null;
  private on = false;

  constructor(private ed: Editor, private commit: (cmds: EditCommand[]) => unknown) {
    this.drag0 = new WallTool(ed);
    this.box = document.createElement('div');
    this.box.className = 'wall-handles';
    this.els = Object.fromEntries(PARTS.map((part) => {
      const el = document.createElement('div');
      el.className = 'wall-handle';
      el.dataset.part = part;
      el.hidden = true;
      this.box.append(el);
      return [part, el];
    })) as Record<WallPart, HTMLDivElement>;
    ed.vp.el.append(this.box);
    const prev = ed.vp.onRender;
    ed.vp.onRender = () => { prev?.(); this.place(); };
    ed.on?.((what) => {
      if (what === 'selection' || what === 'doc') this.input?.close();
      ed.vp.requestRender();
    });
  }

  /** Shown while the Select tool is the active one. */
  show(on: boolean): void {
    this.on = on;
    if (!on) { this.cancel(); this.input?.close(); }
    this.place();
    this.ed.vp.requestRender();
  }

  /** The selected wall that may be dragged here, or null. */
  private wall(): WallLine | null {
    const ed = this.ed, vp = ed.vp, s = ed.selection;
    if (!this.on || vp.mode !== 'plan' || vp.site || !ed.ready || ed.selected.length !== 1 || s?.kind !== 'wall') return null;
    if (vp.hiddenLayers.has('walls') || ed.states.isLocked(s.path) || ed.states.hides(s.src)) return null;
    return floorWalls(ed.raw, vp.floor).find((w) => w.src === s.src) ?? null;
  }

  private points(w: WallLine): Record<WallPart, P> {
    const [a, b] = this.drag0.preview ?? [w.from, w.to], bulge = this.drag0.preview ? this.drag0.previewBulge : w.arc?.bulge ?? 0;
    const line = { from: a, to: b, ...(Math.abs(bulge) > 1e-6 ? { arc: arcOf(a, b, bulge) } : {}) }, half = wallLength(line) / 2;
    const beside = (w.thickness / 2 + BESIDE * this.ed.vp.metresPerPixel());
    return { from: a, to: b, mid: wallFrame(line, half).p, bend: wallFrame(line, half, -beside).p };
  }

  private place(): void {
    const w = this.wall();
    const pts = w && this.points(w);
    for (const part of PARTS) {
      const el = this.els[part];
      el.hidden = !pts;
      if (!pts) continue;
      const [x, y] = this.ed.vp.toScreen([pts[part][0], pts[part][1], this.ed.vp.floorZ()]);
      el.style.transform = `translate(${x}px, ${y}px)`;
    }
  }

  /** The handle under the pointer: the nearest within reach. */
  private under(ev: PointerEvent): { wall: WallLine; part: WallPart } | null {
    const w = this.wall();
    if (!w) return null;
    const pts = this.points(w), rect = this.ed.vp.el.getBoundingClientRect();
    const near = PARTS.map((part) => {
      const [x, y] = this.ed.vp.toScreen([pts[part][0], pts[part][1], this.ed.vp.floorZ()]);
      return { part, d: Math.hypot(ev.clientX - rect.left - x, ev.clientY - rect.top - y) };
    }).sort((a, b) => a.d - b.d)[0]!;
    return near.d <= (ev.pointerType === 'touch' || ev.pointerType === 'pen' ? TOUCH_REACH : REACH) ? { wall: w, part: near.part } : null;
  }

  hover(ev: PointerEvent): boolean {
    const hit = this.under(ev);
    if (hit) this.ed.vp.el.style.cursor = hit.part === 'mid' || hit.part === 'bend' ? 'move' : 'grab';
    return !!hit;
  }

  /** Take the drag that starts on a handle. Shift is the selection square's, but for an end, which it keeps straight (#849). */
  down(ev: PointerEvent): boolean {
    this.input?.close();
    const hit = this.under(ev);
    if (ev.shiftKey && hit?.part !== 'from' && hit?.part !== 'to') return false;
    if (!hit || !this.drag0.beginHandle(hit.wall, hit.part, ev)) return false;
    this.held = { part: hit.part };
    return true;
  }
  /** Take the drag that starts anywhere on the selected wall (#360): the middle handle's drag. */
  body(ev: PointerEvent): boolean {
    const w = this.wall();
    if (!w || !this.drag0.beginHandle(w, 'mid', ev)) return false;
    this.held = { part: 'mid' };
    return true;
  }
  get dragging(): boolean { return !!this.held; }
  drag(ev: PointerEvent): void { this.drag0.drag(ev); this.ed.vp.requestRender(); }
  up(ev: PointerEvent, moved: boolean): void {
    const part = this.held?.part;
    this.held = null;
    if (moved) this.drag0.up(ev, true);
    else {
      this.drag0.cancel();
      // after the tap's own mouse events (a touch screen sends them late), which would take the focus back
      if (part && part !== 'mid') { const { clientX, clientY } = ev; setTimeout(() => this.askLength(part, { clientX, clientY }), 0); }
    }
    this.ed.vp.requestRender();
  }
  cancel(): void {
    if (!this.held) return;
    this.held = null;
    this.drag0.cancel();
    this.ed.vp.requestRender();
  }

  private askLength(end: 'from' | 'to' | 'bend', at: { clientX: number; clientY: number }): void {
    const w = this.wall();
    if (!w) return;
    this.input ??= new FloatInput(this.ed.vp.el, t('length · 3.5 < 90 · x 2 y 1'), {
      input: (text) => { const d = this.typed(text); this.input?.error(d && !d.ok ? d.message : null); },
      enter: (text) => this.enter(text),
      close: () => { this.typing = null; },
    }, 'wall-length');
    this.typing = { src: w.src, end };
    this.input.el.placeholder = end === 'bend' ? t('how far the wall curves out · 0.5') : t('length · 3.5 < 90 · x 2 y 1');
    this.input.open('', at);
  }

  private typed(text: string) {
    const t = this.typing, w = this.wall();
    if (!t || !w || w.src !== t.src || !text.trim()) return null;
    if (t.end === 'bend') {
      const r = readNumber(text, { unit: 'm', required: true });
      return r.ok ? { ok: true as const, bulge: r.value! } : { ok: false as const, message: r.message };
    }
    return parseDraft(text, t.end === 'from' ? w.to : w.from, w[t.end]);
  }

  private enter(text: string): boolean {
    if (!text.trim()) { this.input?.close(); return false; }
    const d = this.typed(text), t = this.typing;
    if (!d || !t) return false;
    if (!d.ok) { this.input?.error(d.message); return false; }
    if (!this.commit([t.end === 'bend' ? { op: 'wall.set', wall: t.src, bulge: 'bulge' in d ? d.bulge || null : null } : { op: 'wall.move-end', wall: t.src, end: t.end, at: 'p' in d ? d.p : [0, 0] }])) {
      this.input?.error(toolOverlay(this.ed.vp).noteText ?? 'refused');
      return false;
    }
    this.input?.close();
    const sel = this.ed.selectionFrom({ src: t.src });
    if (sel) this.ed.select(sel);
    return false;
  }
}

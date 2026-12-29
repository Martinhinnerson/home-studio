// "Pick on the plan" for the map position (#406): the next click on the plan is the point the coordinates belong
// to; Escape, Cancel or a press outside the plan ends it. It listens in the capture phase on the window, so no tool
// sees the click, and it writes nothing itself: the caller gets the point. A wall's corner within reach is taken.
// The survey points (#655) give the corners to take, which the arrow keys step through, and the points there are.
import type { Editor } from './editor.ts';
import { holdHouseSettings } from './house-settings-ways.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';

type P = [number, number];
/** How near a wall corner a click takes it, in screen pixels. */
const REACH = 14, TOUCH_REACH = 24;
/** `corners` replaces the walls of the viewed floor (house coordinates, taken as they are). `marks` are numbered on
 *  the plan. `ended` runs when the pick was given up. */
export interface PickOptions { text?: string; corners?: readonly P[]; marks?: readonly (P | null)[]; ended?: () => void }

let stop: (() => void) | null = null;

export function cancelPick(): void { stop?.(); }

/** The wall corner of the viewed floor within `tol` metres of p, else p to the centimetre. */
export function snapCorner(walls: readonly { rect: readonly number[] }[], p: P, tol: number): P {
  let best: P | null = null, d = tol;
  for (const { rect: [x0, y0, x1, y1] } of walls) for (const c of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P[]) {
    const e = Math.hypot(c[0] - p[0], c[1] - p[1]);
    if (e <= d) { d = e; best = c; }
  }
  const cm = (v: number) => Math.round(v * 100) / 100 + 0;
  return best ? [cm(best[0]), cm(best[1])] : [cm(p[0]), cm(p[1])];
}

/** The marks and the corner stepped to, over the plan while a pick goes on. */
let shapes: { marks: readonly (P | null)[]; at: P | null } | null = null;
let markup = '';
const layers = new WeakMap<Editor, SVGSVGElement>();
function draw(ed: Editor): void {
  const vp = ed.vp;
  let svg = layers.get(ed);
  if (!svg) {
    if (!shapes) return;
    layers.set(ed, svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
    svg.setAttribute('class', 'geo-pick-marks');
    svg.setAttribute('aria-hidden', 'true');
    vp.renderer.domElement.after(svg);
    const before = vp.onRender;
    vp.onRender = () => { before?.(); draw(ed); };
  }
  let s = '';
  const on = (p: P) => vp.toScreen([p[0], p[1], vp.floorZ()]).map((v) => Math.round(v * 10) / 10);
  shapes?.marks.forEach((p, i) => {
    if (!p) return;
    const [x, y] = on(p);
    s += `<circle cx="${x}" cy="${y}" r="10"/><text x="${x}" y="${y}">${i + 1}</text>`;
  });
  if (shapes?.at) { const [x, y] = on(shapes.at); s += `<circle class="at" cx="${x}" cy="${y}" r="9"/>`; }
  if (s !== markup) svg.innerHTML = markup = s;
}

export function pickOnPlan(ed: Editor, done: (p: P) => void, o: PickOptions = {}): void {
  cancelPick();
  const back = holdHouseSettings();                       // the window it was asked for in is closed meanwhile (#868)
  document.querySelector<HTMLButtonElement>('#views [data-view=plan]')?.click();
  const view = ed.vp.renderer.domElement.parentElement!, corners = o.corners ?? [];
  const cancel = h('button', { type: 'button' }, t('Cancel')) as HTMLButtonElement;
  const words = h('span', {}, o.text ?? t('Click the point on the plan that the coordinates belong to.'));
  const banner = h('div', { class: 'geo-pick float', role: 'status', 'data-holds-pointer': '' }, words, cancel);
  view.append(banner);
  view.classList.add('geo-picking');
  let down: P | null = null, step = -1;
  const mark = () => { draw(ed); ed.vp.requestRender(); };
  const end = (p: P | null) => { stop = null; clean(); back(); if (p) done(p); else o.ended?.(); };
  const onPlan = (e: Event) => e.target === ed.vp.renderer.domElement;
  const press = (e: PointerEvent) => {
    if (!onPlan(e)) { if (!view.contains(e.target as Node)) stop?.(); return; }
    if (e.button !== 0) return;                        // the other buttons still pan
    e.preventDefault();
    e.stopImmediatePropagation();
    down = [e.clientX, e.clientY];
  };
  const release = (e: PointerEvent) => {
    if (!down || !onPlan(e)) return;
    e.stopImmediatePropagation();
    const moved = Math.hypot(e.clientX - down[0], e.clientY - down[1]);
    down = null;
    const p = moved < 10 ? ed.vp.floorPoint(e) : null;
    if (!p) return;
    const near = ed.vp.floorPoint({ clientX: e.clientX + (o.corners && e.pointerType === 'touch' ? TOUCH_REACH : REACH), clientY: e.clientY });
    const tol = near ? Math.hypot(near[0] - p[0], near[1] - p[1]) : 0.1;
    if (!o.corners) return end(snapCorner(ed.house?.floors[ed.floorIndex]?.walls ?? [], p, tol));
    const best = [...corners].sort((a, b) => Math.hypot(a[0] - p[0], a[1] - p[1]) - Math.hypot(b[0] - p[0], b[1] - p[1]))[0];
    end(best && Math.hypot(best[0] - p[0], best[1] - p[1]) <= tol ? [best[0], best[1]] : snapCorner([], p, 0));
  };
  const key = (e: KeyboardEvent) => {
    const by = ['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 0;
    const take = e.key === 'Enter' && step >= 0;
    if (e.key !== 'Escape' && !take && !(by && corners.length)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (take) return end([corners[step]![0], corners[step]![1]]);
    if (!by) return stop?.();
    step = step < 0 ? (by > 0 ? 0 : corners.length - 1) : (step + by + corners.length) % corners.length;
    words.textContent = t('Corner {n} of {all}. Press Enter to take it.', { n: step + 1, all: corners.length });
    shapes!.at = corners[step]!;
    mark();
  };
  // an alternative comes on show: nothing is picked in it, or drawn over it
  const watch = () => { if (ed.alternative !== null) stop?.(); };
  const clean = () => {
    window.removeEventListener('pointerdown', press, true);
    window.removeEventListener('pointerup', release, true);
    window.removeEventListener('keydown', key, true);
    ed.off(watch);
    banner.remove();
    view.classList.remove('geo-picking');
    shapes = null;
    mark();
  };
  stop = () => end(null);
  cancel.onclick = () => stop?.();
  window.addEventListener('pointerdown', press, true);
  window.addEventListener('pointerup', release, true);
  window.addEventListener('keydown', key, true);
  ed.on(watch);
  shapes = { marks: o.marks ?? [], at: null };
  mark();
}

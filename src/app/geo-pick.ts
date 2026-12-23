// "Pick on the plan" for the map position (#406): the next click on the plan is the point the coordinates belong
// to; Escape, Cancel or a press outside the plan ends it. It listens in the capture phase on the window, so no tool
// sees the click, and it writes nothing itself: the caller gets the point. A wall's corner within reach is taken.
import type { Editor } from './editor.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';

type P = [number, number];
/** How near a wall corner a click takes it, in screen pixels. */
const REACH = 14;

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

export function pickOnPlan(ed: Editor, done: (p: P) => void): void {
  cancelPick();
  document.querySelector<HTMLButtonElement>('#views [data-view=plan]')?.click();
  const view = ed.vp.renderer.domElement.parentElement!;
  const cancel = h('button', { type: 'button' }, t('Cancel')) as HTMLButtonElement;
  const banner = h('div', { class: 'geo-pick float', role: 'status' }, h('span', {}, t('Click the point on the plan that the coordinates belong to.')), cancel);
  view.append(banner);
  view.classList.add('geo-picking');
  let down: P | null = null;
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
    const near = ed.vp.floorPoint({ clientX: e.clientX + REACH, clientY: e.clientY });
    const point = snapCorner(ed.house?.floors[ed.floorIndex]?.walls ?? [], p, near ? Math.hypot(near[0] - p[0], near[1] - p[1]) : 0.1);
    stop?.();
    done(point);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    stop?.();
  };
  stop = () => {
    stop = null;
    window.removeEventListener('pointerdown', press, true);
    window.removeEventListener('pointerup', release, true);
    window.removeEventListener('keydown', key, true);
    banner.remove();
    view.classList.remove('geo-picking');
  };
  cancel.onclick = () => stop?.();
  window.addEventListener('pointerdown', press, true);
  window.addEventListener('pointerup', release, true);
  window.addEventListener('keydown', key, true);
}

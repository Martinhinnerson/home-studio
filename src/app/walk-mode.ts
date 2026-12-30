// Walk in Render (#586): the bar (room, keys, Leave), the touch pad and the keys around the viewer's game mode
// (src/viewer/walk.ts). Render owns it: it starts and leaves it, and hands it the keys.

import { startWalk, stopWalk, walkPlace, type WalkAt } from '../viewer/walk.ts';
import { msg, t } from './i18n.ts';
import { h } from './panel.ts';

// What game mode writes over the thing in reach; it looks them up in the same dictionaries (i18n.ts addWords).
msg('Open {name}'); msg('Close {name}'); msg('Turn on {name}'); msg('Turn off {name}'); msg('Show {name}');

const hasTouch = () => matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;

export class WalkMode {
  private core: any = null;
  private before: unknown = null;
  private parts: HTMLElement[] = [];
  private release: (() => void) | null = null;

  /** `ended`: game mode stopped by itself (not through leave or suspend). */
  constructor(private ended: () => void) {}

  get active(): boolean { return !!this.core; }

  /** Start in the viewer (which must be ready). The camera of before comes back with leave(). */
  start(viewer: any, stage: HTMLElement, leave: () => void, at?: WalkAt, before: unknown = viewer.getCamera()): boolean {
    const core = viewer?.core;
    if (!core || this.core) return false;
    const touch = hasTouch();
    const quit = h('button', { type: 'button', class: 'walk-leave' }, t('Leave'));
    quit.onclick = leave;
    const bar = h('div', { class: 'walk-bar', role: 'group', 'aria-label': t('Walk') },
      h('b', { 'data-k': 'room', 'aria-live': 'polite' }),
      h('span', { class: 'walk-hint' }, touch ? t('The round pad walks. Drag the picture to look.') : t('W A S D or arrow keys walk. Drag to look. E uses a door or a lamp. Esc leaves.')),
      h('span', { class: 'walk-lens show-rows' }),       // the Lens row stands here meanwhile (#832)
      quit);
    const knob = h('i', {});
    const stick = h('div', { class: 'walk-stick', role: 'application', 'aria-label': t('Walking pad') }, knob);
    const use = h('button', { type: 'button', class: 'walk-use' }, t('Use'));
    const pad = h('div', { class: 'walk-pad', ...(!touch && { hidden: '' }) }, stick, use);
    const steer = (e: PointerEvent) => {
      const r = stick.getBoundingClientRect(), R = r.width / 2, reach = R - 20;
      let x = (e.clientX - r.left - R) / reach, y = (e.clientY - r.top - R) / reach;
      const l = Math.hypot(x, y);
      if (l > 1) { x /= l; y /= l; }
      knob.style.transform = `translate(${(x * reach).toFixed(1)}px, ${(y * reach).toFixed(1)}px)`;
      if (core._game) { core._game.stick = l < 0.15 ? null : { x, y }; core._invalidate(); }
    };
    const rest = () => { knob.style.transform = ''; if (core._game) core._game.stick = null; };
    stick.onpointerdown = (e) => { e.preventDefault(); stick.setPointerCapture(e.pointerId); steer(e); };
    stick.onpointermove = (e) => { if (stick.hasPointerCapture(e.pointerId)) steer(e); };
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) stick.addEventListener(n, rest);
    use.onpointerdown = (e) => { e.preventDefault(); core._gameUse?.(); };
    use.onclick = (e) => { if (e.detail === 0) core._gameUse?.(); };       // from the keyboard

    stage.append(bar, pad);
    stage.classList.add('walking');
    const tall = new ResizeObserver(() => stage.style.setProperty('--walk-bar', `${bar.offsetHeight}px`));      // the pad stands above it (walk.css)
    tall.observe(bar);
    this.parts = [bar, pad];
    this.core = core;
    this.before = before;
    const up = (e: KeyboardEvent) => { core._game && core._gameKey(e, false); };
    const blur = () => core._game?.keys.clear();
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', blur);
    this.release = () => {
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', blur);
      stage.classList.remove('walking');
      tall.disconnect();
    };
    if (!startWalk(core, { bar, use }, at, () => { this.clear(); this.ended(); })) { this.clear(); return false; }
    return true;
  }

  /** A key pressed while walking: true when it was a walking key (and is now used up). */
  key(e: KeyboardEvent): boolean {
    if (!this.core?._game || e.key === 'Escape' || e.ctrlKey || e.metaKey || e.altKey) return false;
    const on = e.target as HTMLElement | null;
    if (on?.closest?.('input, select, textarea') || ((e.code === 'Space' || e.code === 'Enter') && on?.closest?.('button'))) return false;
    if (!this.core._gameKey(e, true)) return false;
    e.preventDefault();
    e.stopImmediatePropagation();
    return true;
  }

  private clear(): void {
    this.release?.();
    this.release = null;
    for (const p of this.parts) p.remove();
    this.parts = [];
    this.core = null;
  }

  /** Stop walking; the camera is as it was before. */
  leave(): void {
    const core = this.core, before = this.before;
    if (!core) return;
    this.clear();                                       // first, so that the end is not reported as its own
    stopWalk(core, before);
  }

  /** Stop, and say where to start again (the model is being built anew). */
  suspend(): { at: WalkAt; before: unknown } | null {
    const at = this.core && walkPlace(this.core), before = this.before;
    this.leave();
    return at ? { at, before } : null;
  }
}

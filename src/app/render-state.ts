// The one status element of Render (#239): always in the same place, it names the state (Simulated,
// Observing, Controls enabled, Historical) with its own mark and border, the Home Assistant instance and
// how fresh the data is. It also holds the control badge, the stale flag and the playback timeline.
// Built once and updated in place, so ticking and incoming states never take the focus or a drag away.

import { freshness, type LiveState, type Mode } from './live-state.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';

export interface HistoryView {
  /** the shown instant and the window, ms */
  position: number; start: number; end: number;
  /** the shown instant in words */
  label: string;
  seek(ms: number): void;
  step(dir: 1 | -1): void;
  back(): void;
}

export interface StatusView {
  state: LiveState;
  /** the instance's own name (get_config location_name), or its host */
  name: string;
  /** controls are on: the badge's text */
  badge: string | null;
  /** something is wrong with the connection, in words */
  flag: { text: string; status: string } | null;
  history: HistoryView | null;
  disable(): void;
}

const NAMES: Record<Mode, () => string> = {
  simulated: () => t('Simulated'), observing: () => t('Observing'), controls: () => t('Controls enabled'), historical: () => t('Historical'),
};
/** a shape per state, so the state is told apart without colour */
const MARKS: Record<Mode, string> = { simulated: '◇', observing: '◉', controls: '▲', historical: '↺' };

export function age(seconds: number): string {
  if (seconds < 60) return t('{n} s ago', { n: seconds });
  if (seconds < 3600) return t('{n} min ago', { n: Math.floor(seconds / 60) });
  return t('{n} h ago', { n: Math.floor(seconds / 3600) });
}

export function freshnessText(state: LiveState, now: number): string {
  const f = freshness(state, now);
  if (f.kind === 'simulated') return t('Made-up states, no Home Assistant');
  if (f.kind === 'connecting') return t('connecting…');
  if (f.kind === 'reconnecting') return t('reconnecting');
  if (f.kind === 'refused') return t('token refused');
  if (f.seconds === null) return f.kind === 'stale' ? t('stale') : t('waiting for data');
  return f.kind === 'stale' ? t('stale, updated {ago}', { ago: age(f.seconds) }) : t('updated {ago}', { ago: age(f.seconds) });
}

export class StatusElement {
  readonly el: HTMLElement;
  private mark = h('span', { class: 'mark', 'aria-hidden': 'true' });
  private title = h('strong', { 'data-state': 'name', role: 'status' });
  private instance = h('span', { 'data-state': 'instance' });
  private fresh = h('span', { 'data-state': 'fresh' });
  private badge: HTMLElement | null = null;
  private flag: HTMLElement | null = null;
  private history: HTMLElement | null = null;
  private view: StatusView | null = null;

  constructor() {
    this.el = h('div', { class: 'render-state', 'data-state': 'box', 'aria-label': t('State shown') },
      h('div', { class: 'head' }, this.mark, this.title),
      h('div', { class: 'sub' }, this.instance, this.fresh));
  }

  draw(v: StatusView, now = Date.now()): void {
    this.view = v;
    const mode = v.state.mode, live = mode !== 'simulated';
    if (this.el.dataset.mode !== mode) this.el.dataset.mode = mode;
    set(this.mark, MARKS[mode]);
    set(this.title, NAMES[mode]());
    set(this.instance, live ? v.name : '');
    this.instance.hidden = !live;
    this.instance.title = v.state.instance ?? '';
    set(this.fresh, mode === 'historical' ? (v.history ? t('showing {time}', { time: v.history.label }) : '') : freshnessText(v.state, now));
    this.drawLive(v, live);
    this.drawHistory(v.history);
  }

  private drawLive(v: StatusView, live: boolean): void {
    if (!live) { this.badge?.remove(); this.flag?.remove(); this.badge = this.flag = null; return; }
    if (!this.badge) {
      const off = h('button', { type: 'button', 'data-live': 'badge-disable' }, t('Disable'));
      off.onclick = () => this.view?.disable();
      this.badge = h('div', { class: 'render-control-badge', 'data-live': 'badge', hidden: '' }, h('span', {}), off);
      this.flag = h('div', { class: 'render-live-flag', 'data-live': 'flag', role: 'status', hidden: '' });
      this.el.append(this.badge, this.flag);
    }
    this.badge.hidden = v.badge === null;
    set(this.badge.firstElementChild as HTMLElement, v.badge ?? '');
    const flag = this.flag!;
    flag.hidden = !v.flag;
    flag.dataset.status = v.flag?.status ?? '';
    set(flag, v.flag?.text ?? '');
  }

  private drawHistory(v: HistoryView | null): void {
    if (!v) { this.history?.remove(); this.history = null; return; }
    if (!this.history) {
      const slider = h('input', { type: 'range', min: '0', step: '1', 'data-history': 'time', 'aria-label': t('Time shown') }) as HTMLInputElement;
      slider.oninput = () => { const h_ = this.view?.history; if (h_) h_.seek(h_.start + Number(slider.value) * 1000); };
      const prev = h('button', { type: 'button', 'data-history': 'prev', title: t('Previous change'), 'aria-label': t('Previous change') }, '‹');
      prev.onclick = () => this.view?.history?.step(-1);
      const next = h('button', { type: 'button', 'data-history': 'next', title: t('Next change'), 'aria-label': t('Next change') }, '›');
      next.onclick = () => this.view?.history?.step(1);
      const back = h('button', { type: 'button', class: 'back', 'data-history': 'back' }, t('Back to live'));
      back.onclick = () => this.view?.history?.back();
      this.history = h('div', { class: 'render-history' }, h('div', { class: 'row' }, prev, slider, next), back);
      this.el.append(this.history);
    }
    const slider = this.history.querySelector('input')!;
    slider.max = String(Math.round((v.end - v.start) / 1000));
    const at = String(Math.round((v.position - v.start) / 1000));
    if (slider.value !== at) slider.value = at;
    slider.setAttribute('aria-valuetext', v.label);
  }
}

function set(el: HTMLElement, text: string): void { if (el.textContent !== text) el.textContent = text; }

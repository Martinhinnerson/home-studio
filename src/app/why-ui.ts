// "Why did this change?" in Render's inspector (#284): a button on the chosen thing, then its last few changes up to the
// moment shown, each with what was recorded, what is only probable or what is not known (why-words.ts). It asks the dev
// server once per press (GET /api/ha/why, reads only) and keeps the answer in the page only. The online editor has no
// server and no Live, so this is never made there.
import type { WhyAnswer } from '../core/why-answer.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';
import { whyNote, whyRows, type Sentence } from './why-words.ts';

export interface WhyHost {
  house: string;
  /** The moment shown: playback's position, or now. */
  moment(): number;
  /** Can this thing be chosen here (the page follows it)? */
  known(entity: string): boolean;
  select(entity: string): void;
  /** Can playback go to this moment? */
  reachable(ms: number): boolean;
  goTo(ms: number): void;
}

const MARK = { recorded: '●', probable: '◐', unknown: '?', gap: '—' } as const;

export class WhyBox {
  readonly el = h('section', { class: 'render-why', 'data-why': 'box', 'aria-label': t('Why did this change?') });
  private button = h('button', { type: 'button', 'data-why': 'ask' }, t('Why did this change?')) as HTMLButtonElement;
  private out = h('div', { 'data-why': 'answer' });
  private entity: string | null = null;
  private request: AbortController | null = null;

  constructor(private host: WhyHost) {
    this.button.onclick = () => void this.ask();
    this.el.append(this.button, this.out);
  }

  /** The box for this thing; another thing starts empty. */
  for(entity: string): HTMLElement {
    if (entity !== this.entity) { this.clear(); this.entity = entity; }
    return this.el;
  }

  clear(): void {
    this.request?.abort(); this.request = null; this.entity = null;
    this.button.disabled = false;
    this.out.replaceChildren();
  }

  focus(): void { this.button.focus(); }

  async ask(): Promise<void> {
    const entity = this.entity;
    if (!entity) return;
    this.request?.abort();
    const mine = this.request = new AbortController();
    this.out.replaceChildren(h('p', { class: 'muted', role: 'status', 'data-why': 'busy' }, t('Looking through what was recorded…')));
    try {
      const q = new URLSearchParams({ house: this.host.house, entity, at: new Date(Math.floor(this.host.moment())).toISOString() });
      const r = await fetch(`/api/ha/why?${q}`, { cache: 'no-store', signal: mine.signal });
      const d: any = await r.json();
      if (this.request !== mine) return;
      if (!r.ok) throw new Error(String(d.error ?? r.status));
      this.draw(d as WhyAnswer);
    } catch (e) {
      if (this.request === mine) this.out.replaceChildren(h('p', { class: 'render-live-notice', role: 'status', 'data-why': 'error' }, t('Could not be read: {error}', { error: (e as Error).message })));
    }
  }

  private draw(a: WhyAnswer): void {
    const rows = whyRows(a), note = whyNote(a);
    const list = h('ol', { 'data-why': 'list' }, ...rows.map((r) => h('li', { 'data-why': r.kind },
      h('div', { class: 'head' }, h('span', {}, ...this.parts(r.head)), h('span', { class: 'tag' }, h('span', { 'aria-hidden': 'true' }, MARK[r.kind] + ' '), r.tag)),
      ...r.lines.map((l) => h('p', {}, ...this.parts(l))))));
    this.out.replaceChildren(...(rows.length ? [list] : []), ...(note ? [h('p', { class: 'muted', role: 'status', 'data-why': 'note' }, note)] : []));
  }

  private parts(s: Sentence): (Node | string)[] {
    return s.map((p, i) => {
      const before = s[i - 1], after = s[i + 1];
      if (typeof p === 'string') return i && typeof before !== 'string' && /^[.,]/.test(p) ? p.slice(1) : p;
      const stop = typeof after === 'string' && /^[.,]/.test(after) ? after[0]! : '';
      const go = 'entity' in p ? this.host.known(p.entity) : this.host.reachable(p.ms);
      if (!go) return p.text + stop;
      const b = 'entity' in p ? h('button', { type: 'button', class: 'link', 'data-why-entity': p.entity, title: t('Choose {name}', { name: p.text }) }, p.text)
        : h('button', { type: 'button', class: 'link', 'data-why-time': String(p.ms), title: t('Show the house at {time}', { time: p.text }) }, p.text);
      b.onclick = () => { if ('entity' in p) this.host.select(p.entity); else this.host.goTo(p.ms); };
      return stop ? h('span', { class: 'keep' }, b, stop) : b;      // a full stop never wraps alone
    });
  }
}

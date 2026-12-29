// What the studies (#756) share: the house a study is about, and a card over the view that is there while its study
// is on and follows the house, the view and the floor. View only; nothing here is kept in the house file.
import type { House } from '../core/spec.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';

/** The house a study is about: the alternative while one is shown (null until it is drawn), else the house itself. */
export const studied = (ed: Editor): House | null => (ed.alternative ? ed.drawnHouse : ed.stateHouse) ?? null;

const numbers = new WeakMap<House, number>();
let last = 0;
/** A number of its own for each built house, for a study to see that it is another one. */
export function houseNumber(house: House): number {
  let n = numbers.get(house);
  if (!n) numbers.set(house, n = ++last);
  return n;
}

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
export function button(text: string, click: () => void): HTMLButtonElement {
  const b = el('button', text);
  b.type = 'button';
  b.onclick = click;
  return b;
}
/** A table: the first cell of a row is its heading. */
export function table(heads: string[], rows: { cells: string[]; data?: Record<string, string>; total?: boolean }[]): HTMLTableElement {
  const out = el('table'), top = el('thead'), body = el('tbody'), line = el('tr');
  for (const h of heads) { const th = el('th', h); th.scope = 'col'; line.append(th); }
  top.append(line);
  for (const r of rows) {
    const tr = el('tr', '', r.total ? 'total' : '');
    Object.assign(tr.dataset, r.data ?? {});
    r.cells.forEach((c, i) => { const cell = el(i ? 'td' : 'th', c); if (!i) (cell as HTMLTableCellElement).scope = 'row'; tr.append(cell); });
    body.append(tr);
  }
  out.append(top, body);
  return out;
}

export abstract class StudyView {
  on = false;
  readonly card = el('section', '', 'study-card');
  protected shown = '';
  private timer: ReturnType<typeof setTimeout> | undefined;
  private assumesOpen = false;
  private asked = false;

  /** `wait`: how long the house must stand still before the study is worked out again. */
  constructor(protected ed: Editor, id: string, protected title: string, private wait = 0) {
    this.card.dataset.study = id;
    this.card.setAttribute('aria-label', title);
    this.card.tabIndex = -1;
    this.card.hidden = true;
    ed.vp.el.append(this.card);
    ed.on((what) => { if (what !== 'status') this.update(); });
    const prev = ed.vp.onRender;
    // the view, the level and the floor have no events of their own: compare on each frame (cheap)
    ed.vp.onRender = () => { prev?.(); if (this.watching()) this.update(); };
  }

  /** What the card is about now, '' where it is not to be seen. The same words: nothing to do. */
  protected abstract key(house: House): string;
  /** Works it out and calls fill(); `key` is what it is for. */
  protected abstract draw(house: House, key: string): void;
  /** Takes its marks off the view. */
  protected clear(): void {}

  protected watching(): boolean { return this.on || !!this.shown; }
  set(on: boolean): void { this.on = on; this.update(); }
  /** A command or a link asked for it: the keyboard goes to the card once it is drawn (a row of the list keeps it). */
  byCommand(): void { if (!this.on) return; this.asked = true; if (!this.card.hidden && this.shown) this.take(); }
  private take(): void { if (!this.asked) return; this.asked = false; this.card.focus({ preventScroll: true }); }
  /** It is on the screen now. */
  get visible(): boolean { return !!this.shown; }
  protected current(): string { const h = this.on ? studied(this.ed) : null; return h ? this.key(h) : ''; }

  update(): void {
    const key = this.current();
    if (key === this.shown) return;
    const first = !this.shown;
    this.shown = key;
    clearTimeout(this.timer);
    if (!key) { this.clear(); this.card.hidden = true; return; }
    // after this frame: the edit shows first, then its study
    this.timer = setTimeout(() => { const h = studied(this.ed); if (h && this.current() === key) this.draw(h, key); }, first ? 0 : this.wait);
  }
  /** Draw it once more: something it shows was chosen on the card. */
  protected again(): void { const h = studied(this.ed); if (h && this.shown) this.draw(h, this.shown); }

  protected fill(parts: (Node | string)[], assumes: string[]): void {
    const head = el('header'), close = button('×', () => this.set(false));
    close.setAttribute('aria-label', t('Hide: {name}', { name: this.title }));
    head.append(el('h4', this.title), close);
    const at = this.card.scrollTop, all: (Node | string)[] = [head, ...parts];
    if (assumes.length) {
      const about = el('details', '', 'assumes'), list = el('ul');
      about.open = this.assumesOpen;
      about.ontoggle = () => { this.assumesOpen = about.open; };
      for (const a of assumes) list.append(el('li', a));
      about.append(el('summary', t('What this assumes')), list);
      all.push(about);
    }
    this.card.replaceChildren(...all);
    this.card.hidden = false;
    this.card.scrollTop = at;
    this.take();
  }
}

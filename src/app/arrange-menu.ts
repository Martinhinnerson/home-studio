// The Arrange button beside the Selection menu (#422): align, space out and mirror a selection of several things.
// What each button does is arrange() in selection-actions.ts.
import type { Editor } from './editor.ts';
import { icon } from './icons.ts';
import { gapPair, keepDistance } from './panel-rules.ts';
import { t } from './i18n.ts';
import { menuPreview } from './menu-preview.ts';
import { arrange, arrangeable, arrangePlan, type Arrangement } from './selection-actions.ts';

type Counts = ReturnType<typeof arrangeable>;
const el = (tag: string, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

export class ArrangeMenu {
  private open = el('button') as HTMLButtonElement;
  private menu = el('div', 'menu');
  private copy = el('input') as HTMLInputElement;
  /** two pieces: "Keep this distance" (#441) */
  private distance!: HTMLElement;
  /** the rows that take several things */
  private several: HTMLElement[] = [];
  private buttons: { b: HTMLButtonElement; off: (n: Counts) => boolean }[] = [];
  /** what each arranging button asks for, to run and to preview (#340) */
  private whats = new Map<HTMLElement, () => Arrangement>();
  private unpreview!: () => void;

  /** `after` is the bar button this one stands beside; `drawLine` starts the mirror line tool. */
  constructor(private ed: Editor, after: HTMLElement, drawLine: (copy: boolean) => void) {
    this.open.type = 'button';
    this.open.id = 'arrange-button';
    this.open.hidden = true;
    this.open.title = t('Align, space out or mirror what is selected');
    this.open.setAttribute('aria-label', t('Arrange'));
    this.open.setAttribute('aria-haspopup', 'dialog');
    this.open.setAttribute('aria-controls', 'arrange-menu');
    this.open.setAttribute('aria-expanded', 'false');
    this.open.append(icon('arrange'), el('span', '', t('Arrange')));
    this.open.onclick = () => this.show(!!this.menu.hidden);
    after.after(this.open);

    this.menu.id = 'arrange-menu';
    this.menu.setAttribute('role', 'dialog');
    this.menu.setAttribute('aria-label', t('Arrange'));
    this.menu.hidden = true;
    this.copy.type = 'checkbox';
    this.copy.id = 'arrange-copy';
    this.copy.onchange = () => this.update();
    const keep = el('label');
    keep.append(this.copy, t('Keep a copy'));
    this.menu.append(
      this.several[0] = this.row(t('Align'), [
        this.align('left', t('Align left edges')), this.align('centre-x', t('Align centres in a column')), this.align('right', t('Align right edges')),
        this.align('top', t('Align top edges')), this.align('centre-y', t('Align centres in a row')), this.align('bottom', t('Align bottom edges')),
      ], 'align'),
      this.several[1] = this.row(t('Space out'), [
        this.button('space-x', t('Space out evenly, left to right (three or more)'), () => ({ op: 'select.distribute', axis: 'x' }), (n) => n.free < 3),
        this.button('space-y', t('Space out evenly, top to bottom (three or more)'), () => ({ op: 'select.distribute', axis: 'y' }), (n) => n.free < 3),
      ]),
      this.row(t('Mirror|verb'), [
        this.mirror('x', t('Mirror left to right')), this.mirror('y', t('Mirror top to bottom')), keep,
        this.line(() => { this.show(false); drawLine(this.copy.checked); }),
      ]),
      this.distance = this.row(t('Rule'), [this.gap()], 'words'),
    );
    ed.vp.el.append(this.menu);
    this.unpreview = menuPreview(ed, this.menu, (b) => {
      const what = this.whats.get(b), plan = what && arrangePlan(ed, what());
      return plan && !('why' in plan) ? [plan.cmd] : null;
    });
    this.menu.addEventListener('keydown', (e) => this.key(e));
    document.addEventListener('pointerdown', (e) => {
      if (!this.menu.hidden && !this.menu.contains(e.target as Node) && !this.open.contains(e.target as Node)) this.show(false);
    }, true);
  }

  private row(label: string, things: HTMLElement[], cls = ''): HTMLElement {
    const row = el('div', 'row'), set = el('div', 'set ' + cls);
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', label);
    set.append(...things);
    row.append(el('span', 'head', label), set);
    return row;
  }
  private button(name: string, label: string, what: () => Arrangement, off: (n: Counts) => boolean): HTMLButtonElement {
    const b = el('button') as HTMLButtonElement;
    b.type = 'button';
    b.dataset.arrange = name;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.append(icon(name));
    b.onclick = () => arrange(this.ed, what());
    this.whats.set(b, what);
    this.buttons.push({ b, off });
    return b;
  }
  private align(edge: 'left' | 'right' | 'top' | 'bottom' | 'centre-x' | 'centre-y', label: string): HTMLButtonElement {
    return this.button('align-' + edge, label, () => ({ op: 'select.align', edge }), (n) => n.free < 2);
  }
  private mirror(axis: 'x' | 'y', label: string): HTMLButtonElement {
    return this.button('mirror-' + axis, label, () => ({ op: 'select.mirror', axis, copy: this.copy.checked }), (n) => (this.copy.checked ? !n.copies : !n.mirrors));
  }
  private line(run: () => void): HTMLButtonElement {
    const b = el('button', 'line', t('Mirror about a line…')) as HTMLButtonElement;
    b.type = 'button';
    b.dataset.arrange = 'mirror-line';
    b.title = t('Mirror about a line…');
    b.onclick = run;
    this.buttons.push({ b, off: (n) => (this.copy.checked ? !n.copies : !n.mirrors) });
    return b;
  }

  private gap(): HTMLButtonElement {
    const b = el('button', '', t('Keep this distance')) as HTMLButtonElement;
    b.type = 'button';
    b.dataset.arrange = 'keep-distance';
    b.title = t('The two stay this far apart: when one is moved, the other follows');
    b.onclick = () => { if (keepDistance(this.ed)) this.show(false); };
    return b;
  }

  private update(): void {
    this.distance.hidden = !gapPair(this.ed);
    for (const row of this.several) row.hidden = this.ed.selected.length < 2;
    const n = arrangeable(this.ed);
    for (const { b, off } of this.buttons) b.disabled = off(n);
  }

  private show(on: boolean): void {
    if (on === !this.menu.hidden) return;
    const focused = this.menu.contains(document.activeElement);
    if (!on) this.unpreview();
    this.menu.hidden = !on;
    this.open.setAttribute('aria-expanded', String(on));
    if (!on) { if (focused && !this.open.hidden) this.open.focus(); return; }
    this.update();
    // above its button, inside the view
    const v = this.ed.vp.el.getBoundingClientRect(), b = this.open.getBoundingClientRect();
    this.menu.style.left = Math.max(8, Math.min(b.left - v.left, v.width - this.menu.offsetWidth - 8)) + 'px';
    this.menu.style.bottom = v.bottom - b.top + 6 + 'px';
    this.menu.style.maxHeight = Math.max(120, b.top - v.top - 14) + 'px';
    this.menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }

  private key(e: KeyboardEvent): void {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    // only the panel's own keys stop here (the arrows would nudge the selection); undo and the rest still work
    if (!step && !['Escape', 'Enter', ' '].includes(e.key)) return;
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); this.show(false); return; }
    if (!step) return;
    e.preventDefault();
    const all = [...this.menu.querySelectorAll<HTMLElement>('button:not(:disabled), input')], i = all.indexOf(document.activeElement as HTMLElement);
    all[(i + step + all.length) % all.length]?.focus();
  }

  /** The panel's buttons, for the command palette (#217): their names and whether each can run now. */
  items(): { name: string; label: string; on: boolean; run: () => void }[] {
    this.update();
    const keep = this.distance.querySelector('button')!;
    return [...this.buttons.map(({ b }) => ({ name: b.dataset.arrange!, label: b.title, on: !b.disabled, run: () => b.click() })),
      { name: 'keep-distance', label: keep.textContent!, on: !this.distance.hidden, run: () => keep.click() }];
  }

  /** Shown while several things, or one that can be mirrored, are selected with the Select tool. */
  render(on: boolean): void {
    this.open.hidden = !on;
    if (!on) this.show(false);
    else if (!this.menu.hidden) this.update();
  }
}

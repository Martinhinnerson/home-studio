// The Show list (#755): everything that decides what is seen, behind one button with a word, the same rows in every
// view and level. The rows are index.html's (the controls moved here with their ids), the light's own choices are
// realistic.ts's and the map's surroundings-view.ts's. What a row says when it does nothing here: show-rows.ts.
// It stays open while the person works in the drawing; Escape and the button close it. Only one list is open at a
// time: whoever opens says so with the document event 'display-list-open' (detail: 'show', 'studies' or 'views').
import { goAndRun, type Going, type Needs } from './command-go.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { SHORT_TOUCH } from './panel-layout.ts';
import { sheetLower } from './phone-sheet.ts';
import { keyText, onKeysChanged } from './shortcuts.ts';
import { rowNow, SHOW_ROWS, type RowNow, type ShowRow, type ShowState } from './show-rows.ts';

/** Where Show and Studies stand alone and the rest of the stack is at the foot of the list. */
export const FEW_BUTTONS = `(max-width: 520px), ${SHORT_TOUCH}`;

export interface ShowHost extends Going {
  /** Something is being drawn or dragged. */
  busy: () => boolean;
  /** What the rows need to know beyond the viewport. */
  state: () => Pick<ShowState, 'hasRoof' | 'hasParcel' | 'placed' | 'hasNeighbours' | 'christmas' | 'liningUp' | 'plain' | 'split'>;
  /** To House settings ▸ Place on map. */
  place: () => void;
  lens?: () => void;           // the Lens row shows what the picture has
  walk: () => string;         // why Walk cannot be used now, or ''
  parcelShown: () => boolean;  // Show ▸ Property line (#865)
}

const one = <T extends HTMLElement = HTMLElement>(s: string): T => document.querySelector<T>(s)!;
let shown: ShowList | null = null;
/** Open the list (Search does, before it goes to something in it). */
export const openShow = (): void => shown?.open(true);
/** Why a row does not work now, in words; '' when it does or when Switch would make it. */
export function rowReason(row: ShowRow): string {
  const now = shown?.row(row);
  return now?.why && !now.needs && !now.can ? t(now.why) : '';
}

export class ShowList {
  readonly button = one<HTMLButtonElement>('#show-button');
  readonly list = one('#show-list');
  private readonly rows = new Map<ShowRow, { el: HTMLElement; control: HTMLElement; why: HTMLElement }>();
  private readonly few = matchMedia(FEW_BUTTONS);
  private said = '';
  /** The floor Live shows while it is on; null: the editor. */
  private live: string | null = null;
  private readonly lent = new Map<ShowRow, Comment>();

  constructor(private readonly host: ShowHost) {
    shown = this;
    for (const id of SHOW_ROWS) {
      const el = one(`#show-list [data-show=${id}]`), why = document.createElement('span');
      why.className = 'why';
      why.id = `show-why-${id}`;
      why.hidden = true;
      el.append(why);
      this.rows.set(id, { el, control: el.querySelector<HTMLElement>(id === 'distance' || id === 'building' ? 'select' : 'button, summary, input')!, why });
    }
    one('#show-head-light').textContent = t('Light|sun and lamps');       // not the theme's word
    this.button.onclick = (e) => this.open(!this.isOpen, e.detail === 0);
    this.list.addEventListener('keydown', (e) => this.key(e));
    document.addEventListener('display-list-open', (e) => { if ((e as CustomEvent).detail !== 'show') this.open(false); });
    document.addEventListener('keydown', (e) => this.escape(e), true);
    const keys = () => { for (const k of this.list.querySelectorAll<HTMLElement>('kbd[data-key]')) k.textContent = keyText(k.dataset.key!); };
    keys();
    onKeysChanged(keys);
    // grey rows: a summary cannot be disabled
    one('#plan-layers > summary').addEventListener('click', (e) => { if (this.row('layers').why) e.preventDefault(); });
    addEventListener('resize', () => this.sync());            // Sun, shadows and lamps needs room
    const stand = () => this.stand();
    this.few.addEventListener('change', () => { this.open(false); stand(); });
    // a phone turned: what was open lies over another drawing, so Show, Studies and Views close
    matchMedia('(orientation: portrait)').addEventListener('change', () => { if (this.few.matches) document.dispatchEvent(new CustomEvent('display-list-open', { detail: '' })); });
    stand();
  }

  get isOpen(): boolean { return !this.list.hidden; }

  /** `keyboard`: opened with a key, so the first row that works takes it. */
  open(on: boolean, keyboard = false): void {
    if (on === this.isOpen) return;
    const had = this.list.contains(document.activeElement);
    if (on) {
      document.dispatchEvent(new CustomEvent('display-list-open', { detail: 'show' }));
      if (this.few.matches) sheetLower();
      this.sync();
    }
    this.list.hidden = !on;
    this.button.setAttribute('aria-expanded', String(on));
    this.button.classList.toggle('on', on);
    this.host.ed.vp.el.classList.toggle('show-open', on);       // the studies' cards stand clear (studies.css)
    if (keyboard && on) this.stops()[0]?.focus();
    if (had && !on) this.button.focus({ preventScroll: true });
  }

  /** Live borrows rows for its own panel (#831, #832): the same controls, moved, and back again with null. */
  lend(floor: string | null, to: Partial<Record<ShowRow, HTMLElement>> = {}): void {
    this.live = floor;
    for (const id of SHOW_ROWS) {
      const { el } = this.rows.get(id)!, place = to[id], from = this.lent.get(id);
      if (place && el.parentElement !== place) {
        if (!from) { const c = document.createComment(id); el.before(c); this.lent.set(id, c); }
        place.append(el);
      } else if (floor === null && from) { from.replaceWith(el); this.lent.delete(id); }
    }
    this.sync();
  }

  row(id: ShowRow): RowNow {
    const { vp } = this.host.ed;
    return rowNow(id, { mode: vp.mode, site: vp.site, roof: vp.roof, drawing: vp.drawing, wholeWalls: vp.wholeWalls, showContext: vp.showContext, live: this.live, ...this.host.state() });
  }

  /** Every row as it is now: what is on, what is grey and why. */
  sync(): void {
    this.host.lens?.();
    const { vp } = this.host.ed, on: Partial<Record<ShowRow, boolean>> = { whole: vp.wholeWalls, auto: vp.autoHalfWalls, below: vp.showContext, drawing: vp.drawing, plot: this.host.parcelShown() };
    const walk = one<HTMLButtonElement>('#walk'), no = this.host.walk();
    walk.disabled = !!no;
    walk.title = no || t('Walk: through the house at eye height, in Live. Esc goes back.');
    const states = SHOW_ROWS.map((id) => [id, this.row(id)] as const), said = JSON.stringify([states, on]);
    if (said === this.said) return;
    this.said = said;
    for (const [id, now] of states) {
      const { el, control, why } = this.rows.get(id)!;
      const pressed = now.shown ?? on[id];
      if (pressed !== undefined) {
        control.classList.toggle('on', pressed);
        control.setAttribute('aria-pressed', String(pressed));
      }
      this.grey(id, el, control, why, now);
    }
  }

  private grey(id: ShowRow, el: HTMLElement, control: HTMLElement, why: HTMLElement, now: RowNow): void {
    const off = !!now.why, held = off && el.contains(document.activeElement);
    el.classList.toggle('off', off);
    el.classList.toggle('can', !!now.can);
    for (const c of id === 'layers' ? [] : el.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>(':scope > :is(button, select), :scope > label > input')) c.disabled = off && !now.can;
    if (id === 'layers') {
      if (off) (control.parentElement as HTMLDetailsElement).open = false;
      control.tabIndex = off ? -1 : 0;
      control.setAttribute('aria-disabled', String(off));
    }
    why.hidden = !off;
    if (off) control.setAttribute('aria-describedby', why.id); else control.removeAttribute('aria-describedby');
    why.replaceChildren(...(off ? [t(now.why!)] : []));
    const go = now.needs ? this.link(t('Switch|to another view'), () => this.go(id, now.needs!)) : now.place ? this.link(t('Place it|on the map'), () => {
      if (this.few.matches) this.open(false);
      this.host.place();
    }) : now.fetch ? this.link(t('Fetch them'), () => {
      if (this.few.matches) this.open(false);
      this.host.place();                                        // House settings ▸ Place on map, then its button
      const b = document.querySelector<HTMLButtonElement>('[data-neighbours=fetch]');
      b?.scrollIntoView({ block: 'center' });
      b?.focus({ preventScroll: true });
    }) : null;
    if (go) {
      if (now.place) go.dataset.around = 'place';
      if (now.fetch) go.dataset.around = 'fetch';
      go.setAttribute('aria-label', `${go.textContent}: ${control.getAttribute('aria-label') ?? control.textContent!.trim()}`);
      why.append(' · ', go);
      if (held) go.focus({ preventScroll: true });
    }
  }

  private link(text: string, run: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'link';
    b.textContent = text;
    b.onclick = run;
    return b;
  }

  /** Switch: to where the row works. It changes nothing else; a drawing under way is not ended. */
  private go(id: ShowRow, needs: Needs): void {
    const { ed, busy } = this.host;
    if (busy()) return ed.toast(t('Finish or cancel what you are drawing first'));
    goAndRun(this.host, needs, () => undefined);
    this.sync();
    const { control, el } = this.rows.get(id)!;
    if (!this.row(id).why) control.focus({ preventScroll: true });
    else el.querySelector<HTMLElement>('.why button')?.focus({ preventScroll: true });
  }

  /** On a phone the stack is Show and Studies; the rest stands at the foot of the list. The same buttons, moved. */
  private stand(): void {
    const foot = one('#show-foot'), stack = one('#display-options'), few = this.few.matches;
    const [steps, views, walk] = ['#camera-steps', '#views-button', '#walk'].map((s) => document.querySelector<HTMLElement>(s));
    if (few) foot.append(...[views, walk, steps].filter((e) => !!e));
    else { stack.append(...[views, walk].filter((e) => !!e)); stack.prepend(steps!); }
  }

  // --- keys --------------------------------------------------------------------------------------

  /** What the keyboard can stand on, from the top. */
  private stops(): HTMLElement[] {
    return [...this.list.querySelectorAll<HTMLElement>('button, summary, input, select')].filter((e) => !(e as HTMLButtonElement).disabled && e.tabIndex >= 0 && e.getClientRects().length > 0);
  }
  private key(e: KeyboardEvent): void {
    const at = e.target as HTMLElement;
    if (at.closest('dialog')) return;                         // the map service's question
    if (e.code === 'Space') return e.stopPropagation();       // it presses the row, and does not pan
    const step = ({ ArrowDown: 1, ArrowUp: -1 } as Record<string, number>)[e.key];
    if (!step || e.ctrlKey || e.metaKey || e.altKey || at.matches('select, input:not([type=checkbox])')) return;
    e.preventDefault();
    e.stopPropagation();
    const stops = this.stops();
    stops[Math.min(stops.length - 1, Math.max(0, stops.indexOf(at) + step))]?.focus();
  }
  /** Escape closes the list, after what is nearer: a dialog, a menu, a field being typed in, a wall being drawn. */
  private escape(e: KeyboardEvent): void {
    if (e.key !== 'Escape' || !this.isOpen || e.defaultPrevented || document.querySelector('dialog[open], #find')) return;
    if ([...document.querySelectorAll('.menu:not([hidden], #extra-tools)')].some((m) => m.getClientRects().length)) return;
    const at = e.target as HTMLElement, own = this.list.contains(at) || this.button.contains(at);
    if (!own && (this.host.busy() || at.matches?.('input, select, textarea, [contenteditable]'))) return;
    e.preventDefault();
    e.stopPropagation();
    this.open(false);
  }
}

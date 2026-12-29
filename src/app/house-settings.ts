// The House settings window (#868): what is set once for the whole house, its plot and its ground, in a dialog over the
// drawing: eight categories at the left and one page at the right; on a phone the whole screen, the list first and then
// a page with Back. The sections are the ones the House tab had (house-settings-page.ts); each change is made at once and
// is one undo step. Nothing is built or listened to while the window is closed.
import { reveal } from './command-panels.ts';
import { goAndRun, type Going } from './command-go.ts';
import { focusKey, keepFocus, watchFocus } from './controls.ts';
import { giveBack, pageOf, startAtBuilding } from './house-settings-page.ts';
import { CATEGORIES, categoryOf, type CategoryId } from './house-settings-places.ts';
import { settingsSearch, type SettingsSearch } from './house-settings-search.ts';
import { setHouseSettingsWays } from './house-settings-ways.ts';
import { t } from './i18n.ts';
import { PHONE } from './panel-layout.ts';
import { fieldKeys, h } from './panel.ts';

interface Shown {
  dialog: HTMLDialogElement;
  page: HTMLElement;
  title: HTMLElement;
  tabs: HTMLElement;
  search: SettingsSearch;
  category: CategoryId;
  /** the element that had the keyboard when it was opened */
  opener: HTMLElement | null;
  end: () => void;
}

export function mountHouseSettings(to: Going): void {
  const { ed } = to, phone = matchMedia(PHONE);
  let win: Shown | null = null;

  // --- the page: drawn again after an edit with everything in it left as it was --------------------------------
  const typed = new Set<HTMLInputElement | HTMLTextAreaElement>();       // fields with something in them that is not taken yet
  let pressed = false, waiting = false, drawing = false, last: (() => HTMLElement | null) | null = null;
  const look = () => `${ed.alternative ?? ''}|${ed.designs?.buildings.join() ?? ''}`;
  let looked = '';

  /** Finds a control again after the page has been drawn: by its key, else by its words and its place among those alike. */
  function again(el: Element | null): (() => HTMLElement | null) | null {
    if (!el || !win?.page.contains(el)) return null;
    const key = focusKey(el), said = el.textContent;
    if (key) return () => win?.page.querySelector<HTMLElement>(key) ?? null;
    const alike = () => [...win?.page.querySelectorAll<HTMLElement>(el.localName) ?? []].filter((x) => x.textContent === said), at = alike().indexOf(el as HTMLElement);
    return () => alike()[at] ?? null;
  }

  function draw(): void {
    if (!win) return;
    if (!ed.doc) return close(false);
    if (ed.soon(draw)) return;
    if (pressed) { waiting = true; return; }             // a click is under way: what it is on must still be there
    waiting = false;
    looked = look();
    const { page, category } = win, top = page.scrollTop, active = document.activeElement;
    const half = [...typed].filter((x) => x.isConnected).map((x) => ({ find: again(x), value: x.value }));
    const folds = [...page.querySelectorAll('details')].map((d) => ({ d, same: foldKey(d) }));
    const focus = again(active), restore = keepFocus(page), caret = active instanceof HTMLInputElement && typed.has(active) ? active.selectionStart : null;
    giveBack(page);
    for (const x of typed) x.onchange = null;            // the browser tells of a change when the field goes: it is not taken yet
    drawing = true;
    try { page.replaceChildren(...content(category)); } finally { drawing = false; }
    for (const d of page.querySelectorAll('details')) { const was = folds.find((f) => f.same === foldKey(d)); if (was && was.d.open !== d.open) d.open = was.d.open; }
    typed.clear();
    for (const x of half) { const input = x.find?.() as HTMLInputElement | null | undefined; if (input) keepTyped(input, x.value); }
    restore();
    if (active && !active.isConnected && document.activeElement === document.body) (focus?.() ?? win.title).focus({ preventScroll: true });
    const now = document.activeElement;
    if (caret !== null && now instanceof HTMLInputElement && now.type === 'text') now.setSelectionRange(caret, caret);
    page.scrollTop = top;
  }

  /** Something half typed goes back into the new field, and is taken when the field is left: the browser tells only of what is typed after this. */
  function keepTyped(input: HTMLInputElement, value: string): void {
    input.value = value;
    typed.add(input);
    let told = false;
    input.addEventListener('change', () => { told = true; }, { once: true });
    input.addEventListener('blur', () => { if (!told && !drawing && input.isConnected && typed.has(input)) input.dispatchEvent(new Event('change', { bubbles: true })); });
  }

  function content(category: CategoryId): HTMLElement[] {
    const parts = pageOf(ed, category, draw);
    if (ed.alternative === null) return parts;
    // looked at, not edited (#388): everything is grey, with why
    for (const p of parts) for (const c of p.querySelectorAll<HTMLInputElement>('input, select, textarea, button')) c.disabled = true;
    const back = h('button', { type: 'button', 'data-act': 'leave-alternative' }, t('Back to the house')) as HTMLButtonElement;
    back.onclick = () => ed.leaveAlternative();
    return [h('div', { class: 'settings-why', role: 'note' }, h('p', {}, t('You are looking at “{name}”. Go back to the house to change it.', { name: ed.alternative })), back), ...parts];
  }

  // --- the window ------------------------------------------------------------------------------------------------
  function choose(category: CategoryId, page = true): void {
    if (!win) return;
    const name = t(CATEGORIES.find((c) => c.id === category)!.name);
    win.search.clear();
    if (win.category !== category || !win.page.childElementCount) {
      win.category = category;
      typed.clear();
      draw();
      win.page.scrollTop = 0;
    }
    win.title.textContent = name;
    win.dialog.classList.toggle('on-page', page);
    for (const b of win.tabs.querySelectorAll<HTMLButtonElement>('button')) {
      const on = b.dataset.category === category;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
  }
  const tab = () => win!.tabs.querySelector<HTMLElement>('[aria-selected=true]')!;

  function show(category: CategoryId, opener: HTMLElement | null): void {
    const page = h('div', { class: 'settings-page', tabindex: '-1' }), title = h('h3', { id: 'house-settings-page', tabindex: '-1' });
    const back = h('button', { type: 'button', class: 'settings-back' }, `‹ ${t('Back')}`) as HTMLButtonElement;
    const shut = h('button', { type: 'button', class: 'settings-close', title: t('Close'), 'aria-label': t('Close') }, '✕') as HTMLButtonElement;
    const tabs = h('div', { class: 'settings-tabs', role: 'tablist', 'aria-orientation': 'vertical', 'aria-label': t('House settings') }, ...CATEGORIES.map((c) => {
      const b = h('button', { type: 'button', role: 'tab', 'data-category': c.id, 'aria-controls': 'house-settings-panel' }, t(c.name)) as HTMLButtonElement;
      b.onclick = () => { choose(c.id); (phone.matches ? win!.title : b).focus({ preventScroll: true }); };
      return b;
    }));
    const search = settingsSearch({
      changed: (on) => dialog.classList.toggle('searching', on),
      go: (section, field) => { open(section, field); },
      leave: () => close(),
    });
    const dialog: HTMLDialogElement = h('dialog', { id: 'house-settings', 'aria-labelledby': 'house-settings-title' },
      h('header', {}, back, h('h2', { id: 'house-settings-title' }, t('House settings')), search.input, shut), tabs,
      h('div', { id: 'house-settings-panel', class: 'settings-main', role: 'tabpanel', 'aria-labelledby': 'house-settings-page' }, title, page), search.out) as HTMLDialogElement;
    back.onclick = () => { win!.dialog.classList.remove('on-page'); tab().focus(); };
    shut.onclick = () => close();
    dialog.oncancel = (e) => { if (e.target === dialog) { e.preventDefault(); close(); } };
    // a press outside the window closes it, one that began in a field does not
    dialog.addEventListener('pointerdown', (e) => { if (e.target === dialog) { e.preventDefault(); close(); } });
    tabs.addEventListener('keydown', (e) => {
      const all = [...tabs.querySelectorAll<HTMLButtonElement>('button')], i = all.indexOf(e.target as HTMLButtonElement);
      const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
      if (next === undefined || i < 0) return;
      e.preventDefault();
      const b = all[(next + all.length) % all.length]!;
      b.focus();
      if (!phone.matches) choose(b.dataset.category as CategoryId);
    });
    watchFocus(page);
    fieldKeys(page, true);
    page.addEventListener('input', (e) => { if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) typed.add(e.target); });
    page.addEventListener('change', (e) => { if (drawing) e.stopImmediatePropagation(); else typed.delete(e.target as HTMLInputElement); }, true);
    page.addEventListener('focusin', (e) => { last = again(e.target as Element); });
    // the editor's own keys stay out, but for saving
    dialog.addEventListener('keydown', (e) => {      // Escape empties the search first, wherever the keyboard is in what it found
      if (e.key !== 'Escape' || e.isComposing || !search.input.value || !(e.target === search.input || search.out.contains(e.target as Node))) return;
      e.preventDefault();
      search.clear();
      search.input.focus();
    });
    dialog.addEventListener('keydown', (e) => { if (!((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) e.stopPropagation(); });
    dialog.addEventListener('keyup', (e) => e.stopPropagation());

    const onTop = () => [...document.querySelectorAll('dialog[open]')].at(-1) === dialog;
    // Undo and Redo, wherever the keyboard is in the window; a field with something half typed keeps its own
    const undo = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (!onTop() || ((e.ctrlKey || e.metaKey) && k === 's')) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (k === 'z' || k === 'y')) {
        if (typed.has(e.target as HTMLInputElement) || (e.target === search.input && search.input.value)) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (k === 'y' || e.shiftKey) ed.redo(); else ed.undo();
      } else if (!dialog.contains(e.target as Node)) e.stopImmediatePropagation();      // the page under it, when nothing here has the focus
    };
    const press = () => { pressed = true; };
    const release = () => setTimeout(() => { pressed = false; if (waiting) draw(); });       // after the click
    // a question or a window over this one gives the keyboard back, also when the page was drawn meanwhile
    const closed = (e: Event) => { if (e.target !== dialog) setTimeout(() => { if (win && onTop() && document.activeElement === document.body) (last?.() ?? win.title).focus({ preventScroll: true }); }); };
    const news = (what: string) => { if (what === 'doc' || (what === 'model' ? BUILT.has(win!.category) : look() !== looked)) ed.whenChanged(draw); };
    window.addEventListener('keydown', undo, true);
    page.addEventListener('pointerdown', press, true);
    page.addEventListener('click', () => { pressed = false; }, true);      // it has found its button: what that does is shown at once
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    document.addEventListener('close', closed, true);
    ed.on(news);
    const toast = document.getElementById('toast')!, home = document.createComment('toast');
    toast.replaceWith(home);
    dialog.append(toast);                                  // a message is read over the window, not under it
    document.body.append(dialog);
    win = { dialog, page, title, tabs, search, category, opener, end: () => {
      window.removeEventListener('keydown', undo, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      document.removeEventListener('close', closed, true);
      ed.off(news);
      home.replaceWith(toast);
    } };
    dialog.onclose = () => { if (win?.dialog === dialog) close(); };
    dialog.showModal();
  }

  /** `back`: the keyboard goes back to where it was; not when the drawing takes over. */
  function close(back = true): void {
    if (!win) return;
    const was = win, active = document.activeElement;
    if (active instanceof HTMLElement && was.page.contains(active)) active.blur();       // what is typed is taken
    if (win !== was) return;
    win = null;
    typed.clear();
    pressed = waiting = false;
    was.end();
    giveBack(was.page);
    was.dialog.close();
    was.dialog.remove();
    if (!back) return;
    const seen = (el: HTMLElement | null) => (el?.isConnected && el.getClientRects().length ? el : null);
    (seen(was.opener) ?? seen(document.querySelector<HTMLElement>('#properties [data-act=house-settings]')) ?? document.getElementById('settings-button'))?.focus({ preventScroll: true });
  }

  function open(section?: string, field?: string): boolean {
    if (!ed.doc) return false;
    const category = section ? categoryOf(section) : undefined, active = document.activeElement;
    if (!win) startAtBuilding(ed);
    if (!win) show(category ?? 'general', active instanceof HTMLElement && active !== document.body ? active : null);
    choose(category ?? win!.category, !!category);
    for (const s of win!.page.querySelectorAll('.settings-hit')) s.classList.remove('settings-hit');
    if (!section) { (phone.matches ? tab() : win!.search.input).focus(); return true; }
    const find = () => win?.page.querySelector<HTMLElement>(`[data-settings="${section}"]:not([hidden])`) ?? null, at = find();
    if (!at) { win!.title.focus(); return false; }
    if (at.offsetHeight < win!.page.clientHeight / 2 && win!.page.childElementCount > 1) at.classList.add('settings-hit');       // which of several it is
    const one = field ? at.querySelector<HTMLElement>(field) : null;       // its foundation may have another kind of field
    if (one && !one.matches(':disabled')) { reveal(() => win?.page.querySelector<HTMLElement>(field!) ?? null); return true; }
    reveal(find, FOCUS[section] ?? 'input:enabled, select:enabled, button:enabled');
    if (!at.contains(document.activeElement)) at.focus({ preventScroll: true });       // it has nothing to press, or all of it is grey
    return true;
  }

  setHouseSettingsWays({
    open,
    leave: () => close(false),
    hold: () => {
      if (!win) return () => {};
      const { category, opener, page } = win, top = page.scrollTop, at = last, paged = win.dialog.classList.contains('on-page');
      close(false);
      return () => {
        if (win || !ed.doc) return;
        show(category, opener);
        choose(category, paged);
        win!.page.scrollTop = top;
        at?.()?.focus({ preventScroll: true });
      };
    },
    plot: (run) => { close(false); goAndRun(to, { level: 'site' }, run); },
  });
}

/** The pages that show what is worked out from the built house, which follows an edit a moment later. */
const BUILT = new Set<CategoryId>(['plot', 'ground', 'rules', 'ha']);

/** What makes a fold the same one after the page has been drawn again: its marks, else its words. */
const foldKey = (d: HTMLElement): string => d.getAttributeNames().filter((n) => n.startsWith('data-')).map((n) => `${n}=${d.getAttribute(n)}`).join() || d.querySelector('summary')?.textContent || '';

/** Where the keyboard goes in a section, when it is not to its first control. */
const FOCUS: Record<string, string> = {
  'place-on-map': '#hs-site-latitude:enabled',
  'fetch-neighbours': '[data-neighbours=fetch]:enabled',
  'plot:ground': '#terrain-fall:enabled',
};

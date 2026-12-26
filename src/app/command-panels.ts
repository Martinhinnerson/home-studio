// The Ctrl/⌘+K box's rows for what lives inside a panel, a pop-up or a tool's options (#750): the Realistic card,
// Saved views, the light levels and coverage of the Devices tool, and the House tab's sections. Each opens the place
// and presses or focuses the control that is there; nothing is done a second way. Names to search by: command-list.ts.
import type { AddCommand, CommandDeps } from './command-list.ts';
import { openFind } from './find.ts';
import { coverageView } from './coverage-overlay.ts';
import { lightingView } from './lighting-overlay.ts';
import { viewsOf } from '../core/views.ts';
import type { Needs } from './command-go.ts';
import { msg, t } from './i18n.ts';

const one = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s);

/** Into the middle of the list it is in, or at its top when it is long. Only that list moves: scrollIntoView would push the panel's own head away too. */
function bring(el: HTMLElement): void {
  let list = el.parentElement;
  while (list && !(/auto|scroll/.test(getComputedStyle(list).overflowY) && list.scrollHeight > list.clientHeight)) list = list.parentElement;
  if (!list) return;
  const r = el.getBoundingClientRect(), l = list.getBoundingClientRect();
  list.scrollTop += r.height > 300 ? r.top - l.top - 8 : (r.top + r.bottom - l.top - l.bottom) / 2;
}

/** Show an element and put the keyboard on it: every fold round it is opened first (by a click, so it stays open, #416). */
export function reveal(find: () => HTMLElement | null, focus?: string): boolean {
  for (let el = find(), n = 0; el && n < 4; el = find(), n++) {
    const fold = el instanceof HTMLDetailsElement && !el.open ? el : el.parentElement?.closest<HTMLDetailsElement>('details:not([open])');
    if (!fold) break;
    fold.querySelector<HTMLElement>(':scope > summary')?.click();
    if (!fold.open) fold.open = true;
  }
  const show = (el: HTMLElement) => {
    const at = (focus ? el.querySelector<HTMLElement>(focus) : null)
      ?? (el.matches('input, select, button') ? el : el.querySelector<HTMLElement>(':scope > summary') ?? el.querySelector<HTMLElement>('button, input, select'));
    at?.focus({ preventScroll: true });
    bring(el.offsetHeight > 300 && at ? at : el);
  };
  const el = find();
  if (!el) return false;
  show(el);
  // some sections are drawn again once they have opened (Check the layout), which takes the keyboard out of them
  setTimeout(() => { const now = find(); if (now && document.activeElement === document.body) show(now); }, 60);
  return true;
}

/** The House tab's sections: what to show, and where the keyboard goes in it. `find` gives nothing where the house has none. */
const at = (s: string) => () => one(`#properties ${s}`);
/** The nearest section or fold round a control. */
const round = (s: string) => () => one(`#properties ${s}`)?.closest<HTMLElement>('section, details') ?? null;
const titled = (title: string) => () => [...document.querySelectorAll<HTMLElement>('#properties h4, #properties summary')].find((e) => e.textContent!.trim().startsWith(t(title)))?.parentElement ?? null;
export const SECTIONS: { id: string; label: string; level: 'floor' | 'site'; find: () => HTMLElement | null; focus?: string }[] = [
  { id: 'rename-house', label: msg('Name of the house'), level: 'floor', find: at('#hs-house-name') },
  { id: 'add-floor', label: msg('Add a floor above'), level: 'floor', find: round('[data-floor-above]') },
  { id: 'place-on-map', label: msg('Place on map'), level: 'floor', find: at('[data-house-more=place]'), focus: '#hs-site-latitude' },
  { id: 'usual-sizes', label: msg('Usual sizes'), level: 'floor', find: at('[data-house-more=defaults]') },
  { id: 'floor-sizes', label: msg('Sizes on this floor'), level: 'floor', find: at('[data-house-more=floor-sizes]'), focus: 'input' },
  { id: 'floor-settings', label: msg('Settings for this floor'), level: 'floor', find: at('[data-house-more=floor]') },
  { id: 'floor-buildup', label: msg('Floor build-up'), level: 'floor', find: at('[data-buildup]') },
  { id: 'plot-ground', label: msg('Plot and ground'), level: 'floor', find: at('[data-house-more=site]'), focus: 'input' },
  { id: 'house-language', label: msg('Language of the house file'), level: 'floor', find: at('[data-house-more=language]'), focus: 'select' },
  { id: 'measured', label: msg('Where the measurements come from'), level: 'floor', find: titled('Where the measurements come from') },
  { id: 'check-layout', label: msg('Check the layout'), level: 'floor', find: at('.layout-check') },
  { id: 'collections', label: msg('Collections'), level: 'floor', find: at('.collections') },
  { id: 'components', label: msg('Components & styles'), level: 'floor', find: at('[data-house-more=components]') },
  { id: 'circuits', label: msg('Circuits'), level: 'floor', find: at('.circuits') },
  { id: 'foundation', label: msg('Foundation'), level: 'floor', find: at('.foundation') },
  { id: 'sit-on-ground', label: msg('Building and ground'), level: 'floor', find: round('[data-settle]') },
  { id: 'houses', label: msg('Houses on the plot'), level: 'site', find: at('.houses-list') },
  { id: 'plot:line', label: msg('Property line'), level: 'site', find: round('[data-parcel-act]') },
  { id: 'plot:limits', label: msg('Limits on what may be built'), level: 'site', find: at('.site-limits') },
  { id: 'plot:ground', label: msg('Slope of the plot'), level: 'site', find: at('.terrain-ground'), focus: '#terrain-fall' },
];

export function panelCommands(deps: CommandDeps, add: AddCommand): void {
  const { ed } = deps;
  const none = (): false => { ed.toast(t('This house has nothing to show there yet.')); return false; };

  // --- the House tab ---
  const section = (find: () => HTMLElement | null, focus?: string) => () => {
    one('#panel-tabs [data-tab=house]')!.click();
    return reveal(find, focus) || none();
  };
  for (const s of SECTIONS) add(s.id, t('House'), t(s.label), section(s.find, s.focus), { needs: { level: s.level } });
  add('worth-a-look', t('House'), t('Worth a look'), () => {
    one('#panel-tabs [data-tab=house]')!.click();
    if (!reveal(at('.house-checks:not([hidden])'))) ed.toast(t('Nothing is worth a look, as the house was last saved.'));
  }, { needs: { level: 'floor' } });

  // --- studies on the plan: their switches are among the Devices tool's options ---
  for (const [id, label, view] of [['light-levels', msg('Light levels'), lightingView(ed)], ['coverage', msg('Sensor coverage'), coverageView(ed)]] as const) {
    add(id, t('View'), t('Show or hide: {name}', { name: t(label) }), (went) => {
      const seen = !went && view.on && deps.tool() === 'devices';
      if (deps.tool() !== 'devices') deps.setTool('devices');
      if (deps.tool() !== 'devices') return false;
      view.set(!seen);
    }, { needs: { level: 'floor', view: 'plan' }, words: t(label) });
  }

  // --- the Realistic card ---
  const card = (find: string, act: (el: HTMLElement) => unknown) => () => {
    if (!one('#realistic-bar')) one('#realistic')!.click();
    const el = one(`#realistic-bar ${find}`);
    return el ? act(el) : false;                           // too small a screen or too weak a device: it has said so
  };
  const three: Needs = { view: 'floor' };
  const show = (find: string) => card(find, () => reveal(() => one(`#realistic-bar ${find}`)));
  add('sun-date', t('View'), t('Date and time of the sun'), show('[data-real=date]'), { needs: three });
  for (const [value, name] of [['clear', t('Clear')], ['cloudy', t('Cloudy')], ['rain', t('Rain')], ['snow', t('Snow')]] as const) {
    add(`weather:${value}`, t('View'), t('Weather: {name}', { name }), card('[data-real=weather]', (el) => {
      const season = one<HTMLSelectElement>('#realistic-bar [data-real=season]')!;       // a season has a sky of its own
      if (season.value !== 'off') { season.value = 'off'; season.dispatchEvent(new Event('change')); }
      (el as HTMLSelectElement).value = value;
      el.dispatchEvent(new Event('change'));
    }), { needs: three });
  }
  add('season', t('View'), t('Season'), show('[data-real=season]'), { needs: three });
  for (const [mode, name] of [['on', t('All on')], ['off', t('All off')], ['time', t('By time')]] as const) {
    add(`lamps:${mode}`, t('View'), t('Lamps: {name}', { name }), card(`[data-real=lamps-${mode}]`, (el) => el.click()), { needs: three });
  }
  // the Around menu (#743), where the house's place on the map is asked for too
  add('map', t('View'), t('Map and neighbours'), () => reveal(() => one('#around-menu'), 'select:not(:disabled), button'), { needs: one('#around-menu')?.hidden ? three : {} });
  add('sun-hours', t('View'), t('Direct sun by window'), show('[data-real=sun]'), { needs: three });

  // --- Saved views ---
  const film = (sel: string, press: boolean) => () => {
    if (one('#views-menu')?.hidden !== false) one('#views-button')!.click();
    const b = one<HTMLButtonElement>(sel);
    if (!b) return false;
    if (press && !b.disabled) b.click(); else b.focus();
  };
  let views = 0;
  try { views = viewsOf(ed.raw?.views).length; } catch { /* a views list with a mistake: the panel says so */ }
  add('save-view', t('View'), t('Save current view'), film('#views-add', true));
  add('tour', t('View'), t('Play tour'), film('#film-play', true), { reason: views < 2 ? t('Save two views to make a tour.') : '' });
  add('turntable', t('View'), t('Turntable'), film('#film-turn', true));
  add('video', t('View'), t('Record video'), film('#film-record', false));

  // --- lists and menus of their own ---
  add('plan-layers', t('Layers'), t('Layers'), () => {
    const list = one<HTMLDetailsElement>('#plan-layers')!, more = one('#display-toggle');
    if (!list.getClientRects().length) more?.click();      // a phone keeps the view's buttons behind one
    list.open = true;
    list.querySelector('summary')!.focus();
  }, { needs: { view: 'plan', drawn: true } });
  for (const radio of document.querySelectorAll<HTMLInputElement>('#plan-layers input[data-active]')) {
    const layer = radio.dataset.active!;
    add(`pick:${layer}`, t('Layers'), radio.getAttribute('aria-label')!, () => one(`#plan-layers input[data-active="${layer}"]`)!.click(), { needs: { level: 'floor', view: 'plan', drawn: true } });
  }
  const split = one<HTMLButtonElement>('#split-view');
  if (split) add('split', t('View'), split.querySelector('.txt')?.textContent?.trim() || split.getAttribute('aria-label') || split.title, () => split.click(),
    { reason: split.hidden || split.disabled ? t('Needs a wider window') : '' });
  const steps = one('#undo-list-button');
  if (steps) add('undo-history', t('Edit'), t('Undo history'), () => {
    if (steps.getClientRects().length) return steps.click();
    one('#undo')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));      // a phone has no arrow
  }, { reason: ed.history.canUndo || ed.history.canRedo ? '' : t('Nothing to undo') });
  add('settings', t('Settings'), t('Settings'), () => { if (one('#settings-menu')!.hidden) one('#settings-button')!.click(); });
  add('search', t('Help'), t('All commands'), () => { openFind('>'); });
}

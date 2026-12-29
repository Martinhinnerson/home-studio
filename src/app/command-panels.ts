// The Ctrl/⌘+K box's rows for what lives inside a panel, a pop-up or a tool's options (#750): the light in Show,
// Saved views, the Studies list's rows, and the House tab's sections. Each opens the place
// and presses or focuses the control that is there; nothing is done a second way. Names to search by: command-list.ts.
import type { AddCommand, CommandDeps } from './command-list.ts';
import { startLineUp } from './align-map.ts';
import { openFind } from './find.ts';
import { studiesOf } from './studies.ts';
import { viewsOf } from '../core/views.ts';
import { goAndRun, type Going, type Needs } from './command-go.ts';
import { checkHouse, openRules } from './house-check.ts';
import { openShow, rowReason } from './show-list.ts';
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
  // some sections are drawn again once they have opened (Check the house), which takes the keyboard out of them
  setTimeout(() => { const now = find(); if (now && document.activeElement === document.body) show(now); }, 60);
  return true;
}

/** The House tab's sections: what to show, and where the keyboard goes in it. `find` gives nothing where the house has none. */
const at = (s: string) => () => one(`#properties ${s}`);
/** The nearest section or fold round a control. */
const round = (s: string) => () => one(`#properties ${s}`)?.closest<HTMLElement>('section, details') ?? null;
export const SECTIONS: { id: string; label: string; level?: 'floor' | 'site'; find: () => HTMLElement | null; focus?: string }[] = [
  { id: 'rename-house', label: msg('Name of the house'), level: 'floor', find: at('#hs-house-name') },
  { id: 'add-floor', label: msg('Add a floor above'), level: 'floor', find: round('[data-floor-above]') },
  { id: 'place-on-map', label: msg('Place on map'), find: at('[data-house-more=place]'), focus: '#hs-site-latitude' },
  { id: 'fetch-neighbours', label: msg('Fetch neighbouring houses…'), level: 'floor', find: at('[data-house-more=place]'), focus: '[data-neighbours=fetch]:enabled' },   // grey until the house has a place: then the section's heading
  { id: 'areas', label: msg('Areas|house'), find: at('[data-house-more=areas]') },
  { id: 'usual-sizes', label: msg('Usual sizes'), find: at('[data-house-more=defaults]') },
  { id: 'floor-sizes', label: msg('Sizes on this floor'), level: 'floor', find: at('[data-house-more=floor-sizes]'), focus: 'input' },
  { id: 'floor-settings', label: msg('Settings for this floor'), level: 'floor', find: at('[data-house-more=floor]') },
  { id: 'corner-boards', label: msg('Corner boards'), level: 'floor', find: at('[data-house-more=corner-boards]'), focus: 'select' },
  { id: 'floor-buildup', label: msg('Floor build-up'), level: 'floor', find: at('[data-buildup]') },
  { id: 'plot-ground', label: msg('Plot and ground'), find: at('[data-house-more=site]'), focus: 'input' },
  { id: 'house-language', label: msg('Language of the house file'), find: at('[data-house-more=language]'), focus: 'select' },
  { id: 'measured', label: msg('Where the measurements come from'), find: at('[data-history=house-sources]') },
  { id: 'check-house', label: msg('Check the house'), find: at('.house-check'), focus: '[data-act=check-house]' },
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

/** The House tab at one of its sections, from any level. */
export function openSection(to: Going, id: string): void {
  const s = SECTIONS.find((x) => x.id === id);
  goAndRun(to, { level: s?.level ?? 'floor' }, () => {
    one('#panel-tabs [data-tab=house]')!.click();
    if (!reveal(s?.find ?? at('.house-check'), s?.focus)) to.ed.toast(t('This house has nothing to show there yet.'));
  });
}

export function panelCommands(deps: CommandDeps, add: AddCommand): void {
  const { ed } = deps;
  const none = (): false => { ed.toast(t('This house has nothing to show there yet.')); return false; };

  // --- the House tab ---
  const section = (find: () => HTMLElement | null, focus?: string) => () => {
    one('#panel-tabs [data-tab=house]')!.click();
    return reveal(find, focus) || none();
  };
  for (const s of SECTIONS) add(s.id, t('House'), t(s.label), s.id === 'check-house' ? () => { if (ed.lookOnly()) return false; const ok = section(s.find, s.focus)(); void checkHouse(ed); return ok; } : section(s.find, s.focus), { needs: s.level ? { level: s.level } : {} });
  add('design-rules', t('House'), t('Design rules…'), () => openRules(ed), { reason: ed.doc ? '' : t('Open a house first.') });

  // --- studies (#756): the Studies list's own rows ---
  const studies = studiesOf(ed), noHouse = ed.doc ? '' : t('Open a house first.');
  if (studies) {
    add('studies', t('View'), t('Studies'), () => studies.show(true), { reason: noHouse });
    for (const s of studies.list) if (s.view) add(s.command, t('View'), t('Show or hide: {name}', { name: s.name }), () => studies.press(s.id), { reason: noHouse, words: s.name });
  }

  // --- the light's choices in Show ---
  const card = (find: string, act: (el: HTMLElement) => unknown) => () => {
    const no = rowReason('realistic');                    // too small a screen or too weak a device
    if (no) { ed.toast(`${no}.`); return false; }
    if (!one('#realistic-bar')) one('#realistic')!.click();
    const el = one(`#realistic-bar ${find}`);
    return el ? act(el) : false;
  };
  const three: Needs = { view: 'floor' };
  const show = (find: string) => card(find, () => { openShow(); return reveal(() => one(`#realistic-bar ${find}`)); });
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
  // Around it in Show (#743), where the house's place on the map is asked for too
  add('map', t('View'), t('Map and neighbours'), () => { openShow(); return reveal(() => one('#around-menu'), 'input:not(:disabled), button'); }, { needs: ed.vp.mode === 'plan' && !ed.vp.site ? three : {} });

  add('line-up', t('House'), t('Line up with the map'), () => startLineUp(ed), { reason: noHouse });      // it goes where it needs to, or to Place on the map first (#763)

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

  // the Paint tool with its Ceilings on (#892)
  add('paint-ceiling', t('Tools'), t('Paint a ceiling'), () => {
    if (ed.alternative) return void ed.lookOnly();
    one('#tools [data-tool=paint]')!.click();
    const on = one<HTMLInputElement>('#paint-ceiling');
    if (!on) return false;
    if (!on.checked) on.click();
    ed.toast(t('Choose a material, then click a room to paint its ceiling.'));
  }, { needs: { level: 'floor' }, reason: noHouse });

  // --- lists and menus of their own ---
  add('plan-layers', t('Layers'), t('Layers'), () => {
    const list = one<HTMLDetailsElement>('#plan-layers')!;
    openShow();
    list.open = true;
    list.querySelector('summary')!.focus();
    list.scrollIntoView({ block: 'nearest' });
  }, { needs: { view: 'plan', drawn: true } });
  for (const radio of document.querySelectorAll<HTMLInputElement>('#plan-layers input[data-active]')) {
    const layer = radio.dataset.active!;
    add(`pick:${layer}`, t('Layers'), radio.getAttribute('aria-label')!, () => one(`#plan-layers input[data-active="${layer}"]`)!.click(), { needs: { level: 'floor', view: 'plan', drawn: true } });
  }
  const split = one<HTMLButtonElement>('#split-view');
  if (split) add('split', t('View'), split.querySelector('.txt')?.textContent?.trim() || split.getAttribute('aria-label') || split.title, () => split.click(),
    { reason: split.hidden || split.disabled ? t('Needs a wider window') : '' });
  const steps = one('#undo-list-button')!;
  add('undo-history', t('Edit'), t('History'), () => {
    if (steps.getClientRects().length) return steps.click();
    one('#undo')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));      // a phone has it in the File menu
  }, { needs: {} });
  add('settings', t('Settings'), t('Settings'), () => { if (one('#settings-menu')!.hidden) one('#settings-button')!.click(); });
  add('search', t('Help'), t('All commands'), () => { openFind('>'); });
}

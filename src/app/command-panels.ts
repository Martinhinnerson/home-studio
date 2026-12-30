// The Ctrl/⌘+K box's rows for what lives inside a panel, a pop-up or a tool's options (#750): the light in Show,
// Saved views, the Studies list's rows, the sections of the House tab and the House settings window, and the lists in Contents (#868). Each opens the place
// and presses or focuses the control that is there; nothing is done a second way. Names to search by: command-list.ts.
import type { AddCommand, CommandDeps } from './command-list.ts';
import { startLineUp } from './align-map.ts';
import { followedRobots, startAlignRobot } from './align-robot-open.ts';
import { openFind } from './find.ts';
import { studiesOf } from './studies.ts';
import { onlyView } from './view-compare.ts';
import { viewsOf } from '../core/views.ts';
import type { Editor } from './editor.ts';
import { goAndRun, type Going, type Needs } from './command-go.ts';
import { openRules } from './house-check.ts';
import { FIELDS, fieldCommand, fieldName } from './house-settings-fields.ts';
import { whereIs } from './house-settings-places.ts';
import { openHouseSettings } from './house-settings-ways.ts';
import { contentsRow } from './navigator.ts';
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
      ?? (el.matches('input, select, button, [tabindex]') ? el : el.querySelector<HTMLElement>(':scope > summary') ?? el.querySelector<HTMLElement>('button, input, select'));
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

const at = (s: string) => () => one(`#properties ${s}`);
/** The nearest section or fold round a control. */
const round = (s: string) => () => one(`#properties ${s}`)?.closest<HTMLElement>('section, details') ?? null;
/** The sections of a house, wherever they are: house-settings-places.ts says which are in the House settings window, in
 *  Contents or in Studies; the others are in the House tab. In the tab and in Contents `find` gives what to show (nothing
 *  where the house has none) and `focus` where the keyboard goes in it; the window and Studies find their own. */
export const SECTIONS: { id: string; label: string; level?: 'floor' | 'site'; find?: () => HTMLElement | null; focus?: string }[] = [
  { id: 'rename-house', label: msg('Name of the house') },
  { id: 'add-floor', label: msg('Add a floor above'), level: 'floor', find: round('[data-floor-above]') },
  { id: 'place-on-map', label: msg('Place on map') },
  { id: 'home-building', label: msg('The building your home is in') },
  { id: 'fetch-neighbours', label: msg('Fetch neighbouring houses…') },
  { id: 'areas', label: msg('Areas|house') },
  { id: 'usual-sizes', label: msg('Usual sizes') },
  { id: 'this-floor', label: msg('This floor'), level: 'floor', find: at('[data-house-more=this-floor]'), focus: 'input' },
  { id: 'floor-sizes', label: msg('Sizes on this floor'), level: 'floor', find: at('[data-house-more=floor-sizes]'), focus: 'input' },
  { id: 'floor-settings', label: msg('Settings for this floor'), level: 'floor', find: at('[data-house-more=floor]') },
  { id: 'corner-boards', label: msg('Corner boards'), level: 'floor', find: at('[data-house-more=corner-boards]'), focus: 'select' },
  { id: 'floor-buildup', label: msg('Floor build-up'), level: 'floor', find: at('[data-buildup]') },
  { id: 'plot-ground', label: msg('Plot and garden level') },
  { id: 'house-language', label: msg('Language of the house file') },
  { id: 'measured', label: msg('Where the measurements come from') },
  { id: 'check-house', label: msg('Check the house') },
  { id: 'collections', label: msg('Collections'), find: at('[data-nav-list=collections]') },
  { id: 'components', label: msg('Components and styles') },
  { id: 'circuits', label: msg('Circuits'), find: at('[data-nav-list=circuits]') },
  { id: 'inventory', label: msg('Inventory'), find: at('[data-history=inventory-list]') },
  { id: 'ground-points', label: msg('Points and lines of the ground'), find: () => contentsRow('ground:site') },
  { id: 'foundation', label: msg('Foundation') },
  { id: 'sit-on-ground', label: msg('Building and ground') },
  { id: 'houses', label: msg('Houses on the plot'), level: 'site', find: at('.houses-list') },
  { id: 'kept-rules', label: msg('Kept rules') },
  { id: 'ha-links', label: msg('Links to Home Assistant') },
  { id: 'people', label: msg('Who is in which room') },
  { id: 'plot:line', label: msg('Property line') },
  { id: 'plot:limits', label: msg('Limits on what may be built') },
  { id: 'plot:ground', label: msg('Slope of the plot') },
];

const NONE = msg('This house has nothing to show there yet.');
/** Show one of the sections where it is; false where the house has none. The level is right already. */
function showSection(ed: Editor, id: string): unknown {
  const where = whereIs(id), s = SECTIONS.find((x) => x.id === id);
  if (where === 'studies') return studiesOf(ed)?.start(id);
  if (where && where !== 'contents') return openHouseSettings(id);
  one(`#panel-tabs [data-tab=${where ? 'tree' : 'house'}]`)!.click();
  return reveal(s?.find ?? (() => null), s?.focus);
}

/** One of the sections, from any level: in the House tab, the House settings window, Contents or Studies. */
export function openSection(to: Going, id: string): void {
  const show = () => { if (showSection(to.ed, id) === false) to.ed.toast(t(NONE)); }, s = SECTIONS.find((x) => x.id === id);
  if (whereIs(id)) show(); else goAndRun(to, { level: s?.level ?? 'floor' }, show);
}

export function panelCommands(deps: CommandDeps, add: AddCommand): void {
  const { ed } = deps;
  const none = (): false => { ed.toast(t(NONE)); return false; };

  // --- the sections of the house, wherever they are ---
  for (const s of SECTIONS) add(s.id, t('House'), t(s.label), () => { if (showSection(ed, s.id) === false) return none(); }, s.find ? { needs: s.level ? { level: s.level } : {} } : { reason: ed.doc ? '' : t('Open a house first.') });
  add('house-settings', t('House'), t('House settings'), () => openHouseSettings(), { reason: ed.doc ? '' : t('Open a house first.') });
  for (const f of FIELDS) add(fieldCommand(f), t('House'), fieldName(f), () => openHouseSettings(f.section, f.find) || none(), { words: f.words, reason: ed.doc ? '' : t('Open a house first.') });
  add('design-rules', t('House'), t('Design rules…'), () => openRules(ed), { reason: ed.doc ? '' : t('Open a house first.') });

  // --- studies (#756): the Studies list's own rows ---
  const studies = studiesOf(ed), noHouse = ed.doc ? '' : t('Open a house first.');
  if (studies) {
    add('studies', t('View'), t('Studies'), () => studies.show(true), { reason: noHouse });
    for (const s of studies.list) if (s.view && !SECTIONS.some((x) => x.id === s.command)) add(s.command, t('View'), t('Show or hide: {name}', { name: s.name }), () => studies.press(s.id), { reason: noHouse, words: s.name });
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

  add('align-robot', t('House'), t('Line up the robot\'s map'), () => startAlignRobot(ed), { words: t('mower vacuum robot map calibrate dock'), reason: noHouse || (followedRobots(ed).length ? '' : t('No mower or vacuum in this house says where it is yet.')) });   // #953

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
  // the photo of a saved view over the model (#934): at once when only one view has one, else its row is chosen in the panel
  add('compare-photo', t('View'), t('Compare with a photo'), () => {
    const id = onlyView(ed);
    if (id) return void document.dispatchEvent(new CustomEvent('saved-view-compare', { detail: id }));
    if (one('#views-menu')?.hidden !== false) one('#views-button')!.click();
    ed.toast(views ? t('Open ⋯ at a view to add a photo taken from there, or to compare with it.') : t('Save a view from where the photo was taken first, then add the photo under its ⋯.'));
  }, { reason: noHouse });
  add('turntable', t('View'), t('Turntable'), film('#film-turn', true));
  add('video', t('View'), t('Record video'), film('#film-record', false));

  // Paint's second colour (#1007), and the Paint tool with its Ceilings on (#892)
  const painting = (then: () => void): void => {
    if (ed.alternative) return void ed.lookOnly();
    if (deps.tool() !== 'paint') one('#tools [data-tool=paint]')!.click();
    void import('./paint-picker.ts').then(then, () => { /* the tool says so */ });      // the tool asked for it first, so it is there now
  };
  add('paint-swap', t('Tools'), t('Swap the two paint colours'), () => painting(() => one('#paint-swap')?.click()), { key: 'X', reason: noHouse });
  add('paint-ceiling', t('Tools'), t('Paint a ceiling'), () => {
    painting(() => {
      document.dispatchEvent(new Event('studio:paint-ceiling'));
      ed.toast(t('Choose a material, then click a room to paint its ceiling.'));
    });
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

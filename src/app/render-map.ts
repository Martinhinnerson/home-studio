// Render's "Surroundings" (#406): a map under the house, the neighbouring buildings and Christmas decorations (#648). All are choices of this
// browser, never of the house file. The map is off until it is switched on, and before the first tile is asked of
// a map service a short note says what that service learns; without that the viewer gets no `map` at all.
import type { House } from '../core/spec.ts';
import type { MountOptions } from '../viewer/contract.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';

export const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const KEY = 'home-studio:map', TILES_KEY = 'home-studio:map-tiles', NEIGHBOURS_KEY = 'home-studio:map-neighbours', OK_KEY = 'home-studio:map-agreed', CHRISTMAS_KEY = 'home-studio:christmas';

const read = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string | null) => {
  try { value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value); } catch { /* storage unavailable */ }
};

/** Why a tile address cannot be used, or null. */
export function tilesProblem(url: string): string | null {
  if (!/^https?:\/\/[^/\s]+\/?\S*$/.test(url)) return t('The tile address must start with https:// (or http://).');
  if (!['{z}', '{x}', '{y}'].every((p) => url.includes(p))) return t('The tile address needs {z}, {x} and {y}, such as {example}.', { z: '{z}', x: '{x}', y: '{y}', example: OSM_TILES });
  return null;
}
export const tileHost = (url: string): string => /^https?:\/\/([^/?#]+)/.exec(url)?.[1]!.replace(/\{s\}\./, '') ?? url;

/** What is stored, read once per page and kept here too, so a browser without storage still works. */
const choice = {
  map: read(KEY) === 'on',
  tiles: (() => { const v = read(TILES_KEY); return v && !tilesProblem(v) ? v : OSM_TILES; })(),
  neighbours: read(NEIGHBOURS_KEY) !== 'off',
  agreed: read(OK_KEY),
  christmas: read(CHRISTMAS_KEY) === 'on',
};
const mapOn = () => choice.map && choice.agreed === tileHost(choice.tiles);

/** The part of the viewer's mount options these choices make. No `map` key at all while the map is off. */
export function surroundingsOptions(house: House | undefined): { map?: { tiles: string; attribution: string }; neighbours?: false; decorations?: NonNullable<MountOptions['features']>['decorations'] } {
  return {
    ...(mapOn() && house?.site.geo && { map: { tiles: choice.tiles, attribution: '' } }),     // Render writes the credit itself
    ...(!choice.neighbours && { neighbours: false as const }),
    ...(choice.christmas && { decorations: { advent_stars: true, advent_candles: true, wreath: true, eave_lights: true } }),
  };
}
/** Changes when the view must be mounted again. */
export const surroundingsKey = (): string => `${mapOn() ? choice.tiles : ''}|${choice.neighbours}|${choice.christmas}`;

/** The map's credit, over the view: Render's panel would cover the viewer's own corner. */
export function mapCredit(house: House | undefined): HTMLElement | null {
  if (!surroundingsOptions(house).map) return null;
  const osm = /(^|\.)openstreetmap\.org$/.test(tileHost(choice.tiles));
  return h('div', { class: 'render-map-credit' }, osm
    ? h('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noreferrer' }, '© OpenStreetMap contributors')
    : t('Map: {host}', { host: tileHost(choice.tiles) }));
}

export interface SurroundingsHost {
  house: House | undefined;
  /** A choice changed: show the view again. */
  changed(): void;
  /** Go to House ▸ Place on map. */
  place(): void;
}

export function surroundingsSection(host: SurroundingsHost): HTMLElement {
  const placed = !!host.house?.site.geo;
  const el = h('section', { class: 'render-sec surroundings' }, h('h5', {}, t('Surroundings')));
  const check = (label: string, name: string, on: boolean, disabled = false) => {
    const input = h('input', { type: 'checkbox', role: 'switch', 'data-surround': name }) as HTMLInputElement;
    input.checked = on;
    input.disabled = disabled;
    el.append(h('label', { class: 'r' }, label, input));
    return input;
  };
  const map = check(t('Map'), 'map', placed && mapOn(), !placed);
  if (!placed) {
    const link = h('button', { type: 'button', class: 'link', 'data-surround': 'place' }, t('Place the house on the map'));
    link.onclick = () => host.place();
    el.append(h('p', { class: 'muted' }, t('A map needs to know where the house is.'), ' ', link));
  }
  if (host.house?.site.context) {
    const n = check(t('Neighbouring buildings'), 'neighbours', choice.neighbours);
    n.onchange = () => { choice.neighbours = n.checked; write(NEIGHBOURS_KEY, n.checked ? null : 'off'); host.changed(); };
  }
  const xmas = check(t('Christmas decorations'), 'christmas', choice.christmas);
  xmas.onchange = () => { choice.christmas = xmas.checked; write(CHRISTMAS_KEY, xmas.checked ? 'on' : null); host.changed(); };
  if (choice.christmas) el.append(h('p', { class: 'muted' }, t('Shown from outside, from the first Sunday of Advent into January: a wreath on the front door and, after dark, stars and candles in the windows and lights along the eaves.')));

  /** Say what the map service learns, once per service, before anything is asked of it. */
  const agree = (tiles: string, done: (yes: boolean) => void) => {
    if (choice.agreed === tileHost(tiles)) return done(true);
    const yes = h('button', { value: 'yes', class: 'primary', 'data-surround': 'agree' }, t('Turn on|map'));
    const no = h('button', { value: 'no' }, t('Cancel'));
    const dlg = h('dialog', { class: 'sheet-dialog map-note', 'aria-label': t('Show a map?') }, h('h3', {}, t('Show a map?')),
      h('p', {}, t('The map service ({host}) will see roughly where the house is, and your IP address.', { host: tileHost(tiles) })),
      h('form', { method: 'dialog' }, no, yes)) as HTMLDialogElement;
    dlg.onclose = () => {
      const ok = dlg.returnValue === 'yes';
      dlg.remove();
      if (ok) { choice.agreed = tileHost(tiles); write(OK_KEY, choice.agreed); }
      done(ok);
    };
    el.append(dlg);
    dlg.showModal();
  };
  const turn = (on: boolean) => { choice.map = on; write(KEY, on ? 'on' : null); map.checked = on; host.changed(); };
  map.onchange = () => {
    if (!map.checked) return turn(false);
    map.checked = false;
    agree(choice.tiles, (ok) => { if (ok) turn(true); });
  };

  const address = h('input', { type: 'url', 'data-surround': 'tiles', spellcheck: 'false', 'aria-label': t('Tile address') }) as HTMLInputElement;
  address.value = choice.tiles;
  const error = h('p', { class: 'ctl-error', role: 'alert' });
  const use = (url: string) => {
    const why = tilesProblem(url);
    error.textContent = why ?? '';
    address.setAttribute('aria-invalid', String(!!why));
    if (why) return;
    const save = () => {
      choice.tiles = url;
      write(TILES_KEY, url === OSM_TILES ? null : url);
      address.value = url;
      host.changed();
    };
    if (!choice.map || !placed) return save();                         // the note comes when the map is turned on
    agree(url, (ok) => { if (ok) save(); else address.value = choice.tiles; });
  };
  address.onchange = () => use(address.value.trim() || OSM_TILES);
  const standard = h('button', { type: 'button', 'data-surround': 'standard' }, t('Use OpenStreetMap'));
  standard.onclick = () => use(OSM_TILES);
  el.append(h('details', {}, h('summary', {}, t('Advanced')), h('label', { class: 'tiles' }, t('Tile address'), address), error, standard));
  return el;
}

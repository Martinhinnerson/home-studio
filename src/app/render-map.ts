// Render's "Surroundings" (#406): a map under the house, the neighbouring buildings and Christmas decorations (#648). All are choices of this
// browser, never of the house file. The map is off until it is switched on, and before the first tile is asked of
// a map service a short note says what that service learns; without that the viewer gets no `map` at all.
// The ground can be a street map (OpenStreetMap), an aerial photo (Esri World Imagery) or, in Sweden, Lantmäteriet's
// orthophoto through the dev server, which adds the owner's credentials (src/app/map-lm-api.ts, #692), or any tile address.
import type { House } from '../core/spec.ts';
import { aroundDistance } from '../viewer/around.ts';
import type { MountOptions } from '../viewer/contract.ts';
import { buildingSelect } from './home-building-show.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';
import { fetchFeatures, inHomeAssistant } from './hosted.ts';

export const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const ESRI_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
export const ESRI_TERMS = 'https://www.esri.com/en-us/legal/terms/full-master-agreement';
/** The dev server's proxy: relative, so the browser asks only this server and never sees the key. */
export const LM_TILES = 'api/map/lm/{z}/{x}/{y}';
/** Each service's credit, as it asks to be named wherever its tiles are shown (Render, and an underlay from a map). */
export const MAP_CREDITS = { osm: '© OpenStreetMap contributors', esri: 'Powered by Esri · Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community', lm: '© Lantmäteriet' } as const;
const KEY = 'home-studio:map', TILES_KEY = 'home-studio:map-tiles', SOURCE_KEY = 'home-studio:map-source', NEIGHBOURS_KEY = 'home-studio:map-neighbours', OK_KEY = 'home-studio:map-agreed', CHRISTMAS_KEY = 'home-studio:christmas', DISTANCE_KEY = 'home-studio:around-distance';
export type MapSource = 'osm' | 'esri' | 'lm' | 'custom';
const SOURCES: readonly MapSource[] = ['osm', 'esri', 'lm', 'custom'];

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
  source: 'osm' as MapSource,
  neighbours: read(NEIGHBOURS_KEY) !== 'off',
  /** The services whose note has been answered yes, one per line. */
  agreed: new Set((read(OK_KEY) ?? '').split('\n').filter(Boolean)),
  christmas: read(CHRISTMAS_KEY) === 'on',
  /** How far round the plot it is all drawn (m, #894); null: each as far as it usually is. */
  distance: aroundDistance(read(DISTANCE_KEY)),
};
{
  const s = read(SOURCE_KEY) as MapSource | null;
  choice.source = s && SOURCES.includes(s) ? s : choice.tiles !== OSM_TILES ? 'custom' : 'osm';
}
/** The tile address of a source. */
const tilesOf = (s: MapSource): string => s === 'esri' ? ESRI_TILES : s === 'lm' ? LM_TILES : s === 'custom' ? choice.tiles : OSM_TILES;
/** Who is asked for the tiles: what the note names and what agreeing is remembered by. */
const serviceOf = (s: MapSource): string => s === 'lm' ? 'Lantmäteriet' : tileHost(tilesOf(s));
const mapOn = () => choice.map && choice.agreed.has(serviceOf(choice.source));

/** While "Line up with the map" (#763) draws the map and the neighbours itself, sliding, nobody else draws them. The
 *  choices stay as they are: they hold again when it ends. */
let held = false;
export const groundHeld = (): boolean => held;
export function holdGround(on: boolean): void { if (on !== held) { held = on; changed(); } }

/** The part of the viewer's mount options these choices make. No `map` key at all while the map is off. */
export function surroundingsOptions(house: House | undefined): { map?: { tiles: string; attribution: string }; neighbours?: false; around?: number; decorations?: NonNullable<MountOptions['features']>['decorations'] } {
  return {
    ...(choice.distance !== null && { around: choice.distance }),
    ...(mapOn() && !held && house?.site.geo && { map: { tiles: tilesOf(choice.source), attribution: '' } }),     // Render writes the credit itself
    ...((!choice.neighbours || held) && { neighbours: false as const }),
    ...(choice.christmas && { decorations: { advent_stars: true, advent_candles: true, wreath: true, eave_lights: true } }),
  };
}
/** Changes when the view must be mounted again. The neighbours are not in it: they switch in the view that is shown (#691). */
export const surroundingsKey = (): string => `${mapOn() ? tilesOf(choice.source) : ''}|${choice.christmas}|${choice.distance ?? ''}`;

const link = (href: string, text: string) => h('a', { href, target: '_blank', rel: 'noreferrer' }, text);
/** The map's credit, over the view: Render's panel would cover the viewer's own corner. */
export function mapCredit(house: House | undefined): HTMLElement | null {
  if (!surroundingsOptions(house).map) return null;
  const s = choice.source, tiles = tilesOf(s);
  const credit = s === 'esri' ? [MAP_CREDITS.esri]
    : s === 'lm' ? [MAP_CREDITS.lm]
    : /(^|\.)openstreetmap\.org$/.test(tileHost(tiles)) ? [link('https://www.openstreetmap.org/copyright', MAP_CREDITS.osm)]
    : [t('Map: {host}', { host: tileHost(tiles) })];
  return h('div', { class: 'render-map-credit', 'data-source': s }, ...credit);
}

/** Say what the map service learns, once per service, before anything is asked of it (Render's map and the plan's
 *  underlay from a map, #693). `done(true)` at once when the note was answered yes before in this browser. */
export function mapNote(source: MapSource, done: (yes: boolean) => void, parent: HTMLElement = document.body): void {
  const service = serviceOf(source);
  if (choice.agreed.has(service)) return done(true);
  const yes = h('button', { value: 'yes', class: 'primary', 'data-surround': 'agree' }, t('Turn on|map'));
  const no = h('button', { value: 'no' }, t('Cancel'));
  const learns = source === 'lm'
    ? t('Lantmäteriet will see roughly where the house is, through your account; the tiles are fetched by this computer.')
    : t('The map service ({host}) will see roughly where the house is, and your IP address.', { host: service });
  const dlg = h('dialog', { class: 'sheet-dialog map-note', 'aria-label': t('Show a map?') }, h('h3', {}, t('Show a map?')),
    h('p', {}, learns),
    ...(source === 'esri' ? [h('p', {}, t('Aerial photos by Esri World Imagery, under Esri\'s terms of use:'), ' ', link(ESRI_TERMS, t('terms of use')))] : []),
    h('form', { method: 'dialog' }, no, yes)) as HTMLDialogElement;
  dlg.onclose = () => {
    const ok = dlg.returnValue === 'yes';
    dlg.remove();
    if (ok) { choice.agreed.add(service); write(OK_KEY, [...choice.agreed].join('\n')); }
    done(ok);
  };
  parent.append(dlg);
  dlg.showModal();
}
/** What "Place on the map…" (#742) shares with Render's map: the services, their tile addresses and one memory of
 *  which were agreed to in this browser. `agreeTo` is for a note that names more than one service. */
export const mapService = serviceOf;
export const mapTiles = tilesOf;
export const mapSource = (): MapSource => choice.source;
export const agreedTo = (service: string): boolean => choice.agreed.has(service);
export function agreeTo(...services: string[]): void {
  for (const s of services) choice.agreed.add(s);
  write(OK_KEY, [...choice.agreed].join('\n'));
}

/** Whether the note for a source was answered yes in this browser. */
export const mapAgreed = (source: MapSource): boolean => choice.agreed.has(serviceOf(source));

/** Lantmäteriet's settings on the dev server, or null where there is no such server (the hosted page, the card). */
export interface LmStatus { configured: boolean; url?: string; username?: string; passwordSaved: boolean; defaultUrl?: string }
let lmOffered: Promise<boolean> | null = null;
export async function lmStatus(): Promise<LmStatus | null> {
  if (inHomeAssistant()) return null;
  // Only where the server says it has the route (api/features: lantmateriet), so a static site or a production run
  // is not asked for a status it cannot give.
  lmOffered ??= fetchFeatures().then((r) => (r.ok ? r.json() : null)).then((f) => f?.lantmateriet === true).catch(() => false);
  if (!await lmOffered) return null;
  try { const r = await fetch('api/map/lm/status', { cache: 'no-store' }); return r.ok ? await r.json() : null; } catch { return null; }
}

// --- the same choices outside Render (#743): the editor's 3D view, its display options and the site plan ---------------

const listeners = new Set<() => void>();
/** Be told whenever one of these choices changes, wherever it was made. Returns the unsubscribe. */
export function onSurroundings(fn: () => void): () => void { listeners.add(fn); return () => listeners.delete(fn); }
const changed = () => { for (const f of [...listeners]) f(); };

/** The choices as they are: the ground shown (null: none, or its note not yet answered), the source picked for it,
 *  the neighbours and the decorations. */
export function surroundChoice(): { ground: MapSource | null; source: MapSource; neighbours: boolean; christmas: boolean; distance: number | null } {
  return { ground: mapOn() ? choice.source : null, source: choice.source, neighbours: choice.neighbours, christmas: choice.christmas, distance: choice.distance };
}
/** Show a ground (after its service's note, once per service) or none. `done` says whether it was taken. */
export function setGround(source: MapSource | null, done: (ok: boolean) => void = () => {}, parent?: HTMLElement): void {
  if (!source) { choice.map = false; write(KEY, null); changed(); return done(true); }
  if (source === 'custom' && choice.source !== 'custom') return done(false);      // an address is set in Render's Advanced
  mapNote(source, (ok) => {
    if (ok) { choice.map = true; write(KEY, 'on'); choice.source = source; write(SOURCE_KEY, source === 'osm' ? null : source); changed(); }
    done(ok);
  }, parent);
}
export function setNeighboursShown(on: boolean): void { choice.neighbours = on; write(NEIGHBOURS_KEY, on ? null : 'off'); changed(); }
/** How far round the plot all of it is drawn (#894), in this browser as the other choices; null: as far as usual. */
export function setAroundDistance(metres: number | null): void {
  choice.distance = aroundDistance(metres);
  write(DISTANCE_KEY, choice.distance === null ? null : String(choice.distance));
  changed();
}
export function setChristmas(on: boolean): void { choice.christmas = on; write(CHRISTMAS_KEY, on ? 'on' : null); changed(); }
/** Whether a day is in the decorations' season: from the first Sunday of Advent to 13 January, as the viewer's. */
export function christmasSeason(d: Date = new Date()): boolean {
  const y = d.getFullYear(), m = d.getMonth(), xmas = new Date(y, 11, 25), advent = new Date(y, 11, 25 - (xmas.getDay() || 7) - 21);
  return m >= 10 ? d >= advent : m === 0 && d.getDate() <= 13;
}

export interface SurroundingsHost {
  house: House | undefined;
  /** A choice changed: show the view again. */
  changed(): void;
  /** The neighbours were switched: show or hide them in the view on show (#691). */
  neighbours(on: boolean): void;
  /** Go to House settings ▸ Place on map. */
  place(): void;
  /** The row "How far round the house" (around-distance.ts, #894). */
  distance?(): HTMLElement;
}

/** `christmas: false`: without the decorations, which only Render shows (the Realistic panel, #415). */
export function surroundingsSection(host: SurroundingsHost, show: { christmas?: boolean } = {}): HTMLElement {
  const placed = !!host.house?.site.geo;
  const el = h('section', { class: 'render-sec surroundings' }, h('h5', {}, t('Around it')));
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
    n.onchange = () => { choice.neighbours = n.checked; write(NEIGHBOURS_KEY, n.checked ? null : 'off'); host.neighbours(n.checked); changed(); };
  }
  if (host.house?.site.within) el.append(h('label', { class: 'r' }, t('Building round the home'), buildingSelect('data-surround')));      // #917
  if (host.distance) el.append(host.distance());
  if (show.christmas !== false) {
    const xmas = check(t('Christmas decorations'), 'christmas', choice.christmas);
    xmas.onchange = () => { choice.christmas = xmas.checked; write(CHRISTMAS_KEY, xmas.checked ? 'on' : null); host.changed(); changed(); };
    if (choice.christmas) el.append(h('p', { class: 'muted' }, t('Shown from outside, from the first Sunday of Advent into January: a wreath on the front door and, after dark, stars and candles in the windows and lights along the eaves.')));
  }

  const agree = (source: MapSource, done: (yes: boolean) => void) => mapNote(source, done, el);
  const turn = (on: boolean) => { choice.map = on; write(KEY, on ? 'on' : null); map.checked = on; host.changed(); changed(); };
  map.onchange = () => {
    if (!map.checked) return turn(false);
    map.checked = false;
    agree(choice.source, (ok) => { if (ok) turn(true); });
  };

  // which ground: a street map, an aerial photo, Lantmäteriet's orthophoto (when the dev server has an account) or an address
  const source = h('select', { 'data-surround': 'source', 'aria-label': t('Ground') }) as HTMLSelectElement;
  const option = (s: MapSource, label: string) => h('option', { value: s }, label);
  source.append(option('osm', t('Street map (OpenStreetMap)')), option('esri', t('Aerial photo (Esri World Imagery)')));
  const lmOption = option('lm', t('Orthophoto (Lantmäteriet, Sweden)'));
  const customOption = option('custom', t('Own tile address'));
  const showOptions = (lm: boolean) => {
    lmOption.remove(); customOption.remove();
    if (lm || choice.source === 'lm') source.append(lmOption);
    if (choice.source === 'custom') source.append(customOption);
    source.value = choice.source;
  };
  showOptions(false);
  el.append(h('label', { class: 'r' }, t('Ground'), source));
  /** Use a source (and for `custom`, its address) once the note has been answered. */
  const pick = (s: MapSource, tiles = choice.tiles, cancelled = () => {}) => {
    const save = () => {
      choice.source = s;
      write(SOURCE_KEY, s === 'osm' ? null : s);
      if (s === 'custom') { choice.tiles = tiles; write(TILES_KEY, tiles === OSM_TILES ? null : tiles); }
      showOptions(lmOk);
      host.changed();
      changed();
    };
    if (!choice.map || !placed) return save();                         // the note comes when the map is turned on
    const was = choice.tiles;
    if (s === 'custom') choice.tiles = tiles;                          // serviceOf reads it
    agree(s, (ok) => { if (s === 'custom' && !ok) choice.tiles = was; if (ok) save(); else { source.value = choice.source; cancelled(); } });
  };
  source.onchange = () => pick(source.value as MapSource);

  const address = h('input', { type: 'url', 'data-surround': 'tiles', spellcheck: 'false', 'aria-label': t('Tile address') }) as HTMLInputElement;
  address.value = choice.tiles;
  const error = h('p', { class: 'ctl-error', role: 'alert' });
  const use = (url: string) => {
    const why = tilesProblem(url);
    error.textContent = why ?? '';
    address.setAttribute('aria-invalid', String(!!why));
    if (why) return;
    if (url === OSM_TILES) { address.value = url; return pick('osm', url); }
    pick('custom', url, () => { address.value = choice.tiles; });
  };
  address.onchange = () => use(address.value.trim() || OSM_TILES);
  const standard = h('button', { type: 'button', 'data-surround': 'standard' }, t('Use OpenStreetMap'));
  standard.onclick = () => use(OSM_TILES);
  const advanced = h('details', {}, h('summary', {}, t('Advanced')), h('label', { class: 'tiles' }, t('Tile address'), address), error, standard);
  el.append(advanced);

  // Lantmäteriet's account, kept by the dev server: the password field is write-only, like Home Assistant's token
  let lmOk = false;
  void lmStatus().then((st) => {
    if (!st) return;
    lmOk = st.configured;
    showOptions(lmOk);
    const user = h('input', { type: 'text', 'data-lm': 'username', autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
    const pass = h('input', { type: 'password', 'data-lm': 'password', autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
    const url = h('input', { type: 'url', 'data-lm': 'url', spellcheck: 'false', placeholder: st.defaultUrl ?? '' }) as HTMLInputElement;
    const say = h('p', { class: 'muted', role: 'status', 'data-lm': 'msg' });
    const show = (s: LmStatus) => {
      user.value = s.username ?? '';
      url.value = s.url && s.url !== st.defaultUrl ? s.url : '';
      pass.value = '';
      pass.placeholder = s.passwordSaved ? t('saved|token') : '';
      say.textContent = s.configured ? t('Saved on this computer. The orthophoto can be chosen as the ground.') : t('Not configured.');
    };
    show(st);
    const save = h('button', { type: 'button', 'data-lm': 'save' }, t('Save'));
    save.onclick = async () => {
      const r = await fetch('api/map/lm/settings', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: user.value, url: url.value, ...(pass.value && { password: pass.value }) }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { say.textContent = String(j.error ?? r.status); return; }
      show({ ...j, passwordSaved: j.configured });
      lmOk = j.configured;
      showOptions(lmOk);
    };
    advanced.append(h('fieldset', { class: 'lm' }, h('legend', {}, t('Lantmäteriet (Sweden)')),
      h('p', { class: 'muted' }, t('Your Lantmäteriet account for the orthophoto. It stays in the dev server\'s settings file; the page never gets it back.')),
      h('label', { class: 'tiles' }, t('Username'), user), h('label', { class: 'tiles' }, t('Password or API key'), pass),
      h('label', { class: 'tiles' }, t('Service address (optional)'), url), say, save));
  });
  return el;
}

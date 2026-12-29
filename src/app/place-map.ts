// "Place on the map…" (#742), the first button of House settings ▸ Place on map: the house's outline over a map, fitted on the
// building the person clicks, or dragged and turned by hand. Nothing is written until "Use this position", which is
// one `site.set` `geo` (and, when asked for, the neighbours' file of site.context fetched again).
//
// - Nothing is fetched before a yes: tiles (render-map.ts's services and its memory of the yes) and building outlines
//   (place-map-data.ts). The neighbours in site.context are read from the house's own folder.
// - Coordinates and addresses are private: nothing here logs them or puts them in the page's address or an error.
import { dragEscape } from './drag-escape.ts';
import { geoProblem, tileUrl, type SiteGeo } from '../core/geo.ts';
import { addBuildings, buildingAt, buildingsOf, covers, fitBuilding, frameAt, fromFrame, poseAtMiddle, ringIn, toFrame, type Fit, type MapBuilding } from '../core/map-buildings.ts';
import { middle, placed, verdictOf, inOutline } from '../core/map-fit.ts';
import { lenText } from '../core/display-units.ts';
import type { P2 } from '../core/spec.ts';
import { houseShape } from '../geom/house-outline.ts';
import { safeRelativePath } from '../io/project-deps.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal } from './controls.ts';
import { lang, t, tn } from './i18n.ts';
import { serverHandle } from './server-house.ts';
import { h } from './panel.ts';
import { connected, fileGeo, readPair } from './panel-place.ts';
import { ESRI_TERMS, MAP_CREDITS, agreeTo, agreedTo, lmStatus, mapService, mapSource, mapTiles, setNeighboursShown, tileHost, type MapSource } from './render-map.ts';
import { keep } from './house-files.ts';
import { asFetched, contextName, fileBytes, merged, neighbourCount, neighbourFileChanged, type Collection } from './neighbour-file.ts';
import { stamped } from '../core/neighbour-merge.ts';
import { fetchBuildings, OVERPASS_HOST, RADIUS, searchAddress, type Place } from './place-map-data.ts';
import { fitView, scaleBar, tilesInView, toGround, toScreen, zoomAt, MAX_TILE_ZOOM, type View } from './place-map-logic.ts';
import type { Editor } from './editor.ts';

type Ground = MapSource | 'none';
/** Where the house is while the dialog is open: the anchor's latitude and longitude and the bearing of +y. */
interface Spot { lat: number; lon: number; north: number }

const RAD = Math.PI / 180;
const turn360 = (d: number) => ((d % 360) + 360) % 360;
const tidy = (s: Spot): Spot => ({ lat: Math.round(s.lat * 1e7) / 1e7, lon: Math.round(s.lon * 1e7) / 1e7, north: turn360(Math.round(s.north * 10) / 10) });
const same = (a: Spot | null, b: Spot | null) => JSON.stringify(a) === JSON.stringify(b);
const link = (href: string, text: string) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);

/** Whether a tile is Esri's "Map data not yet available" picture: all but a little of it one grey. */
export function noPhoto(img: HTMLImageElement): boolean {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  ctx.drawImage(img, 0, 0, 32, 32);
  const d = ctx.getImageData(0, 0, 32, 32).data, counts = new Map<number, number>();
  for (let i = 0; i < d.length; i += 4) {
    const grey = d[i]! >= 190 && d[i]! <= 220 && Math.abs(d[i]! - d[i + 1]!) <= 3 && Math.abs(d[i]! - d[i + 2]!) <= 3;
    if (grey) counts.set(d[i]!, (counts.get(d[i]!) ?? 0) + 1);
  }
  return Math.max(0, ...counts.values()) > 32 * 32 * 0.85;
}

export function openPlaceMap(ed: Editor): void {
  const house = ed.house, source = ed.source;
  if (!house || document.querySelector('.place-dialog')) return;
  const shape = houseShape(house, ed.raw);
  const [fx0, fy0, fx1, fy1] = house.site.footprint ?? [0, 0, 0, 0];
  const main: P2[] | null = shape.main ?? (fx1 > fx0 && fy1 > fy0 ? [[fx0, fy0], [fx1, fy0], [fx1, fy1], [fx0, fy1]] : null);
  if (!main) return ed.toast(t('Draw the outer walls first: the house is placed by their outline.'));
  const site = ed.raw?.site && typeof ed.raw.site === 'object' ? ed.raw.site : {};
  const geo = fileGeo(site), anchor: P2 = geo?.anchor ?? [0, 0];
  const contextPath = house.site.context;
  const was: Spot | null = geo ? { lat: geo.lat, lon: geo.lon, north: geo.north } : null;

  // ---- the state ---------------------------------------------------------------------------------------------
  let spot = was;                                        // the house; null until there is somewhere to put it
  let frame: SiteGeo | null = was ? frameAt(was.lat, was.lon) : null;
  let view: View = { centre: [0, 0], scale: 6, w: 600, h: 400 };
  let ground: Ground = mapSource() === 'custom' ? 'osm' : mapSource();
  let buildings: MapBuilding[] = [], context: MapBuilding[] = [], contextLm = false;
  let streets: [number, number][][] = [], esriZoom = MAX_TILE_ZOOM;
  const fetched: [number, number][] = [];                // where outlines were asked for
  let busy = false, tilesFailed = false, closed = false;
  let fit: (Fit & { index: number; target: MapBuilding }) | null = null;
  let hover: MapBuilding | null = null;
  const past: (Spot | null)[] = [], future: (Spot | null)[] = [];

  // ---- the dialog --------------------------------------------------------------------------------------------
  const button = (text: string, fn: () => void, attrs: Record<string, string> = {}) => {
    const b = h('button', { type: 'button', ...attrs }, text) as HTMLButtonElement;
    b.onclick = fn;
    return b;
  };
  const map = h('div', { class: 'pm-map', tabindex: '0', 'aria-label': t('Map with the house. Drag the house, or move it with the arrow keys: Shift for longer steps, Alt for 1 cm.') });
  const tiles = h('div', { class: 'pm-tiles', 'aria-hidden': 'true' });
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'pm-draw');
  const world = document.createElementNS(NS, 'g'), handle = document.createElementNS(NS, 'g');
  handle.setAttribute('class', 'pm-handle');
  handle.innerHTML = '<line/><circle r="11" tabindex="0" role="slider" aria-valuemin="0" aria-valuemax="359.9"/><path d="M-5 0a5 5 0 1 0 2-4M-4 -7v4h4"/>';
  const knob = handle.querySelector('circle')!;
  knob.setAttribute('aria-label', t('Turn the house: the compass direction that is up on the plan'));
  svg.append(world, handle);
  const hint = h('div', { class: 'pm-hint' }), credit = h('div', { class: 'pm-credit' }), bar = h('div', { class: 'pm-scale' });
  const zoom = (f: number) => { view = zoomAt(view, f); draw(); };
  const tools = h('div', { class: 'pm-tools' },
    button('+', () => zoom(1.5), { 'aria-label': t('Zoom in'), title: t('Zoom in') }),
    button('−', () => zoom(1 / 1.5), { 'aria-label': t('Zoom out'), title: t('Zoom out') }),
    button(t('Show the house|map'), () => { recentre(); draw(); }, { 'data-pm': 'centre' }));
  map.append(tiles, svg, hint, h('div', { class: 'pm-north', 'aria-hidden': 'true' }, '↑ N'), tools, bar, credit);

  const consent = h('section', { class: 'pm-consent', 'data-pm': 'consent', hidden: '' });
  const status = h('p', { class: 'pm-status', role: 'status', 'data-pm': 'status' });
  const groundPick = h('select', { 'data-pm': 'ground', 'aria-label': t('Background') },
    h('option', { value: 'osm' }, t('Street map (OpenStreetMap)')), h('option', { value: 'esri' }, t('Aerial photo (Esri World Imagery)')),
    h('option', { value: 'none' }, t('Building outlines only'))) as HTMLSelectElement;
  groundPick.value = ground;
  groundPick.onchange = () => { ground = groundPick.value as Ground; tilesFailed = false; esriZoom = MAX_TILE_ZOOM; status.textContent = ''; tiles.replaceChildren(); refresh(); };
  const here = button(t('Get building outlines here'), () => { void load(true); }, { 'data-pm': 'here', hidden: '' });

  // find the place
  const pair = h('input', { type: 'text', 'data-pm': 'pair', placeholder: '59.32507, 18.07078', autocomplete: 'off', spellcheck: 'false', 'aria-label': t('Latitude, longitude') }) as HTMLInputElement;
  const findStatus = h('p', { class: 'pm-status', role: 'status', 'data-pm': 'found' });
  const results = h('ul', { class: 'pm-results' });
  const goPair = () => {
    const p = readPair(pair.value);
    if (!p || geoProblem(p[0], p[1])) { findStatus.textContent = t('Write latitude and longitude, such as 59.32507, 18.07078.'); return; }
    findStatus.textContent = '';
    locate(p[0], p[1]);
  };
  const ha = button(t('Use Home Assistant\'s location'), async () => {
    findStatus.textContent = '';
    try {
      const r = await fetch('/api/ha/location', { cache: 'no-store' }), d: any = await r.json();
      if (!r.ok || geoProblem(d.latitude, d.longitude)) throw new Error();
      locate(d.latitude, d.longitude);
    } catch { findStatus.textContent = t('Home Assistant gave no location.'); }
  }, { 'data-pm': 'ha', hidden: '' });
  void connected().then((ok) => { ha.hidden = !ok; });
  const address = h('input', { type: 'search', 'data-pm': 'address', autocomplete: 'off', spellcheck: 'false', 'aria-label': t('Address'), placeholder: t('Street, number, town') }) as HTMLInputElement;
  const search = button(t('Search'), async () => {
    const q = address.value.trim();
    if (!q) return;
    search.disabled = true;
    findStatus.textContent = t('Searching…');
    results.replaceChildren();
    try {
      const found = await searchAddress(q, lang);
      findStatus.textContent = found.length ? t('Choose the right one:') : t('Nothing was found. Try the street and the town.');
      results.replaceChildren(...found.map((p: Place) => h('li', {}, button(p.name, () => { findStatus.textContent = ''; results.replaceChildren(); find.open = false; locate(p.lat, p.lon); }))));
      if (found.length) results.append(h('li', { class: 'pm-note' }, t('Search results © OpenStreetMap contributors')));
    } catch { findStatus.textContent = t('The search did not answer. Try again in a moment, or paste latitude and longitude.'); }
    search.disabled = false;
  }, { 'data-pm': 'search' });
  const enter = (input: HTMLInputElement, run: () => void) => input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } });
  enter(pair, goPair);
  enter(address, () => search.click());
  const find = h('details', { class: 'pm-find', 'data-pm': 'find' }, h('summary', {}, t('Find the place')),
    h('label', {}, t('Address')), h('div', { class: 'pm-line' }, address, search),
    h('p', { class: 'pm-note' }, t('Search sends the address to OpenStreetMap (nominatim.openstreetmap.org). Nothing is sent while you type.')),
    h('label', {}, t('Or latitude, longitude')), h('div', { class: 'pm-line' }, pair, button(t('Go|to a place'), goPair, { 'data-pm': 'go' })),
    ha, findStatus, results) as HTMLDetailsElement;
  find.open = !spot;

  // the fit and the hand
  const said = h('div', { class: 'pm-said', role: 'status', 'data-pm': 'said' });
  const next = button(t('Turn to the next direction'), () => { if (fit) applyDirection((fit.index + 1) % fit.directions.length); }, { 'data-pm': 'turn', hidden: '' });
  const north = h('input', { type: 'text', inputmode: 'decimal', 'data-pm': 'north', id: 'pm-north' }) as HTMLInputElement;
  north.onchange = () => {
    const v = Number(north.value.trim().replace(',', '.').replace('°', ''));
    if (!spot || !north.value.trim() || !Number.isFinite(v)) return refresh();
    step(() => turnTo(v));
  };
  enter(north, () => north.dispatchEvent(new Event('change')));
  const undo = button(t('Undo'), () => back(past, future), { 'data-pm': 'undo' }), redo = button(t('Redo'), () => back(future, past), { 'data-pm': 'redo' });
  const hand = h('section', { class: 'pm-hand' },
    h('div', { class: 'pm-line' }, h('label', { for: 'pm-north' }, t('North')), north, h('span', {}, '°'), undo, redo),
    h('p', { class: 'pm-note' }, t('The compass direction that is up on the plan: 0 north, 90 east. Drag the round handle to turn the house.')));
  const legend = h('ul', { class: 'pm-legend' }, h('li', { class: 'k-house' }, t('Your house')), h('li', { class: 'k-door' }, t('Entrance')),
    h('li', { class: 'k-map' }, t('Buildings on the map')), h('li', { class: 'k-plot' }, t('Plot edge')));

  const again = h('input', { type: 'checkbox', 'data-pm': 'again' }) as HTMLInputElement;
  const editedWords = h('small', { 'data-pm': 'edited', hidden: '' }, ' ', t('The file kept with the house was not left as it is by fetching here: ticking this replaces it.'));
  const againRow = h('label', { class: 'pm-again', hidden: '' }, again, h('span', {}, t('Also fetch the neighbouring buildings again (overpass-api.de): those kept with the house are for another place.'), editedWords));
  let againChosen = false;
  again.onchange = () => { againChosen = true; };
  let edited = false;                                    // the kept file is not as fetching leaves it (#794)
  // a house without neighbours can keep the outlines fetched here (#794)
  const answers: Collection[] = [], newPath = !contextPath && source?.writeFile && !serverHandle(source) ? contextName(source.name) : '';
  let oldFile: string | null = null, oldRead = false, addChosen = false;
  const add = h('input', { type: 'checkbox', 'data-pm': 'keep' }) as HTMLInputElement;
  const addWords = h('span', {});
  const addRow = h('label', { class: 'pm-again', 'data-pm': 'keep-row', hidden: '' }, add, addWords);
  add.onchange = () => { addChosen = true; };
  const use = button(t('Use this position'), () => { void save(); }, { 'data-pm': 'use', class: 'primary' });
  const close = () => dialog.close();
  const dialog = h('dialog', { class: 'sheet-dialog place-dialog', 'aria-label': t('Place on the map') },
    h('header', {}, h('h3', {}, t('Place on the map')), button('✕', close, { class: 'pm-close', 'aria-label': t('Close') })),
    h('div', { class: 'pm-body' }, map,
      h('div', { class: 'pm-side' }, consent, said, next, hand, find,
        h('section', {}, h('div', { class: 'pm-line' }, h('label', {}, t('Background')), groundPick), here, status), legend)),
    h('footer', {}, againRow, addRow, h('div', { class: 'pm-acts' }, button(t('Cancel'), close, { 'data-pm': 'cancel' }), use))) as HTMLDialogElement;

  // ---- the house in the frame ----------------------------------------------------------------------------------
  const poseOf = (s: Spot) => ({ north: s.north, at: toFrame(frame!, s.lat, s.lon) });
  const onMap = (ring: readonly P2[], s: Spot) => ring.map((p) => placed(p, poseOf(s), anchor));
  const houseMiddle = (s: Spot): P2 => placed(middle(main), poseOf(s), anchor);
  const spotFrom = (pose: { north: number; at: P2 }): Spot => { const [lat, lon] = fromFrame(frame!, pose.at); return tidy({ lat, lon, north: pose.north }); };
  /** The house turned to `n` about the middle of its outline. */
  const turnTo = (n: number) => { if (spot) spot = spotFrom(poseAtMiddle(main, anchor, turn360(n), houseMiddle(spot))); };

  /** A change by hand or by a button: remembered for undo, and what was said of a fit no longer holds. */
  function step(change: () => void): void {
    const before = spot;
    change();
    if (!same(before, spot)) { past.push(before); future.length = 0; fit = null; }
    refresh();
  }
  function back(from: (Spot | null)[], to: (Spot | null)[]): void {
    if (!from.length) return;
    to.push(spot);
    spot = from.pop()!;
    fit = null;
    refresh();
  }

  /** Go to a place: the map there, and the middle of the house on it. */
  function locate(lat: number, lon: number): void {
    frame = frameAt(lat, lon);
    view = { ...view, centre: [0, 0], scale: Math.max(2, Math.min(8, view.scale)) };
    tiles.replaceChildren();
    tilesFailed = false;
    esriZoom = MAX_TILE_ZOOM;
    status.textContent = '';
    find.open = false;
    step(() => { spot = spotFrom(poseAtMiddle(main!, anchor, spot?.north ?? 0, [0, 0])); });
    void load();
  }

  function recentre(): void {
    if (!frame || !spot) return;
    const v = fitView(onMap(main!, spot), view.w, view.h, 14);
    view = { ...v, scale: Math.min(v.scale, 12, view.w / 75) };       // some 75 m across: the neighbours in sight
  }

  // ---- the building clicked ------------------------------------------------------------------------------------
  function applyDirection(i: number): void {
    if (!fit) return;
    const d = fit.directions[i]!, kept = { ...fit, index: i };
    step(() => { spot = spotFrom(d); });
    fit = kept;
    refresh();
  }
  function choose(at: P2): void {
    const rings = buildings.map((b) => ringIn(frame!, b)), target = buildingAt(rings, at);
    if (target < 0) { said.textContent = buildings.length ? t('There is no building outline there.') : t('No building outlines are shown yet. Drag the house onto its building.'); return; }
    const found = fitBuilding(shape.main ? shape : { main, variants: [{ ring: main!, eaves: false, roofs: [], simple: false }], others: [], doors: shape.doors }, anchor, rings, target,
      { prefer: spot?.north, streets: streets.map((l) => l.map(([a, b]) => toFrame(frame!, a, b))) });
    if (!found) return;
    fit = { ...found, index: 0, target: buildings[target]! };
    applyDirection(0);
  }

  function words(): Node[] {
    if (!fit) return [];
    const d = fit.directions[fit.index]!, size = ([a, b]: [number, number]) => `${lenText(a, 1)} × ${lenText(b, 1)}`;
    const v = verdictOf(d.rms, d.max, fit.house, fit.building), apart = lenText(Math.max(0.1, d.max), 1);      // no map is traced closer than that
    const sizes = { theirs: size(fit.building), yours: size(fit.house), x: apart };
    const m = fit.matched, roofs = m.roofs.map((n) => `“${n}”`).join(', ');
    const winds = [t('north'), t('north-east'), t('east'), t('south-east'), t('south'), t('south-west'), t('west'), t('north-west')];
    const past = fit.larger?.[fit.index]!.filter((s) => s.by > 0.8).map((s) => t('{x} further to the {direction}', { x: lenText(s.by, 1), direction: winds[Math.round(s.bearing / 45) % 8]! }));
    const first = fit.larger ? t('This building is larger than your house: it is {theirs}, yours is {yours}. The house is laid where it fits best inside it.', sizes)
      : fit.index >= fit.tied ? t('This direction fits worse: walls are up to {x} apart.', { x: apart })
      : v === 'good' ? (m.eaves && roofs ? t('Fits the roof, eaves included, with {roofs}, within {x}. Check that this is your house.', { roofs, x: apart })
        : m.eaves ? t('Fits the roof, eaves included, within {x}. Check that this is your house.', { x: apart })
        : roofs ? t('Fits the house with {roofs} within {x}. Check that this is your house.', { roofs, x: apart })
        : m.simple ? t('Fits the house without its bays and steps within {x}. Check that this is your house.', { x: apart })
        : t('Fits within {x}. Check that this is your house.', { x: apart }))
      : v === 'similar' ? t('A building much like yours, not the same: it is {theirs}, yours is {yours}. Walls are up to {x} apart.', sizes)
      : t('This building has another shape: it is {theirs}, yours is {yours}. Walls are up to {x} apart.', sizes);
    const out: Node[] = [h('p', { class: `pm-verdict ${fit.larger ? 'similar' : fit.index >= fit.tied ? 'other' : v}` }, first)];
    const more = (text: string) => out.push(h('p', {}, text));
    if (past?.length) more(t('The building reaches {sides}. A terrace or porch roof, or a garage built on?', { sides: past.join(', ') }));
    if (roofs && (v !== 'good' || fit.index >= fit.tied)) more(t('Compared with your house with {roofs}.', { roofs }));
    if (m.box) more(t('The map draws a plain rectangle, so it is compared with the rectangle round your house.'));
    if (fit.byStreet && fit.index === 0) more(t('Turned so the entrance faces the street.'));
    if (fit.index < fit.tied && fit.tied > 1) more(t('{n} directions fit about equally well. See which way the entrance faces.', { n: fit.tied }));
    if (fit.byOthers && fit.index < fit.tied) more(t('Your other buildings stand on buildings here when the house faces this way.'));
    if (fit.same) more(tn(fit.same, '{n} other building here has the same shape.', '{n} other buildings here have the same shape.'));
    more(t('Direction {i} of {n}', { i: fit.index + 1, n: fit.directions.length }));
    return out;
  }

  // ---- what is fetched -----------------------------------------------------------------------------------------
  /** Where the outlines were not asked for yet: the middle of the view is well outside every earlier circle. */
  const unfetched = (): [number, number] | null => {
    if (!frame) return null;
    const [lat, lon] = fromFrame(frame, view.centre);
    return fetched.some(([a, b]) => Math.hypot(...toFrame(frameAt(a, b), lat, lon)) < 90) ? null : [lat, lon];
  };
  async function load(asked = false): Promise<void> {
    if (busy || !agreedTo(OVERPASS_HOST)) return refresh();
    const at = unfetched();
    if (!at) return refresh();
    busy = true;
    status.textContent = t('Getting building outlines…');
    refresh();
    try {
      const got = await fetchBuildings(at[0], at[1]);
      if (closed) return;
      const list = buildingsOf(got.file);
      streets = [...streets, ...got.streets];
      answers.push(got.file as Collection);
      fetched.push(at);
      buildings = addBuildings(buildings, list);
      status.textContent = list.length ? '' : t('OpenStreetMap has no building outlines here. Drag the house to its place.');
    } catch {
      if (closed) return;
      status.textContent = asked ? t('The building service did not answer. Try again in a moment, or drag the house to its place.')
        : t('No building outlines: the service did not answer. You can still drag the house to its place.');
    }
    busy = false;
    refresh();
  }

  /** What the person is asked before the map and the outlines are fetched; empty when there is nothing to ask. */
  function ask(): void {
    const service = ground === 'none' ? null : mapService(ground);
    const wantTiles = !!service && !agreedTo(service), wantOutlines = !agreedTo(OVERPASS_HOST);
    consent.hidden = !frame || (!wantTiles && !wantOutlines);
    const key = `${wantTiles ? service : ''} ${wantOutlines}`;
    if (consent.hidden || consent.dataset.for === key) return;
    consent.dataset.for = key;
    const who = wantTiles && wantOutlines ? t('{map} (the map) and {outlines} (building outlines from OpenStreetMap) will see roughly where the house is, and your IP address.', { map: ground === 'lm' ? 'Lantmäteriet' : tileHost(mapTiles(ground as MapSource)), outlines: OVERPASS_HOST })
      : wantTiles ? t('The map service ({host}) will see roughly where the house is, and your IP address.', { host: service! })
      : t('{outlines} (building outlines from OpenStreetMap) will see roughly where the house is, and your IP address.', { outlines: OVERPASS_HOST });
    consent.replaceChildren(h('h4', {}, wantTiles ? t('Show the map around the house?') : t('Get the buildings around the house?')), h('p', {}, who),
      ...(wantTiles && ground === 'esri' ? [h('p', {}, t('Aerial photos by Esri World Imagery, under Esri\'s terms of use:'), ' ', link(ESRI_TERMS, t('terms of use')))] : []),
      button(wantTiles && wantOutlines ? t('Show map and buildings') : wantTiles ? t('Show the map') : t('Get building outlines'), () => {
        agreeTo(...(wantTiles ? [service!] : []), OVERPASS_HOST);
        refresh();
        void load();
      }, { 'data-pm': 'agree', class: 'primary' }));
  }

  // ---- drawing -------------------------------------------------------------------------------------------------
  const path = (ring: readonly P2[]) => 'M' + ring.map((p) => toScreen(view, p).map((v) => v.toFixed(1)).join(' ')).join('L') + 'Z';
  function drawTiles(): void {
    const show = frame && ground !== 'none' && agreedTo(mapService(ground));
    const want = show ? tilesInView(frame!, view, 64, ground === 'esri' ? esriZoom : MAX_TILE_ZOOM) : [];
    const have = new Map([...tiles.children].map((c) => [(c as HTMLElement).dataset.key!, c as HTMLImageElement]));
    // asked so, Esri answers "no tile here" with an error, not with its grey "not yet available" picture
    const template = show ? mapTiles(ground as MapSource) + (ground === 'esri' ? '?blankTile=false' : '') : '';
    for (const q of want) {
      const key = tileUrl(template, q.tile);
      let img = have.get(key);
      have.delete(key);
      if (!img) {
        img = h('img', { alt: '', draggable: 'false', 'data-key': key }) as HTMLImageElement;
        const esri = ground === 'esri', z = q.tile.z;
        const failed = () => {
          img!.style.visibility = 'hidden';
          // no aerial photo this close here: the one a step further out, enlarged
          if (esri && z > 14) { if (z <= esriZoom) { esriZoom = z - 1; draw(); } return; }
          if (!tilesFailed) { tilesFailed = true; status.textContent = t('Some of the map could not be fetched. The building outlines still work.'); }
        };
        img.onerror = failed;
        if (esri) { img.crossOrigin = 'anonymous'; img.onload = () => { if (noPhoto(img!)) failed(); }; }
        img.src = key;
        tiles.append(img);
      }
      Object.assign(img.style, { left: `${q.x}px`, top: `${q.y}px`, width: `${q.w + 0.5}px`, height: `${q.h + 0.5}px` });
    }
    for (const img of have.values()) img.remove();
  }
  function draw(): void {
    drawTiles();
    let s = '';
    if (frame) {
      if (ground === 'none') for (const l of streets) s += `<path class="pm-street" d="M${l.map(([a, b]) => toScreen(view, toFrame(frame!, a, b)).map((v) => v.toFixed(1)).join(' ')).join('L')}"/>`;
      for (const b of buildings) s += `<path class="pm-building${fit?.target === b ? ' chosen' : hover === b ? ' hover' : ''}" d="${path(ringIn(frame, b))}"/>`;
      if (spot) {
        s += `<path class="pm-plot" d="${path(onMap(shape.plot, spot))}"/>`;
        for (const o of shape.others) s += `<path class="pm-other" d="${path(onMap(o, spot))}"/>`;
        s += `<path class="pm-house" d="${path(onMap(main!, spot))}"/>`;
        for (const d of onMap(shape.doors, spot)) { const [x, y] = toScreen(view, d); s += `<circle class="pm-door" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="6"/>`; }
      }
    }
    world.innerHTML = s;
    handle.style.display = frame && spot ? '' : 'none';
    if (frame && spot) {
      const pts = onMap(main!, spot), m = houseMiddle(spot), [cx, cy] = toScreen(view, m);
      const reach = Math.max(...pts.map((p) => Math.hypot(p[0] - m[0], p[1] - m[1]))) * view.scale + 18;
      const r = Math.max(30, Math.min(reach, Math.min(view.w, view.h) / 2 - 16)), x = cx + Math.sin(spot.north * RAD) * r, y = cy - Math.cos(spot.north * RAD) * r;
      const line = handle.querySelector('line')!;
      for (const [k, v] of [['x1', cx], ['y1', cy], ['x2', x], ['y2', y]] as const) line.setAttribute(k, v.toFixed(1));
      for (const el of [knob, handle.querySelector('path')!]) el.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
      knob.setAttribute('aria-valuenow', String(spot.north));
      knob.setAttribute('aria-valuetext', `${spot.north}°`);
    }
    const m = scaleBar(view.scale);
    bar.hidden = !frame;
    bar.style.width = `${m * view.scale}px`;
    bar.textContent = m < 1 ? lenText(m, 1) : lenText(m, 0);
    const tileCredit = ground !== 'none' && frame && agreedTo(mapService(ground))
      ? ground === 'esri' ? [MAP_CREDITS.esri] : [link('https://www.openstreetmap.org/copyright', MAP_CREDITS.osm)] : [];
    const outline = !frame || !buildings.length ? [] : contextLm && !fetched.length ? [MAP_CREDITS.lm]
      : tileCredit.length && ground === 'osm' ? [] : [link('https://www.openstreetmap.org/copyright', t('Buildings {credit}', { credit: MAP_CREDITS.osm }))];
    credit.replaceChildren(...tileCredit, ...(tileCredit.length && outline.length ? [' · '] : []), ...outline);
  }
  function refresh(): void {
    if (closed) return;
    ask();
    draw();
    hint.textContent = !spot ? t('Find your house first: search for the address, or paste latitude and longitude.')
      : buildings.length ? t('Click your building. Drag the house to move it.') : t('Drag the house onto its building.');
    said.replaceChildren(...words());
    next.hidden = !fit;
    if (document.activeElement !== north) north.value = spot ? String(spot.north) : '';
    north.disabled = !spot;
    hand.hidden = legend.hidden = tools.hidden = !spot;          // nothing to turn or show yet
    undo.disabled = !past.length;
    redo.disabled = !future.length;
    use.disabled = !spot;
    here.hidden = !frame || busy || !agreedTo(OVERPASS_HOST) || !unfetched();
    const outside = !!contextPath && !!spot && !!context.length && !contextLm && !same(spot, was) && !covers(context, spot.lat, spot.lon);
    againRow.hidden = !outside;
    editedWords.hidden = !edited;
    if (!outside) again.checked = false;
    else if (!againChosen) again.checked = !edited && agreedTo(OVERPASS_HOST);
    const near = !!spot && fetched.some(([a, b]) => Math.hypot(...toFrame(frameAt(a, b), spot!.lat, spot!.lon)) < 90);
    addRow.hidden = !newPath || !oldRead || !near || !answers.some((f) => f.features.length);
    const replaces = oldFile !== null && !asFetched(oldFile);
    addWords.textContent = replaces ? t('Also save the neighbouring buildings shown here with the house, replacing {file}, which was not left as it is by fetching here.', { file: newPath })
      : t('Also save the neighbouring buildings shown here with the house ({file}), for Show ▸ Neighbouring buildings.', { file: newPath });
    if (!addChosen) add.checked = !addRow.hidden && !replaces;
  }

  // ---- the pointer: pan, pinch, drag the house, turn it, click a building ---------------------------------------
  const points = new Map<number, P2>();
  let drag: { mode: 'pan' | 'house' | 'turn' | 'pinch'; start: P2; last: P2; moved: boolean; before: Spot | null; span?: number } | null = null;
  let offEscape = () => {};
  const local = (e: { clientX: number; clientY: number }): P2 => { const r = map.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const between = () => { const [a, b] = [...points.values()]; return { mid: [(a![0] + b![0]) / 2, (a![1] + b![1]) / 2] as P2, span: Math.hypot(a![0] - b![0], a![1] - b![1]) }; };
  map.addEventListener('pointerdown', (e) => {
    if ((e.target as Element).closest('button, a') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    const p = local(e);
    points.set(e.pointerId, p);
    try { map.setPointerCapture(e.pointerId); } catch { /* the pointer is gone */ }
    (e.target === knob ? knob as unknown as HTMLElement : map).focus({ preventScroll: true });
    if (points.size === 2) {
      if (drag && drag.mode !== 'pan') spot = drag.before;          // a second finger: it was a pinch, not a move
      const two = between();
      drag = { mode: 'pinch', start: two.mid, last: two.mid, moved: true, before: spot, span: two.span };
    } else if (points.size === 1) {
      const on = !!frame && !!spot && inOutline(toGround(view, p[0], p[1]), onMap(main!, spot));
      drag = { mode: e.target === knob ? 'turn' : on ? 'house' : 'pan', start: p, last: p, moved: false, before: spot };
      const seen = view, from = drag.before;
      offEscape();
      offEscape = dragEscape(() => {          // the house and the map back as at the press; the dialog stays (#866)
        if (!drag) return false;
        offEscape();
        points.clear();
        drag = null;
        spot = from;
        view = seen;
        refresh();
        return true;
      });
    }
  });
  map.addEventListener('pointermove', (e) => {
    const p = local(e);
    if (!points.has(e.pointerId)) {
      if (!frame || e.pointerType !== 'mouse') return;
      const i = buildingAt(buildings.map((b) => ringIn(frame!, b)), toGround(view, p[0], p[1]));
      const over = i < 0 ? null : buildings[i]!;
      if (over !== hover) { hover = over; draw(); }
      return;
    }
    points.set(e.pointerId, p);
    if (!drag) return;
    if (drag.mode === 'pinch') {
      if (points.size < 2) return;
      const two = between();
      view = zoomAt(view, two.span / (drag.span || two.span), two.mid[0], two.mid[1]);
      view = { ...view, centre: [view.centre[0] - (two.mid[0] - drag.last[0]) / view.scale, view.centre[1] + (two.mid[1] - drag.last[1]) / view.scale] };
      drag.span = two.span;
      drag.last = two.mid;
      return draw();
    }
    if (!drag.moved && Math.hypot(p[0] - drag.start[0], p[1] - drag.start[1]) < (e.pointerType === 'touch' ? 10 : 4)) return;
    drag.moved = true;
    const dx = (p[0] - drag.last[0]) / view.scale, dy = -(p[1] - drag.last[1]) / view.scale;
    drag.last = p;
    if (drag.mode === 'pan') view = { ...view, centre: [view.centre[0] - dx, view.centre[1] - dy] };
    else if (drag.mode === 'house' && spot) {
      const pose = poseOf(spot), [lat, lon] = fromFrame(frame!, [pose.at[0] + dx, pose.at[1] + dy]);
      spot = { lat, lon, north: spot.north };                      // rounded when let go
      fit = null;
    } else if (drag.mode === 'turn' && spot) {
      const [cx, cy] = toScreen(view, houseMiddle(spot));
      turnTo(Math.atan2(p[0] - cx, -(p[1] - cy)) / RAD);
      fit = null;
    }
    refresh();
  });
  const release = (e: PointerEvent) => {
    if (!points.delete(e.pointerId) || !drag) return;
    if (points.size) return;
    offEscape();
    const done = drag;
    drag = null;
    if (done.mode !== 'pinch' && done.mode !== 'turn' && !done.moved && e.type === 'pointerup' && frame) return choose(toGround(view, done.start[0], done.start[1]));
    if (done.mode === 'house' || done.mode === 'turn') {
      if (spot) spot = tidy(spot);
      if (!same(done.before, spot)) { past.push(done.before); future.length = 0; }
    }
    refresh();
  };
  map.addEventListener('pointerup', release);
  map.addEventListener('pointercancel', release);
  map.addEventListener('wheel', (e) => {
    e.preventDefault();
    const p = local(e);
    view = zoomAt(view, Math.exp(-Math.max(-100, Math.min(100, e.deltaY)) * 0.003), p[0], p[1]);
    refresh();
  }, { passive: false });

  // ---- the keyboard: nothing of it reaches the editor behind -----------------------------------------------------
  dialog.onkeyup = (e) => e.stopPropagation();
  dialog.onkeydown = (e) => {
    e.stopPropagation();
    const target = e.target as Element, typing = target.matches('input[type=text], input[type=search]'), k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'y') && !typing) {
      e.preventDefault();
      return k === 'y' || e.shiftKey ? back(future, past) : back(past, future);
    }
    const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, P2>)[e.key];
    if (!way || !spot || (target !== map && target !== knob)) return;
    e.preventDefault();
    if (target === knob) {
      const by = (e.altKey ? 0.1 : e.shiftKey ? 10 : 1) * (way[0] || way[1]);
      return step(() => turnTo(spot!.north + by));
    }
    const by = e.altKey ? 0.01 : e.shiftKey ? 1 : 0.1;
    step(() => { const pose = poseOf(spot!); spot = spotFrom({ north: spot!.north, at: [pose.at[0] + way[0] * by, pose.at[1] + way[1] * by] }); });
  };

  // ---- Use this position -----------------------------------------------------------------------------------------
  async function save(): Promise<void> {
    if (!spot) return;
    const to = tidy(spot), unchanged = !!was && same(to, tidy(was));
    let note = '', context = '';
    if (!addRow.hidden && add.checked && source && ed.source === source && !ed.designs && ed.alternative === null) {
      const file = merged(answers);
      if (neighbourCount(file, { ...to, anchor }, house!.site.plot)) {
        use.disabled = true;
        const stored = await keep(source, newPath, fileBytes(stamped(file, RADIUS)), 'neighbours.geojson');
        neighbourFileChanged();
        if (closed) return;
        context = newPath;
        note = stored.written ? t('The neighbouring buildings are saved with the house.') : t('It could not be written beside the house: a project archive takes it along.');
      } else note = t('No neighbouring buildings were found round the house: none were saved.');
    }
    if (!againRow.hidden && again.checked && contextPath && source && ed.source === source && !ed.designs && safeRelativePath(contextPath)) {
      use.disabled = true;
      status.textContent = t('Getting building outlines…');
      try {
        agreeTo(OVERPASS_HOST);
        const got = await fetchBuildings(to.lat, to.lon);
        if (closed) return;
        const stored = await keep(source, contextPath, fileBytes(stamped(got.file as Collection, RADIUS)), 'neighbours.geojson');
        neighbourFileChanged();
        note = stored.written ? t('The neighbouring buildings were fetched again.') : t('The neighbouring buildings were fetched again. This browser cannot write them beside the house: a project archive takes them along.');
      } catch {
        note = t('The neighbouring buildings could not be fetched: the old ones are kept.');
      }
      if (closed) return;
    }
    if (ed.source !== source) return close();
    if (!unchanged || context) {
      const change = { lat: to.lat, lon: to.lon, north_deg: to.north, ...(anchor[0] || anchor[1] ? { anchor } : {}) };
      const refused = editRefusal(ed, ed.edit((d) => { applyCommands(d, [{ op: 'site.set', ...(unchanged ? {} : { geo: change }), ...(context ? { context } : {}) } as EditCommand]); }));
      if (refused) { status.textContent = typeof refused === 'string' ? refused : refused.message; use.disabled = false; return; }
    }
    if (context) setNeighboursShown(true);
    close();
    if (!unchanged) ed.toast([t('The house is placed on the map. Undo takes it back.'), note].filter(Boolean).join(' '));
    else if (note) ed.toast(note);
  }

  // ---- open ------------------------------------------------------------------------------------------------------
  const size = new ResizeObserver(() => {
    const w = map.clientWidth, height = map.clientHeight;
    if (!w || !height) return;
    const first = !map.dataset.ready;
    view = { ...view, w, h: height };
    if (first) { recentre(); map.dataset.ready = '1'; }
    refresh();
  });
  dialog.onclose = () => { closed = true; size.disconnect(); dialog.remove(); };
  document.body.append(dialog);
  dialog.showModal();
  size.observe(map);
  (spot ? map : address).focus({ preventScroll: true });
  refresh();
  void load();
  void lmStatus().then((st) => {
    if (!st?.configured || closed || groundPick.querySelector('[value=lm]')) return;
    groundPick.insertBefore(h('option', { value: 'lm' }, t('Orthophoto (Lantmäteriet, Sweden)')), groundPick.lastElementChild);
    groundPick.value = ground;
  });
  if (ground === 'lm') { groundPick.insertBefore(h('option', { value: 'lm' }, t('Orthophoto (Lantmäteriet, Sweden)')), groundPick.lastElementChild); groundPick.value = 'lm'; }
  // a file already where the kept outlines would go (removed from the house earlier, or somebody's own)
  if (newPath && source) void source.readFile(newPath).then((b) => new TextDecoder().decode(b), () => null).then((text) => { oldFile = text; oldRead = true; refresh(); });
  // the neighbours the house already has, from its own folder: nothing is fetched
  if (contextPath && source) void source.readFile(contextPath).then((bytes) => {
    if (closed) return;
    const json = JSON.parse(new TextDecoder().decode(bytes));
    contextLm = String(json?.source ?? '').includes('Lantmäteriet');
    edited = !asFetched(new TextDecoder().decode(bytes));
    context = buildingsOf(json);
    buildings = addBuildings(context, buildings);
    refresh();
  }).catch(() => { if (!closed) status.textContent = t('The neighbouring buildings kept with the house could not be read.'); });
}

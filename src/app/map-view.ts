// The map that "Place on the map…" (#742) and "The building your home is in" (#917) share: tiles and building outlines
// over a point on the ground, the question before anything is fetched, Find the place, panning, zooming and pinching.
// What lies on the map, what a click does and what can be dragged is the dialog's own (MapHost).
//
// - Nothing is fetched before a yes: tiles (render-map.ts's services and its memory of the yes) and building outlines
//   (place-map-data.ts).
// - Coordinates and addresses are private: nothing here logs them or puts them in the page's address or an error.
import { dragEscape } from './drag-escape.ts';
import { geoProblem, tileUrl, type SiteGeo } from '../core/geo.ts';
import { addBuildings, buildingAt, buildingsOf, frameAt, fromFrame, ringIn, toFrame, type MapBuilding } from '../core/map-buildings.ts';
import { lenText } from '../core/display-units.ts';
import type { P2 } from '../core/spec.ts';
import { lang, t } from './i18n.ts';
import { h } from './panel.ts';
import { connected, readPair } from './panel-place.ts';
import { ESRI_TERMS, MAP_CREDITS, agreeTo, agreedTo, lmStatus, mapService, mapSource, mapTiles, tileHost, type MapSource } from './render-map.ts';
import type { Collection } from './neighbour-file.ts';
import { fetchBuildings, OVERPASS_HOST, searchAddress, type Place } from './place-map-data.ts';
import type { Source } from './files.ts';
import { scaleBar, tilesInView, toGround, toScreen, zoomAt, MAX_TILE_ZOOM, type View } from './place-map-logic.ts';

type Ground = MapSource | 'none';
export const link = (href: string, text: string) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
export const button = (text: string, fn: () => void, attrs: Record<string, string> = {}): HTMLButtonElement => {
  const b = h('button', { type: 'button', ...attrs }, text) as HTMLButtonElement;
  b.onclick = fn;
  return b;
};
/** An outline as an SVG path, seen in a view. */
export const pathIn = (view: View, ring: readonly P2[]): string => 'M' + ring.map((p) => toScreen(view, p).map((v) => v.toFixed(1)).join(' ')).join('L') + 'Z';

/** Something on the map that is dragged. */
export interface Grab {
  /** `p`: on the screen; `dx`, `dy`: metres east and north since the last. */
  move(p: P2, dx: number, dy: number): void;
  /** let go; true: a press that did not move is no click on the map either */
  end(moved: boolean): boolean;
  /** as at the press again: Escape, or a second finger */
  cancel(): void;
}
export interface MapHost {
  /** the map's name for a screen reader */
  label: string;
  /** the words of the button that shows what the dialog is about */
  centreWords: string;
  centre(): void;
  /** is there something to go to and to draw: else the tools wait */
  placed(): boolean;
  /** what lies over the buildings, as SVG */
  overlay(): string;
  chosen(): MapBuilding | null;
  /** after each drawing, and after everything else has been looked over */
  drawn?(): void;
  refreshed?(): void;
  /** a place was found or typed: the map is there already */
  located(lat: number, lon: number): void;
  click(at: P2): void;
  grab?(e: PointerEvent, p: P2): Grab | null;
  /** what to do when the map has no buildings here, when it does not answer, and when it was asked again and did not */
  words: { none: string; silent: string; still: string };
}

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

export interface MapView {
  /** where the maths is done; null until there is somewhere to be */
  frame: SiteGeo | null;
  view: View;
  buildings: MapBuilding[];
  streets: [number, number][][];
  /** what the map says of a building: its floors, height and roof, where it does */
  told(b: MapBuilding): Record<string, string>;
  /** the buildings come from Lantmäteriet's file kept with the house */
  contextLm: boolean;
  /** where outlines were asked for, and what was answered */
  readonly fetched: [number, number][];
  readonly answers: Collection[];
  readonly map: HTMLElement;
  /** over the map: the dialog's own SVG */
  readonly svg: SVGSVGElement;
  readonly hint: HTMLElement;
  readonly status: HTMLElement;
  /** the parts for the dialog's side */
  readonly consent: HTMLElement;
  readonly find: HTMLDetailsElement;
  readonly address: HTMLInputElement;
  readonly background: HTMLElement;
  locate(lat: number, lon: number): void;
  draw(): void;
  refresh(): void;
  /** the dialog is on screen; `first`: when the map has got its size */
  open(first: () => void): void;
  /** The neighbours kept with the house, from its own folder: nothing is fetched. Null when they cannot be read. */
  kept(source: Source, path: string): Promise<{ text: string; buildings: MapBuilding[] } | null>;
  close(): void;
}

export function createMapView(host: MapHost, start: { lat: number; lon: number } | null): MapView {
  let ground: Ground = mapSource() === 'custom' ? 'osm' : mapSource();
  let esriZoom = MAX_TILE_ZOOM, busy = false, tilesFailed = false, closed = false;
  let hover: MapBuilding | null = null;
  const told = new Map<number, Record<string, string>>();

  const map = h('div', { class: 'pm-map', tabindex: '0', 'aria-label': host.label });
  const tiles = h('div', { class: 'pm-tiles', 'aria-hidden': 'true' });
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg'), world = document.createElementNS(NS, 'g');
  svg.setAttribute('class', 'pm-draw');
  svg.append(world);
  const hint = h('div', { class: 'pm-hint' }), credit = h('div', { class: 'pm-credit' }), bar = h('div', { class: 'pm-scale' });
  const zoom = (f: number) => { m.view = zoomAt(m.view, f); draw(); };
  const tools = h('div', { class: 'pm-tools' },
    button('+', () => zoom(1.5), { 'aria-label': t('Zoom in'), title: t('Zoom in') }),
    button('−', () => zoom(1 / 1.5), { 'aria-label': t('Zoom out'), title: t('Zoom out') }),
    button(host.centreWords, () => { host.centre(); draw(); }, { 'data-pm': 'centre' }));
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
  find.open = !start;

  /** Go to a place: the map there. */
  function locate(lat: number, lon: number): void {
    m.frame = frameAt(lat, lon);
    m.view = { ...m.view, centre: [0, 0], scale: Math.max(2, Math.min(8, m.view.scale)) };
    tiles.replaceChildren();
    tilesFailed = false;
    esriZoom = MAX_TILE_ZOOM;
    status.textContent = '';
    find.open = false;
    host.located(lat, lon);
    void load();
  }

  // ---- what is fetched -----------------------------------------------------------------------------------------
  /** Where the outlines were not asked for yet: the middle of the view is well outside every earlier circle. */
  const unfetched = (): [number, number] | null => {
    if (!m.frame) return null;
    const [lat, lon] = fromFrame(m.frame, m.view.centre);
    return m.fetched.some(([a, b]) => Math.hypot(...toFrame(frameAt(a, b), lat, lon)) < 90) ? null : [lat, lon];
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
      m.streets = [...m.streets, ...got.streets];
      for (const b of list) if (b.id !== undefined && b.tags) told.set(b.id, b.tags);      // more than a kept file may have
      m.answers.push(got.file as Collection);
      m.fetched.push(at);
      m.buildings = addBuildings(m.buildings, list);
      status.textContent = list.length ? '' : host.words.none;
    } catch {
      if (closed) return;
      status.textContent = asked ? host.words.still : host.words.silent;
    }
    busy = false;
    refresh();
  }

  /** What the person is asked before the map and the outlines are fetched; empty when there is nothing to ask. */
  function ask(): void {
    const service = ground === 'none' ? null : mapService(ground);
    const wantTiles = !!service && !agreedTo(service), wantOutlines = !agreedTo(OVERPASS_HOST);
    consent.hidden = !m.frame || (!wantTiles && !wantOutlines);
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
  function drawTiles(): void {
    const show = m.frame && ground !== 'none' && agreedTo(mapService(ground));
    const want = show ? tilesInView(m.frame!, m.view, 64, ground === 'esri' ? esriZoom : MAX_TILE_ZOOM) : [];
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
    const { frame, view } = m, chosen = host.chosen();
    let s = '';
    if (frame) {
      if (ground === 'none') for (const l of m.streets) s += `<path class="pm-street" d="M${l.map(([a, b]) => toScreen(view, toFrame(frame, a, b)).map((v) => v.toFixed(1)).join(' ')).join('L')}"/>`;
      for (const b of m.buildings) s += `<path class="pm-building${chosen === b ? ' chosen' : hover === b ? ' hover' : ''}" d="${pathIn(view, ringIn(frame, b))}"/>`;
      s += host.overlay();
    }
    world.innerHTML = s;
    const step = scaleBar(view.scale);
    bar.hidden = !frame;
    bar.style.width = `${step * view.scale}px`;
    bar.textContent = step < 1 ? lenText(step, 1) : lenText(step, 0);
    const tileCredit = ground !== 'none' && frame && agreedTo(mapService(ground))
      ? ground === 'esri' ? [MAP_CREDITS.esri] : ground === 'lm' ? [MAP_CREDITS.lm] : [link('https://www.openstreetmap.org/copyright', MAP_CREDITS.osm)] : [];
    const outline = !frame || !m.buildings.length ? [] : m.contextLm && !m.fetched.length ? [MAP_CREDITS.lm]
      : tileCredit.length && ground === 'osm' ? [] : [link('https://www.openstreetmap.org/copyright', t('Buildings {credit}', { credit: MAP_CREDITS.osm }))];
    credit.replaceChildren(...tileCredit, ...(tileCredit.length && outline.length ? [' · '] : []), ...outline);
    host.drawn?.();
  }
  function refresh(): void {
    if (closed) return;
    ask();
    draw();
    tools.hidden = !host.placed();
    here.hidden = !m.frame || busy || !agreedTo(OVERPASS_HOST) || !unfetched();
    host.refreshed?.();
  }

  // ---- the pointer: pan, pinch, what the dialog drags, a building clicked ---------------------------------------
  const points = new Map<number, P2>();
  let drag: { mode: 'pan' | 'pinch' | 'grab'; grab: Grab | null; start: P2; last: P2; moved: boolean; span?: number } | null = null;
  let offEscape = () => {};
  const local = (e: { clientX: number; clientY: number }): P2 => { const r = map.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const between = () => { const [a, b] = [...points.values()]; return { mid: [(a![0] + b![0]) / 2, (a![1] + b![1]) / 2] as P2, span: Math.hypot(a![0] - b![0], a![1] - b![1]) }; };
  map.addEventListener('pointerdown', (e) => {
    if ((e.target as Element).closest('button, a') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    const p = local(e);
    points.set(e.pointerId, p);
    try { map.setPointerCapture(e.pointerId); } catch { /* the pointer is gone */ }
    const at = (e.target as Element).closest<SVGElement>('[tabindex]');
    (at && map.contains(at) ? at as unknown as HTMLElement : map).focus({ preventScroll: true });
    if (points.size === 2) {
      drag?.grab?.cancel();                                         // a second finger: it was a pinch, not a move
      const two = between();
      drag = { mode: 'pinch', grab: null, start: two.mid, last: two.mid, moved: true, span: two.span };
    } else if (points.size === 1) {
      const grab = m.frame ? host.grab?.(e, p) ?? null : null;
      drag = { mode: grab ? 'grab' : 'pan', grab, start: p, last: p, moved: false };
      const seen = m.view;
      offEscape();
      offEscape = dragEscape(() => {          // what was dragged and the map back as at the press; the dialog stays (#866)
        if (!drag) return false;
        offEscape();
        points.clear();
        drag.grab?.cancel();
        drag = null;
        m.view = seen;
        refresh();
        return true;
      });
    }
  });
  map.addEventListener('pointermove', (e) => {
    const p = local(e);
    if (!points.has(e.pointerId)) {
      if (!m.frame || e.pointerType !== 'mouse') return;
      const i = buildingAt(m.buildings.map((b) => ringIn(m.frame!, b)), toGround(m.view, p[0], p[1]));
      const over = i < 0 ? null : m.buildings[i]!;
      if (over !== hover) { hover = over; draw(); }
      return;
    }
    points.set(e.pointerId, p);
    if (!drag) return;
    if (drag.mode === 'pinch') {
      if (points.size < 2) return;
      const two = between(), view = zoomAt(m.view, two.span / (drag.span || two.span), two.mid[0], two.mid[1]);
      m.view = { ...view, centre: [view.centre[0] - (two.mid[0] - drag.last[0]) / view.scale, view.centre[1] + (two.mid[1] - drag.last[1]) / view.scale] };
      drag.span = two.span;
      drag.last = two.mid;
      return draw();
    }
    if (!drag.moved && Math.hypot(p[0] - drag.start[0], p[1] - drag.start[1]) < (e.pointerType === 'touch' ? 10 : 4)) return;
    drag.moved = true;
    const dx = (p[0] - drag.last[0]) / m.view.scale, dy = -(p[1] - drag.last[1]) / m.view.scale;
    drag.last = p;
    if (drag.grab) drag.grab.move(p, dx, dy);
    else m.view = { ...m.view, centre: [m.view.centre[0] - dx, m.view.centre[1] - dy] };
    refresh();
  });
  const release = (e: PointerEvent) => {
    if (!points.delete(e.pointerId) || !drag) return;
    if (points.size) return;
    offEscape();
    const done = drag, handled = done.grab?.end(done.moved) ?? false;
    drag = null;
    if (done.mode !== 'pinch' && !handled && !done.moved && e.type === 'pointerup' && m.frame) return host.click(toGround(m.view, done.start[0], done.start[1]));
    refresh();
  };
  map.addEventListener('pointerup', release);
  map.addEventListener('pointercancel', release);
  map.addEventListener('wheel', (e) => {
    e.preventDefault();
    const p = local(e);
    m.view = zoomAt(m.view, Math.exp(-Math.max(-100, Math.min(100, e.deltaY)) * 0.003), p[0], p[1]);
    refresh();
  }, { passive: false });

  const offerLm = () => {
    if (groundPick.querySelector('[value=lm]')) return;
    groundPick.insertBefore(h('option', { value: 'lm' }, t('Orthophoto (Lantmäteriet, Sweden)')), groundPick.lastElementChild);
    groundPick.value = ground;
  };
  let size: ResizeObserver | null = null;
  const m: MapView = {
    frame: start ? frameAt(start.lat, start.lon) : null,
    view: { centre: [0, 0], scale: 6, w: 600, h: 400 },
    buildings: [], streets: [], contextLm: false, fetched: [], answers: [],
    map, svg, hint, status, consent, find, address,
    background: h('section', {}, h('div', { class: 'pm-line' }, h('label', {}, t('Background')), groundPick), here, status),
    locate, draw, refresh,
    told: (b) => ({ ...b.tags, ...(b.id !== undefined ? told.get(b.id) : {}) }),
    async kept(source, path) {
      try {
        const text = new TextDecoder().decode(await source.readFile(path));
        if (closed) return null;
        const json = JSON.parse(text), buildings = buildingsOf(json);
        m.contextLm = String(json?.source ?? '').includes('Lantmäteriet');
        m.buildings = addBuildings(buildings, m.buildings);
        return { text, buildings };
      } catch {
        if (!closed) status.textContent = t('The neighbouring buildings kept with the house could not be read.');
        return null;
      }
    },
    open(first) {
      size = new ResizeObserver(() => {
        const w = map.clientWidth, height = map.clientHeight;
        if (!w || !height) return;
        const isFirst = !map.dataset.ready;
        m.view = { ...m.view, w, h: height };
        if (isFirst) { first(); map.dataset.ready = '1'; }
        refresh();
      });
      size.observe(map);
      refresh();
      void load();
      void lmStatus().then((st) => { if (st?.configured && !closed) offerLm(); });
      if (ground === 'lm') offerLm();
    },
    close() { closed = true; size?.disconnect(); },
  };
  return m;
}

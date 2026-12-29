// What "Place on the map…" asks of the network (#742): building outlines from OpenStreetMap through the Overpass API
// (the same query as `geo fetch-context`) and, only when Search is pressed, an address from OpenStreetMap's
// Nominatim. One request at a time and at least a second apart, answers kept for the page. Nothing here is logged,
// and no error carries an address or a coordinate.
import { overpassQuery, overpassToGeoJSON } from '../core/geo.ts';
import { onlyBuildings, placeQuery, streetsOf } from '../core/map-buildings.ts';

export const OVERPASS = 'https://overpass-api.de/api/interpreter';
export const OVERPASS_HOST = 'overpass-api.de';
export const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
/** How far round a point the outlines are asked for, metres (`geo fetch-context`'s usual radius). */
export const RADIUS = 150;
/** The furthest the editor asks for (#894): the service is free and shared. */
export const MOST_RADIUS = 500;

let chain: Promise<unknown> = Promise.resolve(), last = 0;
/** One after another, a second apart: what both services ask of those who use them. */
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const next = chain.then(async () => {
    const wait = last + 1000 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try { return await run(); } finally { last = Date.now(); }
  });
  chain = next.catch(() => {});
  return next;
}

const answers = new Map<string, Promise<unknown>>();
function once<T>(key: string, run: () => Promise<T>, fresh = false): Promise<T> {
  if (fresh) answers.delete(key);
  let p = answers.get(key) as Promise<T> | undefined;
  if (!p) {
    answers.set(key, p = inTurn(run));
    p.catch(() => answers.delete(key));                 // a refused request may be asked again
  }
  return p;
}

/** The buildings within RADIUS metres of a point, as GeoJSON with its credit, the streets there and what the map says of each building. `fresh`: asked
 *  again, not from what the page kept (#794). A larger `radius` asks for the buildings only (#894). */
export const fetchBuildings = (lat: number, lon: number, fresh = false, radius = RADIUS): Promise<{ file: ReturnType<typeof overpassToGeoJSON> & { attribution: string }; streets: [number, number][][] }> =>
  once(`b ${lat.toFixed(4)} ${lon.toFixed(4)}${radius > RADIUS ? ` ${radius}` : ''}`, async () => {
    const r = await fetch(OVERPASS, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'data=' + encodeURIComponent((radius > RADIUS ? overpassQuery : placeQuery)(lat, lon, radius)), credentials: 'omit', signal: AbortSignal.timeout(25000) });
    if (!r.ok) throw new Error(String(r.status));
    const answer = await r.json();
    if (answer?.remark && !answer.elements?.length) throw new Error('unfinished');      // timed out there: not "no buildings"
    return { file: { ...overpassToGeoJSON(onlyBuildings(answer)), attribution: 'Map data © OpenStreetMap contributors, ODbL 1.0 (openstreetmap.org/copyright)' }, streets: streetsOf(answer) };
  }, fresh);

export interface Place { name: string; lat: number; lon: number }
/** Up to five places for an address. */
export const searchAddress = (query: string, language: string): Promise<Place[]> =>
  once(`a ${language} ${query.trim().toLowerCase()}`, async () => {
    const r = await fetch(`${NOMINATIM}?${new URLSearchParams({ format: 'jsonv2', limit: '5', 'accept-language': language, q: query.trim() })}`, { credentials: 'omit', signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(String(r.status));
    const list = await r.json() as { display_name?: unknown; lat?: unknown; lon?: unknown }[];
    return (Array.isArray(list) ? list : []).flatMap((p) => {
      const lat = Number(p?.lat), lon = Number(p?.lon);
      return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 85 && Math.abs(lon) <= 180 ? [{ name: String(p.display_name ?? ''), lat, lon }] : [];
    });
  });

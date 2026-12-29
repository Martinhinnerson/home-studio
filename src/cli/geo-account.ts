// `geo account` (#928): what the owner's Lantmäteriet account can give, before anything of a house is fetched. Each
// product is ordered and approved alone on Geotorget, so each is asked with the smallest question there is: a service
// about one public square in Stockholm, a file for its first byte. Nothing of any house is sent, no house is read, and
// neither the account nor the service's own texts are printed.
import { lmFile, lmTileUrl, loadLm } from '../app/map-lm-api.ts';
import { CRS, latLonToTile, latLonToTm } from '../core/geo.ts';
import type { Rect } from '../core/spec.ts';
import { LM_DTM_COLLECTION, LM_STAC_URL } from '../io/elevation-sources.ts';
import { buildingSearch, isPhotoCollection, LM_BUILDING_FILES, LM_BUILDINGS, LM_BUILDINGS_URL, LM_HEIGHTS, LM_PARCEL_FILES, LM_PARCELS, LM_PARCELS_URL, LM_PHOTO_STAC, LM_PHOTOS, LM_VECTOR_STAC, lmHowTo, parcelCollection, parcelItemsQuery } from '../io/lantmateriet.ts';
import { BUILDINGS_COLLECTION } from './lm-buildings-file.ts';
import { lmOwn, stacSearch, trimmed, type AskDeps } from './lm-files.ts';

/** Stortorget, a public square in Stockholm: the same question whoever asks. */
const SQUARE = { lat: 59.32507, lon: 18.07078 };
const HOST = 'https://api.lantmateriet.se';

type State = 'answers' | 'not ordered' | 'login refused' | 'no answer' | 'unclear' | 'not asked';
export interface ProductState { product: string; kind: 'direct' | 'download'; gives: string; command: string; state: State; status?: number; note?: string }

/** `endpoint` stands in for https://api.lantmateriet.se (tests). */
export async function accountReport(deps: AskDeps = {}, endpoint?: string): Promise<Record<string, unknown>> {
  const at = (url: string) => (endpoint ? trimmed(endpoint) + url.slice(HOST.length) : url);
  const c = loadLm(), known = !!c?.username;
  const auth: Record<string, string> = known ? { authorization: 'Basic ' + Buffer.from(`${c!.username}:${c!.password}`).toString('base64') } : {};
  const ask = async (url: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) =>
    (deps.fetch ?? fetch)(url, { ...init, headers: { ...auth, 'user-agent': 'home-studio', ...init.headers }, redirect: 'error', signal: AbortSignal.timeout(deps.timeoutMs ?? 20000) });
  const only = async (r: Response): Promise<number> => { await r.body?.cancel(); return r.status; };
  const { lat, lon } = SQUARE, near: Rect = [lon - 1e-4, lat - 1e-4, lon + 1e-4, lat + 1e-4];
  /** The first byte of a file that the catalogue lists there. */
  const file = async (base: string, collection: string | undefined): Promise<number | string> => {
    const items = await stacSearch(at(base), near, collection, deps, collection ? 1 : 100);
    const href = (collection ? items : items.filter((i) => isPhotoCollection(i.collection))).map((i) => i.assets?.data?.href).find((h) => typeof h === 'string');
    if (!href) return 'the catalogue lists no file to try';
    const url = new URL(href, at(base) + '/').href;
    return lmOwn(url, at(base)) ? only(await ask(url, { headers: { range: 'bytes=0-0' } })) : 'the catalogue\'s file is not at Lantmäteriet: not asked';
  };
  const todo: (Omit<ProductState, 'state'> & { ask: () => Promise<number | string> })[] = [
    { product: LM_BUILDINGS, kind: 'direct', gives: 'the buildings round a point', command: 'geo <house> fetch-context --source lantmateriet',
      ask: async () => only(await ask(`${at(LM_BUILDINGS_URL)}/referens/geometri`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(buildingSearch(latLonToTm(lat, lon, CRS.sweref99tm), 30)) })) },
    { product: LM_PARCELS, kind: 'direct', gives: 'the property line', command: 'geo <house> fetch-boundary',
      ask: async () => {
        const r = await ask(`${at(LM_PARCELS_URL)}/collections?f=json`, { headers: { accept: 'application/json' } });
        if (!r.ok) return only(r);
        // the list of collections may be open: the areas themselves are what is ordered
        let id: string;
        try { id = parcelCollection(await r.json()); } catch { return 'it answers, but its property areas were not recognised'; }
        return only(await ask(`${at(LM_PARCELS_URL)}/collections/${encodeURIComponent(id)}/items?${parcelItemsQuery(lat, lon)}`, { headers: { accept: 'application/json' } }));
      } },
    { product: 'Ortofoto Visning', kind: 'direct', gives: 'the orthophoto on the map in the editor', command: 'the editor: Show ▸ Map on the ground, Underlay ▸ From map',
      ask: async () => {
        const t = latLonToTile(lat, lon, 17), key = c!.url.includes('{key}');
        const r = await (deps.fetch ?? fetch)(lmTileUrl(c!.url, 17, Math.floor(t.x), Math.floor(t.y), key ? c!.password : ''), { headers: { accept: 'image/*', 'user-agent': 'home-studio', ...(key ? {} : auth) }, redirect: 'error', signal: AbortSignal.timeout(deps.timeoutMs ?? 20000) });
        const picture = /^image\//.test(r.headers.get('content-type') ?? ''), status = await only(r);
        return r.ok && !picture ? 'it answers with something that is not a picture: check the address in the settings' : status;
      } },
    { product: LM_BUILDING_FILES, kind: 'download', gives: 'the same buildings, as one file a municipality', command: 'geo <house> fetch-context --source lantmateriet (when Byggnad Direkt answers 403, or with --product download)', ask: () => file(LM_VECTOR_STAC, BUILDINGS_COLLECTION) },
    { product: LM_PARCEL_FILES, kind: 'download', gives: 'property lines, as one file a municipality', command: 'none reads it yet: open it in a map program and bring the line in with import-parcel', ask: () => file(LM_VECTOR_STAC, 'fastighetsindelning') },
    { product: LM_HEIGHTS, kind: 'download', gives: 'the ground\'s heights, 1 m', command: 'geo <house> fetch-heights', ask: () => file(LM_STAC_URL, LM_DTM_COLLECTION) },
    { product: LM_PHOTOS, kind: 'download', gives: 'aerial photos of several years', command: 'geo <house> fetch-photo', ask: () => file(LM_PHOTO_STAC, undefined) },
  ];
  if (known) console.error(`Asks Lantmäteriet with your account about a public square in Stockholm; nothing of a house is sent.`);
  const products: ProductState[] = [];
  for (const { ask: run, ...p } of todo) {
    if (!known) { products.push({ ...p, state: 'not asked' }); continue; }
    let got: number | string;
    try { got = await run(); } catch { products.push({ ...p, state: 'no answer' }); continue; }
    if (typeof got === 'string') products.push({ ...p, state: 'unclear', note: got });
    else products.push({ ...p, status: got, state: (got >= 200 && got < 300) || got === 416 ? 'answers' : got === 403 ? 'not ordered' : got === 401 ? 'login refused' : 'unclear' });
  }
  // the account is right when one product takes it: then a refused login is a product that is not ordered
  const right = products.some((p) => p.state === 'answers' || p.state === 'not ordered');
  if (right) for (const p of products) if (p.state === 'login refused') { p.state = 'not ordered'; p.note = 'it refuses the login that another product takes'; }
  const names = (s: State) => products.filter((p) => p.state === s).map((p) => p.product);
  const refused = names('login refused').length > 0, missing = names('not ordered');
  return {
    version: 1, command: 'geo account', account: known, ...(known ? { sent: { what: 'the account, to Lantmäteriet, with a question about a public square in Stockholm: nothing of any house' } } : { sent: null }),
    answers: names('answers'), notOrdered: missing, products,
    open: [{ source: 'OpenStreetMap', gives: 'building outlines', command: 'geo <house> fetch-context' }, { source: 'Copernicus GLO-30', gives: 'heights at 30 m, roofs and trees as ground', command: 'geo <house> fetch-heights --source copernicus' }],
    next: !known ? lmHowTo(LM_BUILDINGS, lmFile()) + ' Each product is ordered alone.'
      : refused ? 'Lantmäteriet refuses the login: check the username and password, and that a product is ordered and approved on Geotorget'
        : missing.length ? `order what you need on Geotorget (geotorget.lantmateriet.se): ${missing.join('; ')}` : names('answers').length === products.length ? 'everything answers' : 'see state and note of each product',
  };
}

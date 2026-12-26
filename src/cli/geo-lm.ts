// Asking Lantmäteriet for `geo fetch-context --source lantmateriet` and `geo fetch-boundary` (#694), with the owner's
// account from <config>/lantmateriet.json (the file the orthophoto uses, #692; src/app/map-lm-api.ts). The username and
// password go only into the Authorization header of requests to the service; they are never printed, and Lantmäteriet's
// own error texts are never passed on (they could repeat what was sent). What is asked: src/io/lantmateriet.ts.
import { contextBuildings, CRS, latLonToTm, type SiteGeo } from '../core/geo.ts';
import type { P2 } from '../core/spec.ts';
import { lmFile, loadLm } from '../app/map-lm-api.ts';
import { buildingIds, buildingSearch, buildingsToFeatures, LM_BATCH, lmHowTo, parcelAt, parcelCollection, parcelItemsQuery, type LmFeature, type ParcelFound } from '../io/lantmateriet.ts';

export interface LmDeps { fetch?: typeof fetch; timeoutMs?: number }
const MAX_ANSWER = 32 * 1024 * 1024;

function authorization(product: 'Byggnad Direkt' | 'Fastighetsindelning Direkt'): string {
  const c = loadLm();
  if (!c || !c.username) throw new Error(lmHowTo(product, lmFile()));
  return 'Basic ' + Buffer.from(`${c.username}:${c.password}`).toString('base64');
}

async function ask(url: string, init: RequestInit & { headers: Record<string, string> }, deps: LmDeps): Promise<unknown> {
  const where = (() => { const u = new URL(url); return u.host + u.pathname; })();
  let r: Response;
  try {
    r = await (deps.fetch ?? fetch)(url, { ...init, headers: { accept: 'application/json', 'user-agent': 'home-studio', ...init.headers }, redirect: 'error',
      signal: AbortSignal.timeout(deps.timeoutMs ?? 30000) });
  } catch { throw new Error(`Lantmäteriet did not answer (${where})`); }
  if (!r.ok) {
    const why = r.status === 401 ? ': check the username and password' : r.status === 403 ? ': the account has no access to this product yet (order it on Geotorget)' : '';
    throw new Error(`Lantmäteriet answered ${r.status} (${where})${why}`);
  }
  const text = await r.text();
  if (text.length > MAX_ANSWER) throw new Error(`Lantmäteriet's answer is too large (${where})`);
  try { return JSON.parse(text); } catch { throw new Error(`Lantmäteriet answered with something that is not JSON (${where})`); }
}
const trim = (base: string) => base.replace(/\/+$/, '');

/** The buildings within `radius` metres of the anchor from Byggnad Direkt, as GeoJSON features in longitude and
 *  latitude. Those whose middle is on the plot (the house itself and its sheds) are left out and counted. */
export async function lmBuildings(g: SiteGeo, radius: number, plot: readonly number[], base: string, deps: LmDeps = {}): Promise<{ features: LmFeature[]; own: number }> {
  const headers = { authorization: authorization('Byggnad Direkt'), 'content-type': 'application/json' };
  const at = latLonToTm(g.lat, g.lon, CRS.sweref99tm);
  const ids = buildingIds(await ask(`${trim(base)}/referens/geometri`, { method: 'POST', headers, body: JSON.stringify(buildingSearch(at, radius)) }, deps));
  const features: LmFeature[] = [];
  for (let i = 0; i < ids.length; i += LM_BATCH) {
    const j = await ask(`${trim(base)}/?includeData=basinformation,geometri&srid=3006`, { method: 'POST', headers, body: JSON.stringify(ids.slice(i, i + LM_BATCH)) }, deps);
    features.push(...buildingsToFeatures(j));
  }
  const kept = features.filter((f) => contextBuildings({ type: 'FeatureCollection', features: [f] }, g, { radius: Infinity, plot }).length > 0);
  return { features: kept, own: features.length - kept.length };
}

/** The property area that holds the anchor, from Fastighetsindelning Direkt (OGC API Features). */
export async function lmParcel(g: SiteGeo, base: string, collection: string | undefined, deps: LmDeps = {}): Promise<(ParcelFound & { collection: string }) | { collection: string; candidates: number }> {
  const headers = { authorization: authorization('Fastighetsindelning Direkt') };
  const id = parcelCollection(await ask(`${trim(base)}/collections?f=json`, { headers }, deps), collection);
  const items = await ask(`${trim(base)}/collections/${encodeURIComponent(id)}/items?${parcelItemsQuery(g.lat, g.lon)}`, { headers }, deps);
  const at: P2 = [g.lon, g.lat];
  const found = parcelAt(items, at);
  return found ? { ...found, collection: id } : { collection: id, candidates: ((items as { features?: unknown[] })?.features ?? []).length };
}

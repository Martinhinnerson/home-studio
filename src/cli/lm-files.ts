// Lantmäteriet's download products: files that a STAC catalogue lists (heights #727, buildings #928, aerial photos
// #929). The catalogues answer anyone; the files want the owner's Geotorget account (<config>/lantmateriet.json), one
// ordered product at a time. The username and password go only into the Authorization header of requests to
// Lantmäteriet; they are never printed, nor are the service's own error texts. What the catalogues hold and how that
// is known: docs/map-sources.md.
import type { Rect } from '../core/spec.ts';
import { lmFile, loadLm } from '../app/map-lm-api.ts';
import type { Range } from '../io/cog-window.ts';
import { lmHowTo, type LmProduct } from '../io/lantmateriet.ts';

export interface AskDeps { fetch?: typeof fetch; timeoutMs?: number }
/** The most of one file that is downloaded when its server will not send parts of it. */
export const MOST_WHOLE = 160 * 1024 * 1024;
const MOST_LIST = 32 * 1024 * 1024;
export const MB = (n: number) => `${Math.round(n / 1e5) / 10} MB`;

/** The file is not there. */
export class Missing extends Error {}
/** The service answered, but not with what was asked. */
export class LmRefused extends Error { constructor(message: string, readonly status: number) { super(message); } }

export const hostPath = (url: string) => { const u = new URL(url); return u.host + u.pathname; };
export const trimmed = (base: string) => base.replace(/\/+$/, '');

/** Why Lantmäteriet refused: 403 is a product that is not ordered; 401 may be that too, for the files. */
export const refusal = (status: number, product: string): string =>
  status === 401 ? `: check the username and password, and that "${product}" is ordered and approved on Geotorget (geo account tells which products answer)`
    : status === 403 ? `: the account has no access to "${product}" yet (order it on Geotorget; geo account tells which products answer)` : '';

/** The account as a header, or how to get one. */
export function lmAuthorization(product: LmProduct): Record<string, string> {
  const c = loadLm();
  if (!c || !c.username) throw new Error(lmHowTo(product, lmFile()));
  return { authorization: 'Basic ' + Buffer.from(`${c.username}:${c.password}`).toString('base64') };
}

/** The account goes only to Lantmäteriet: the catalogue's own address, or theirs over https. */
export function lmOwn(url: string, base: string): boolean {
  const u = new URL(url);
  return u.origin === new URL(base).origin || (u.protocol === 'https:' && /(^|\.)lantmateriet\.se$/.test(u.hostname));
}

export interface StacItem { id?: unknown; collection?: unknown; bbox?: unknown; properties?: Record<string, any>; assets?: Record<string, any> }

/** What a catalogue has where a box in longitude and latitude is, page by page. It is asked without the account: the
 *  catalogues are open, and what is open needs no password. */
export async function stacSearch(base: string, lonLat: Rect, collection: string | undefined, deps: AskDeps, limit = 100): Promise<StacItem[]> {
  const root = trimmed(base), where = `${hostPath(root)}/search`, out: StacItem[] = [];
  let url: string | null = `${root}/search?${collection ? `collections=${encodeURIComponent(collection)}&` : ''}bbox=${lonLat.map((v) => v.toFixed(7)).join(',')}&limit=${limit}`;
  for (let page = 0; url && page < 5; page++) {
    let r: Response;
    try {
      r = await (deps.fetch ?? fetch)(url, { headers: { accept: 'application/geo+json, application/json', 'user-agent': 'home-studio' }, redirect: 'error', signal: AbortSignal.timeout(deps.timeoutMs ?? 30000) });
    } catch { throw new Error(`Lantmäteriet did not answer (${where})`); }
    if (!r.ok) throw new LmRefused(`Lantmäteriet's catalogue answered ${r.status} (${where})`, r.status);
    const text = await r.text();
    if (text.length > MOST_LIST) throw new Error(`Lantmäteriet's answer is too large (${where})`);
    let j: any;
    try { j = JSON.parse(text); } catch { throw new Error(`Lantmäteriet answered with something that is not JSON (${where})`); }
    if (!Array.isArray(j?.features)) throw new Error(`Lantmäteriet answered with something that is not a list of STAC items (${where})`);
    out.push(...j.features);
    const next = limit < 100 || !Array.isArray(j.links) ? undefined : j.links.find((l: any) => l?.rel === 'next' && typeof l.href === 'string' && (l.method ?? 'GET') === 'GET');
    url = next && new URL(next.href, root + '/').origin === new URL(root).origin ? new URL(next.href, root + '/').href : null;
  }
  return out;
}

/** Reads parts of a file at `url`. A server that sends the whole file instead is let do it once, with a warning.
 *  `product`: Lantmäteriet's product, whose requests carry the account and follow no redirect. */
export function ranged(url: string, headers: Record<string, string>, deps: AskDeps, who: string, warn: (s: string) => void, product?: string): Range {
  let whole: Uint8Array | null = null;
  const where = hostPath(url);
  return async (start, end) => {
    if (whole) return whole.subarray(start, Math.min(end, whole.length));
    let r: Response;
    try {
      r = await (deps.fetch ?? fetch)(url, { headers: { ...headers, 'user-agent': 'home-studio', range: `bytes=${start}-${end - 1}` }, redirect: product ? 'error' : 'follow',
        signal: AbortSignal.timeout(deps.timeoutMs ?? 60000) });
    } catch { throw new Error(`${who} did not answer (${where})`); }
    if (r.status === 404 || (r.status === 403 && !product)) throw new Missing(where);
    if (r.status === 416) return new Uint8Array(0);
    if (!r.ok) throw new LmRefused(`${who} answered ${r.status} (${where})${product ? refusal(r.status, product) : ''}`, r.status);
    const size = Number(r.headers.get('content-length') ?? NaN);
    if (r.status === 200 && size > MOST_WHOLE) { await r.body?.cancel(); throw new Error(`${who} will not send part of the file, and all of it is ${MB(size)} (${where})`); }
    const bytes = await upTo(r, r.status === 206 ? end - start : MOST_WHOLE, `${who} will not send part of the file, and all of it is too large (${where})`);
    if (r.status === 206) return bytes;
    warn(`${who} does not send parts of files: all of ${where} was downloaded (${MB(bytes.length)})`);
    whole = bytes;
    return whole.subarray(start, Math.min(end, whole.length));
  };
}

/** An answer's bytes, stopped as soon as there are more than `most`. */
async function upTo(r: Response, most: number, tooMuch: string): Promise<Uint8Array> {
  const parts: Uint8Array[] = [], reader = r.body?.getReader();
  let n = 0;
  if (reader) for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > most) { await reader.cancel(); throw new Error(tooMuch); }
    parts.push(value);
  }
  return new Uint8Array(Buffer.concat(parts));
}

/** One whole file of a product. */
export async function lmDownload(url: string, headers: Record<string, string>, product: string, most: number, deps: AskDeps): Promise<Uint8Array> {
  const where = hostPath(url);
  let r: Response;
  try {
    r = await (deps.fetch ?? fetch)(url, { headers: { ...headers, 'user-agent': 'home-studio' }, redirect: 'error', signal: AbortSignal.timeout(deps.timeoutMs ?? 300000) });
  } catch { throw new Error(`Lantmäteriet did not answer (${where})`); }
  if (!r.ok) throw new LmRefused(`Lantmäteriet answered ${r.status} (${where})${refusal(r.status, product)}`, r.status);
  const size = Number(r.headers.get('content-length') ?? NaN), tooMuch = `the file is larger than the ${MB(most)} that are read (${where})`;
  if (size > most) { await r.body?.cancel(); throw new Error(tooMuch); }
  try { return await upTo(r, most, tooMuch); } catch (e) { throw (e as Error).message === tooMuch ? e : new Error(`the download was cut off (${where})`); }
}

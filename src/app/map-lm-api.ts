// Lantmäteriet's orthophoto under the house in Render (#692), through the dev server so the browser never sees the
// owner's credentials. Development only, this computer only, like Home Assistant's settings:
//   GET  /api/map/lm/status          {configured, url?, username?, passwordSaved}: never the password
//   POST /api/map/lm/settings        {url?, username?, password?} saves <config>/lantmateriet.json (0600; no password
//                                    keeps the saved one; {clear: true} removes the file)
//   GET  /api/map/lm/{z}/{x}/{y}     one Web Mercator tile: the configured address is asked, with the credentials
//                                    added here, and only the picture is passed on (never the upstream's error text)
// <config> is HOME_STUDIO_CONFIG, else ~/.config/home-studio.
//
// The address (`url`) is a template. UNVERIFIED: Lantmäteriet's technical description was not reachable when this was
// written; the default is their Ortofoto Visning WMS as listed in the description of version 1.6 (GetMap, layer
// Ortofoto_0.16), asked in EPSG:3857 so a picture covers exactly one tile. Change `url` in the file or the settings when
// their service answers otherwise. Placeholders:
//   {z} {x} {y}     the tile (for a WMTS or XYZ service in Web Mercator)
//   {bbox3857}      the tile's box in Web Mercator metres, minx,miny,maxx,maxy
//   {bbox3006}      the box round the tile in SWEREF 99 TM, easting first (E0,N0,E1,N1, as WMS 1.1.1 SRS=EPSG:3006 wants);
//                   SWEREF's grid is turned a degree or three from Web Mercator's, so tiles asked this way meet less neatly
//   {bbox3006ne}    the same, northing first (WMS 1.3.0 CRS=EPSG:3006)
//   {bbox4326}      longitude and latitude, minlon,minlat,maxlon,maxlat
//   {key}           the password or API key, for services that take it in the address; otherwise the username and
//                   password are sent as HTTP Basic authentication
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { latLonToTm, tileToLatLon } from '../core/geo.ts';
import { configDir, type HaConfigOptions } from '../ha/config.ts';
import { haOriginProblem } from './ha-api.ts';

export const LM_DEFAULT_URL = 'https://maps.lantmateriet.se/ortofoto/wms/v1.3?service=WMS&version=1.1.1&request=GetMap&layers=Ortofoto_0.16'
  + '&styles=&srs=EPSG:3857&bbox={bbox3857}&width=256&height=256&format=image/jpeg';
const SWEREF = { lon0: 15, k0: 0.9996, fe: 500000, fn: 0 };
const MAX_BODY = 8 * 1024;
const MAX_TILE = 4 * 1024 * 1024;

export interface LmConfig { url: string; username: string; password: string }
export const lmFile = (o: HaConfigOptions = {}) => join(configDir(o), 'lantmateriet.json');

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
const fail = (status: number, error: string) => json({ error }, status);

/** The saved settings, or null when there is no password (or key) to use. */
export function loadLm(o: HaConfigOptions = {}): LmConfig | null {
  const f = lmFile(o);
  if (!existsSync(f)) return null;
  try {
    const v = JSON.parse(readFileSync(f, 'utf8'));
    if (typeof v?.password !== 'string' || !v.password) return null;
    return { url: typeof v.url === 'string' && v.url ? v.url : LM_DEFAULT_URL, username: typeof v.username === 'string' ? v.username : '', password: v.password };
  } catch { return null; }
}

/** Why an address cannot be used, or null. */
export function lmUrlProblem(url: string): string | null {
  let u: URL;
  try { u = new URL(url.replace(/\{\w+\}/g, '0')); } catch { return 'the address is not valid'; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'the address must start with https://';
  if (u.username || u.password) return 'put the username and password in their own fields, not in the address';
  if (!/\{(z|bbox3857|bbox3006|bbox3006ne|bbox4326)\}/.test(url)) return 'the address needs {z}/{x}/{y} or a {bbox…} placeholder';
  return null;
}

export function saveLm(input: Record<string, unknown>, o: HaConfigOptions = {}): LmConfig | null {
  const f = lmFile(o);
  if (input.clear === true) { rmSync(f, { force: true }); return null; }
  const old = (() => { try { return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {}; } catch { return {}; } })();
  const url = typeof input.url === 'string' && input.url.trim() ? input.url.trim() : typeof old.url === 'string' && old.url ? old.url : LM_DEFAULT_URL;
  const why = lmUrlProblem(url);
  if (why) throw new Error(why);
  const username = typeof input.username === 'string' ? input.username.trim() : typeof old.username === 'string' ? old.username : '';
  const password = typeof input.password === 'string' && input.password ? input.password : typeof old.password === 'string' ? old.password : '';
  if (!password) throw new Error('enter the password or API key of your Lantmäteriet account');
  if (password.length > 4096 || username.length > 256 || /[\r\n]/.test(password + username)) throw new Error('the username or password is not valid');
  mkdirSync(configDir(o), { recursive: true, mode: 0o700 });
  const tmp = f + '.tmp';
  writeFileSync(tmp, JSON.stringify({ url, username, password }, null, 2) + '\n', { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, f);
  return { url, username, password };
}

/** The address of one tile, with every placeholder filled in. */
export function lmTileUrl(template: string, z: number, x: number, y: number, key = ''): string {
  const [lat1, lon0] = tileToLatLon(x, y, z), [lat0, lon1] = tileToLatLon(x + 1, y + 1, z);
  const R = 6378137, mx = (lon: number) => (lon * Math.PI / 180) * R, my = (lat: number) => R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI / 180) / 2));
  const tm = [[lat0, lon0], [lat0, lon1], [lat1, lon0], [lat1, lon1]].map(([a, b]) => latLonToTm(a!, b!, SWEREF));
  const e0 = Math.min(...tm.map((p) => p[0])), e1 = Math.max(...tm.map((p) => p[0])), n0 = Math.min(...tm.map((p) => p[1])), n1 = Math.max(...tm.map((p) => p[1]));
  const f = (v: number[]) => v.map((n) => +n.toFixed(3)).join(',');
  const fill: Record<string, string> = {
    z: String(z), x: String(x), y: String(y), key: encodeURIComponent(key),
    bbox3857: f([mx(lon0), my(lat0), mx(lon1), my(lat1)]), bbox3006: f([e0, n0, e1, n1]), bbox3006ne: f([n0, e0, n1, e1]),
    bbox4326: [lon0, lat0, lon1, lat1].map((n) => +n.toFixed(8)).join(','),
  };
  return template.replace(/\{(\w+)\}/g, (m, k) => fill[k] ?? m);
}

export interface LmApiOptions extends HaConfigOptions { fetch?: typeof fetch; timeoutMs?: number }

export async function handleLm(req: Request, o: LmApiOptions = {}): Promise<Response> {
  const bad = haOriginProblem(req);
  if (bad) return bad;
  const path = new URL(req.url).pathname.replace(/^\/api\/map\/lm\/?/, '');
  if (path === 'status' && req.method === 'GET') {
    const c = loadLm(o);
    return json({ configured: !!c, ...(c && { url: c.url, username: c.username }), passwordSaved: !!c, defaultUrl: LM_DEFAULT_URL });
  }
  if (path === 'settings' && req.method === 'POST') {
    const raw = await req.text();
    if (raw.length > MAX_BODY) return fail(413, 'request too large');
    let body: Record<string, unknown>;
    try { body = JSON.parse(raw); if (!body || typeof body !== 'object' || Array.isArray(body)) throw 0; } catch { return fail(400, 'body must be a JSON object'); }
    try {
      const c = saveLm(body, o);
      return json({ configured: !!c, ...(c && { url: c.url, username: c.username }), passwordSaved: !!c });
    } catch (e) { return fail(400, (e as Error).message); }
  }
  const t = /^(\d{1,2})\/(\d{1,8})\/(\d{1,8})$/.exec(path);
  if (t && req.method === 'GET') {
    const [z, x, y] = [Number(t[1]), Number(t[2]), Number(t[3])];
    if (z > 22 || x >= 2 ** z || y >= 2 ** z) return fail(400, 'no such tile');
    const c = loadLm(o);
    if (!c) return fail(404, 'Lantmäteriet is not configured');
    const usesKey = c.url.includes('{key}');
    const headers: Record<string, string> = { accept: 'image/*' };
    if (!usesKey) headers.authorization = 'Basic ' + Buffer.from(`${c.username}:${c.password}`).toString('base64');
    let r: Response;
    try {
      r = await (o.fetch ?? fetch)(lmTileUrl(c.url, z, x, y, usesKey ? c.password : ''), { headers, redirect: 'error', signal: AbortSignal.timeout(o.timeoutMs ?? 15000) });
    } catch { return fail(502, 'Lantmäteriet did not answer'); }
    const type = r.headers.get('content-type') ?? '';
    if (!r.ok) return fail(502, `Lantmäteriet answered ${r.status}${r.status === 401 || r.status === 403 ? ': check the username and password' : ''}`);
    if (!/^image\/(png|jpeg|webp)/.test(type)) return fail(502, 'Lantmäteriet answered with something that is not a picture: check the address');
    const bytes = await r.arrayBuffer();
    if (bytes.byteLength > MAX_TILE) return fail(502, 'the picture is too large');
    return new Response(bytes, { headers: { 'content-type': type, 'cache-control': 'private, max-age=86400' } });
  }
  return fail(404, 'not found');
}

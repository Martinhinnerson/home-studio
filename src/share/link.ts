// A shared view that lies somewhere else (#645): the link, the fetch and the file are all untrusted. Nothing from the
// file is ever run: the data is taken out of its text, then copied field by field into a new model and a new .glb that
// hold only what a shared view made here can hold (model.ts). No DOM, so that test/share-link.test.ts can attack it.
import { PATTERNS } from '../geom/materials.ts';
import { packGlb } from '../export/glb.ts';
import { glbJson, type SavedView } from '../viewer/contract.ts';
import { COVER_KINDS, COVER_PARTS, COVERS, MOVING, NUMBERS, ROLES } from './allow.ts';
import { SHARE_MARK } from './files.ts';
import type { ShareModel } from './model.ts';

/** The most a shared view may be, and the most time fetching it may take. */
export const MAX_BYTES = 60 * 1024 * 1024;
export const MAX_MS = 60_000;

export type Why = 'link' | 'unreachable' | 'blocked' | 'redirect' | 'status' | 'large' | 'slow' | 'notshare' | 'folder';
export class ShareError extends Error {
  constructor(readonly why: Why, readonly status = 0) { super(why); }
}
const no = (): never => { throw new ShareError('notshare'); };

// ---------------------------------------------------------------------------------------------
// the link

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

/** An https address (http only to this computer), without a name or password in it. */
export function checkLink(text: string): URL {
  const s = text.trim();
  let url: URL;
  try { url = new URL(s); } catch { throw new ShareError('link'); }
  if (s.length > 2000 || !(url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL.has(url.hostname))) || url.username || url.password) throw new ShareError('link');
  url.hash = '';
  return url;
}

/** The link in the view page's address, `#view=<address>`, escaped or not. */
export function linkFromHash(hash: string): string | null {
  if (!hash.startsWith('#view=')) return null;
  let s = hash.slice(6);
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) try { s = decodeURIComponent(s); } catch { /* as it is */ }
  return s;
}

// ---------------------------------------------------------------------------------------------
// the fetch

async function read(res: Response, limit: number): Promise<string> {
  if (Number(res.headers.get('content-length')) > limit) throw new ShareError('large');
  const reader = res.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder(), parts: string[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > limit) { void reader.cancel().catch(() => {}); throw new ShareError('large'); }
    parts.push(decoder.decode(value, { stream: true }));
  }
  parts.push(decoder.decode());
  return parts.join('');
}

export interface FetchOptions { fetch?: (url: string, init: RequestInit) => Promise<Response>; limit?: number; ms?: number }

/** The text at a checked link. Redirects are refused: they would reach a place the person was not shown. */
export async function fetchText(url: URL, opts: FetchOptions = {}): Promise<string> {
  const get = opts.fetch ?? ((u: string, i: RequestInit) => fetch(u, i));
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), opts.ms ?? MAX_MS);
  const init: RequestInit = { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: stop.signal };
  try {
    const res = await get(url.href, { ...init, redirect: 'manual' });
    if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400) || res.redirected) throw new ShareError('redirect');
    if (!res.ok) throw new ShareError('status', res.status);
    return await read(res, opts.limit ?? MAX_BYTES);
  } catch (e) {
    if (e instanceof ShareError) throw e;
    if (stop.signal.aborted) throw new ShareError('slow');
    // the browser does not say why. If the same address answers a request that may not read the answer, it is there.
    try {
      const probe = await get(url.href, { ...init, mode: 'no-cors' });
      void probe.body?.cancel().catch(() => {});
    } catch { throw new ShareError(stop.signal.aborted ? 'slow' : 'unreachable'); }
    throw new ShareError('blocked');
  } finally { clearTimeout(timer); }
}

/** A linked view: one .html, a folder's house.js, or a folder's page (then its house.js, next to it). */
export async function fetchShare(url: URL, opts: FetchOptions = {}): Promise<ShareModel> {
  const text = await fetchText(url, opts);
  let data = extractData(text);
  if (data === 'folder') data = extractData(await fetchText(new URL('house.js', url), opts));
  if (data === 'folder') return no();
  return validateShare(data);
}

// ---------------------------------------------------------------------------------------------
// the data in the file

const TAG = '<script type="application/json" id="share-data">', PREFIX = 'window.SHARE_DATA=';

/** The data as plain JSON, found by text search; 'folder' for a folder's page, whose data lies in house.js. */
export function extractData(text: string): unknown {
  const s = text.replace(/^﻿/, '');
  let json: string;
  if (s.startsWith(PREFIX)) json = s.slice(PREFIX.length).trimEnd().replace(/;$/, '');
  else {
    const at = s.indexOf(TAG);
    if (at < 0) {
      if (s.includes(SHARE_MARK) && s.includes('<script src="house.js">')) return 'folder';
      return no();
    }
    const end = s.indexOf('</script>', at + TAG.length);
    if (end < 0) return no();
    json = s.slice(at + TAG.length, end);
  }
  try { return JSON.parse(json); } catch { return no(); }
}

// ---------------------------------------------------------------------------------------------
// the shape

type Obj = Record<string, unknown>;
/** Far beyond any house, and near enough that nothing overflows. */
const BIG = 1e7;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const obj = (v: unknown): Obj => (isObj(v) ? v : no());
const own = (o: Obj, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);
const num = (v: unknown): number => (typeof v === 'number' && Math.abs(v) <= BIG ? v : no());
const int = (v: unknown, max: number): number => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max ? v as number : no());
const bool = (v: unknown): boolean => (typeof v === 'boolean' ? v : no());
const text = (v: unknown, max = 500): string => (typeof v === 'string' && v.length <= max ? v : no());
const match = (v: unknown, re: RegExp): string => (typeof v === 'string' && v.length <= 24 && re.test(v) ? v : no());
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) && v.length <= max ? v : no());
const nums = (v: unknown, n: number): number[] => { const a = list(v, n); return a.length === n ? a.map(num) : no(); };

const FLOOR = /^f\d{1,4}$/, ROOM = /^r\d{1,5}$/, ELEMENT = /^e\d{1,6}$/, BUILDING = /^b\d{1,4}$/, VIEW = /^v\d{1,4}$/;

/** Numbers, yes/no and lists of them, with one allowance for the whole file. */
function geometry(budget: { n: number }) {
  const walk = (v: unknown, depth: number): unknown => {
    if (--budget.n < 0) return no();
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return num(v);
    if (depth > 3 || !Array.isArray(v) || v.length > 1e6) return no();
    return v.map((x) => walk(x, depth + 1));
  };
  return (v: unknown): unknown => walk(v, 0);
}

/** The keys of `from` that are there, each through its own check. A null is a key left out (JSON writes NaN so). */
function pick(from: Obj, checks: Record<string, (v: unknown) => unknown>): Obj {
  const out: Obj = {};
  for (const [k, check] of Object.entries(checks)) { const v = own(from, k); if (v !== undefined && v !== null) out[k] = check(v); }
  return out;
}

/** An object whose keys are all of one kind of id; other keys are dropped. */
function byId<T>(v: unknown, re: RegExp, max: number, each: (v: unknown) => T): Record<string, T> {
  const entries = Object.entries(obj(v)).filter(([k]) => k.length <= 24 && re.test(k));
  if (entries.length > max) return no();
  return Object.fromEntries(entries.map(([k, x]) => [k, each(x)]));
}

function cleanTwin(value: unknown): ShareModel['twin'] {
  const t = obj(value), flat = geometry({ n: 5e6 });
  const keys = (o: unknown, names: readonly string[], check: (v: unknown) => unknown) => pick(obj(o), Object.fromEntries(names.map((n) => [n, check])));
  const floors = byId(own(t, 'floors'), FLOOR, 200, (v) => {
    const f = obj(v);
    return {
      name: text(f.name), z: num(f.z),
      ...pick(f, { building: (b) => match(b, BUILDING), frame: (x) => ({ at: nums(obj(x).at, 2), rot: num(obj(x).rot) }) }),
    };
  });
  const floorId = (v: unknown) => (Object.hasOwn(floors, match(v, FLOOR)) ? v as string : no());
  const wall = (v: unknown) => {
    const w = obj(v);
    return pick(w, {
      ...Object.fromEntries(['rect', 'outer', 'z', 'h', 'horiz', 'skin', 'z0', 'line', 'origin', 'angle', 'length', 'thickness', 'sill', 'head', 'door_h'].map((k) => [k, flat])),
      out: (x) => match(x, /^[nsew]$/),
      arc: (x) => keys(x, ['bulge', 'radius', 'centre', 'start', 'sweep', 'length'], flat),
      ops: (x) => list(x, 500).map((op) => { const a = list(op, 3); return [flat(a[0]), flat(a[1]), a[2] === 'window' ? 'window' : 'door']; }),
    });
  };
  const site = obj(t.site);
  return {
    name: text(t.name), floors,
    build: { id: match(obj(t.build).id, /^[0-9a-f]{1,24}$/) },
    lamps: [], motion: [], leaks: [], devices: [], power: [],
    rooms: list(t.rooms, 2000).map((v) => {
      const r = obj(v);
      return { key: match(r.key, ROOM), floor: floorId(r.floor), label: text(r.label), ...pick(r, { center: flat }) };
    }),
    elements: list(t.elements, 5000).map((v) => {
      const e = obj(v);
      return { id: match(e.id, ELEMENT), kind: 'door', floor: floorId(e.floor), name: 'door', outer: !!e.outer, size: keys(e.size, ['width', 'height'], num) };
    }),
    walls: byId(own(t, 'walls'), FLOOR, 200, (v) => list(v, 5000).map(wall)),
    site: pick(site, {
      ...Object.fromEntries(['footprint', 'plot', 'grade', 'center', 'lift', 'outdoor_center'].map((k) => [k, flat])),
      terrain: (x) => {
        const g = obj(x), nx = int(g.nx, 4000), ny = int(g.ny, 4000), h = list(g.h, 1e6);
        if (nx < 2 || ny < 2 || h.length !== nx * ny || !(num(g.step) > 0)) return no();
        return { x0: num(g.x0), y0: num(g.y0), step: num(g.step), nx, ny, h: h.map(num), slope: keys(g.slope, ['w', 'e', 's', 'n'], flat) };
      },
    }),
  };
}

function cleanViews(value: unknown): SavedView[] {
  return list(value, 500).map((x) => {
    const v = obj(x), c = obj(v.camera);
    return {
      id: match(v.id, VIEW), name: text(v.name),
      camera: { position: nums(c.position, 3), target: nums(c.target, 3), ...pick(c, { fov: num }) },
      ...pick(v, { floor: (f) => (f === 'outdoor' || f === 'all' ? f : match(f, FLOOR)), cutaway: bool }),
    } as SavedView;
  });
}

// ---------------------------------------------------------------------------------------------
// the model

const COMPONENT_BYTES: Record<number, number> = { 5123: 2, 5125: 4, 5126: 4 };

/** A node's extras: what model.ts lets through, again. */
function cleanExtras(value: unknown): Obj {
  const x = obj(value), out: Obj = {};
  for (const k of NUMBERS) { const v = own(x, k); if (v !== undefined) out[k] = typeof v === 'boolean' ? v : num(v); }
  const one = (k: string, set: ReadonlySet<string>) => { const v = own(x, k); if (typeof v === 'string' && set.has(v)) out[k] = v; };
  one('role', ROLES); one('kind', MOVING); one('cover', COVERS); one('cover_part', COVER_PARTS);
  return Object.assign(out, pick(x, {
    dir: geometry({ n: 16 }), room: (v) => match(v, ROOM), element: (v) => match(v, ELEMENT), floor: (v) => match(v, FLOOR),
    exterior: (v) => match(v, FLOOR), building: bool, building_name: (v) => match(v, BUILDING),
  }));
}

function cleanMaterial(value: unknown): Obj {
  const m = obj(value), p = obj(m.pbrMetallicRoughness);
  const x = m.extras === undefined ? {} : obj(m.extras), extras: Obj = {};
  if (typeof x.pattern === 'string' && PATTERNS.has(x.pattern)) extras.pattern = x.pattern;
  if (typeof x.cover === 'string' && COVER_KINDS.has(x.cover)) extras.cover = x.cover;
  for (const k of ['scale', 'glass', 'screen']) if (own(x, k) !== undefined) extras[k] = num(x[k]);
  return {
    name: text(m.name, 120),
    pbrMetallicRoughness: { baseColorFactor: nums(p.baseColorFactor, 4), metallicFactor: num(p.metallicFactor), roughnessFactor: num(p.roughnessFactor) },
    ...(m.alphaMode === 'BLEND' ? { alphaMode: 'BLEND' } : {}),
    doubleSided: m.doubleSided !== false,
    ...pick(m, { emissiveFactor: (v) => nums(v, 3) }),
    ...(Object.keys(extras).length ? { extras } : {}),
  };
}

/** The .glb written again from the parts a shared view has: triangles, plain materials, named nodes. No pictures,
 *  no extensions, and a file that names an address anywhere it could be fetched from is refused. */
export function cleanGlb(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 20 || bytes.length > MAX_BYTES) return no();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== bytes.length) return no();
  let g: Obj;
  try { g = obj(glbJson(bytes)); } catch { return no(); }
  const some = (k: string, max: number) => (g[k] === undefined ? [] : list(g[k], max));
  for (const part of [...some('buffers', 1), ...some('images', 0)]) if (obj(part).uri !== undefined) return no();

  const jsonEnd = 20 + view.getUint32(12, true);
  let bin = new Uint8Array(0);
  if (jsonEnd < bytes.length) {
    if (jsonEnd + 8 > bytes.length || view.getUint32(jsonEnd + 4, true) !== 0x004e4942) return no();
    const length = view.getUint32(jsonEnd, true);
    if (jsonEnd + 8 + length !== bytes.length) return no();
    bin = bytes.slice(jsonEnd + 8);
  }

  const bufferViews = some('bufferViews', 3e5).map((v) => {
    const b = obj(v), byteOffset = int(b.byteOffset ?? 0, bin.length), byteLength = int(b.byteLength, bin.length);
    if (b.buffer !== 0 || byteOffset + byteLength > bin.length || byteOffset % 4) return no();
    return { buffer: 0, byteOffset, byteLength, ...(b.target === 34962 || b.target === 34963 ? { target: b.target } : {}) };
  });
  const accessors = some('accessors', 3e5).map((v) => {
    const a = obj(v), size = COMPONENT_BYTES[a.componentType as number] ?? no(), count = int(a.count, 2e7);
    const type = a.type === 'VEC3' ? 'VEC3' : a.type === 'SCALAR' ? 'SCALAR' : no();
    const bv = int(a.bufferView, bufferViews.length - 1);
    if (!count || count * size * (type === 'VEC3' ? 3 : 1) > bufferViews[bv]!.byteLength || (a.byteOffset ?? 0) !== 0) return no();
    return { bufferView: bv, componentType: a.componentType as number, count, type, ...pick(a, { min: (x) => nums(x, 3), max: (x) => nums(x, 3) }) };
  });
  const materials = some('materials', 5000).map(cleanMaterial);
  const corners = (i: unknown, type: string, component?: number) => {
    const at = int(i, accessors.length - 1), a = accessors[at]!;
    return a.type === type && (component === undefined ? a.componentType !== 5126 : a.componentType === component) ? at : no();
  };
  let primitiveCount = 0;
  const meshes = some('meshes', 1e5).map((v) => {
    const m = obj(v);
    return {
      name: text(m.name, 120),
      primitives: list(m.primitives, 5000).map((p) => {
        const q = obj(p), at = obj(q.attributes);
        if (++primitiveCount > 1e5 || (q.mode ?? 4) !== 4) return no();
        const POSITION = corners(at.POSITION, 'VEC3', 5126), NORMAL = corners(at.NORMAL, 'VEC3', 5126), indices = corners(q.indices, 'SCALAR');
        const count = accessors[POSITION]!.count;
        if (accessors[NORMAL]!.count !== count) return no();
        const a = accessors[indices]!, start = bufferViews[a.bufferView]!.byteOffset;
        const values = a.componentType === 5123 ? new Uint16Array(bin.buffer, start, a.count) : new Uint32Array(bin.buffer, start, a.count);
        for (const i of values) if (i >= count) return no();
        return { attributes: { POSITION, NORMAL }, indices, material: int(q.material, materials.length - 1), mode: 4 };
      }),
    };
  });

  const rawNodes = some('nodes', 1e5);
  // a tree: every node has one place in it at most, so nothing goes round in circles
  const used = new Set<number>();
  const child = (i: unknown): number => { const n = int(i, rawNodes.length - 1); if (used.has(n)) return no(); used.add(n); return n; };
  const scene = obj(list(g.scenes, 1)[0]);
  const roots = scene.nodes === undefined ? [] : list(scene.nodes, 1000).map(child);
  const nodes = rawNodes.map((v) => {
    const n = obj(v);
    return {
      name: text(n.name, 120),
      ...pick(n, {
        translation: (x) => nums(x, 3), rotation: (x) => nums(x, 4), scale: (x) => nums(x, 3),
        mesh: (x) => int(x, meshes.length - 1), extras: cleanExtras, children: (x) => list(x, 1e5).map(child),
      }),
    } as Obj & { children?: number[] };
  });
  const walk = (i: number, depth: number): void => { if (depth > 32) no(); for (const c of nodes[i]!.children ?? []) walk(c, depth + 1); };
  for (const r of roots) walk(r, 0);

  const asset = obj(g.asset);
  const json: Obj = {
    asset: { version: '2.0', generator: 'home-studio', extras: { build: { id: match(obj(obj(asset.extras).build).id, /^[0-9a-f]{1,24}$/) } } },
    scene: 0, scenes: [roots.length ? { nodes: roots } : {}],
    ...(nodes.length ? { nodes } : {}), ...(meshes.length ? { meshes } : {}), ...(materials.length ? { materials } : {}),
    ...(accessors.length ? { accessors } : {}), ...(bufferViews.length ? { bufferViews } : {}), ...(bin.length ? { buffers: [{ byteLength: bin.length }] } : {}),
  };
  return packGlb(new TextEncoder().encode(JSON.stringify(json)), bin);
}

function decode(v: unknown): Uint8Array {
  if (typeof v !== 'string' || v.length > MAX_BYTES * 1.4) return no();
  let raw: string;
  try { raw = atob(v); } catch { return no(); }
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** The data of a file as a model to show. The words of the page are not taken from the file at all. */
export function validateShare(data: unknown): ShareModel {
  const d = obj(data);
  return { name: text(own(d, 'name')), twin: cleanTwin(own(d, 'twin')), views: cleanViews(own(d, 'views')), glb: cleanGlb(decode(own(d, 'glb'))), security: 0 };
}

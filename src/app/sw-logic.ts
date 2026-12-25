// What the published site's service worker does (#632), apart from the browser's events (sw.ts), so that it can be
// tested. tools/site.ts writes the list of files with the hash of each. A page is only ever given files with
// exactly those hashes: old and new files are never mixed. Everything else (houses, API answers, other sites on the
// origin) is left alone.

/** A file of the site: the first 16 hex digits of its SHA-256, and its size in bytes. */
export type Listed = [hash: string, bytes: number];
export interface SiteFiles {
  version: string;
  /** kept from the first visit: what the editor and the examples need */
  shell: Record<string, Listed>;
  /** kept when first used: library models, their pictures and the PDF reader */
  later: Record<string, Listed>;
  /** the most the `later` files may take, in bytes */
  limit: number;
}
/** Messages from the page (pwa.ts), each answered on the port it comes with. */
export type ToOffline = { type: 'hs-version' } | { type: 'hs-activate' } | { type: 'hs-claim'; version: string };
/** Sent to a page when a file could not be had: no network, or the site has another version of it by now. */
export type FromOffline = { type: 'hs-missing'; path: string; why: 'offline' | 'changed' };

export type Kind = 'page' | 'shell' | 'later' | 'absent' | 'pass';
type Req = { method: string; url: string; mode?: string };

export const cachePrefix = (scope: string): string => `home-studio:${new URL(scope).pathname}:`;
export const shellCache = (scope: string, version: string): string => `${cachePrefix(scope)}shell:${version}`;
export const laterCache = (scope: string): string => `${cachePrefix(scope)}later`;

/** What to do with a request, and which file of the site it is for. */
export function route(req: Req, scope: string, files: Pick<SiteFiles, 'shell' | 'later'>): { kind: Kind; path: string } {
  const url = new URL(req.url), base = new URL(scope);
  if (req.method !== 'GET' || url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return { kind: 'pass', path: '' };
  let path: string;
  try { path = decodeURIComponent(url.pathname.slice(base.pathname.length)); } catch { return { kind: 'pass', path: '' }; }
  if (path === '' || path === 'index.html') return { kind: 'page', path: 'index.html' };
  // the view page (#645) opens a file from the device without a network too
  if (path === 'view.html' && Object.hasOwn(files.shell, path)) return { kind: 'shell', path };
  if (req.mode === 'navigate') return { kind: 'pass', path };         // the project page and files opened in a tab
  if (Object.hasOwn(files.shell, path)) return { kind: 'shell', path };
  if (Object.hasOwn(files.later, path)) return { kind: 'later', path };
  // the site has no server: say so at once, as it would, rather than fail when there is no network
  return { kind: path.startsWith('api/') ? 'absent' : 'pass', path };
}

export async function hashOf(bytes: ArrayBuffer | Uint8Array<ArrayBuffer>): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Which kept files go to stay under `limit`: those kept longest first, never `spare`. */
export function overLimit(kept: { key: string; bytes: number }[], limit: number, spare: string): string[] {
  let sum = kept.reduce((n, k) => n + k.bytes, 0);
  const out: string[] = [];
  for (const k of kept) {
    if (sum <= limit) break;
    if (k.key === spare) continue;
    out.push(k.key);
    sum -= k.bytes;
  }
  return out;
}

/** The site has other bytes under this name now. */
export class Changed extends Error {}

export interface Host {
  scope: string;
  caches: CacheStorage;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  /** Tell the page that asked. */
  tell: (m: FromOffline) => void;
  /** Remove this worker's registration. */
  unregister: () => Promise<unknown>;
}

export class OfflineSite {
  private readonly shell: string;
  private readonly later: string;
  constructor(private files: SiteFiles, private host: Host) {
    this.shell = shellCache(host.scope, files.version);
    this.later = laterCache(host.scope);
  }
  private url(path: string): string { return new URL(path.split('/').map(encodeURIComponent).join('/'), this.host.scope).href; }
  private listed(path: string): Listed { return (this.files.shell[path] ?? this.files.later[path])!; }
  /** Files kept when used are filed under their hash too: another version of one is another entry. */
  private laterKey(path: string): string { return `${this.url(path)}?${this.listed(path)[0]}`; }

  /** The file from the network, only if it is the listed one. */
  private async download(path: string): Promise<Response> {
    const want = this.listed(path)[0];
    // the browser may still hold it from the page itself; when that copy is another version, ask past it
    for (const cache of ['default', 'reload'] as const) {
      const r = await this.host.fetch(this.url(path), { cache, credentials: 'same-origin' });
      if (!r.ok) { if (cache === 'default') continue; throw new Changed(`${path}: ${r.status}`); }
      const bytes = await r.arrayBuffer();
      if (await hashOf(bytes) === want) return new Response(bytes, { headers: { 'content-type': r.headers.get('content-type') ?? 'application/octet-stream' } });
    }
    throw new Changed(`${path}: the site has another version`);
  }

  /** Keep the whole shell, or nothing. Files an earlier version already has are copied, not downloaded. */
  async install(): Promise<void> {
    const { caches } = this.host;
    const earlier = (await caches.keys()).filter((n) => n.startsWith(`${cachePrefix(this.host.scope)}shell:`) && n !== this.shell);
    const cache = await caches.open(this.shell);
    const todo = Object.keys(this.files.shell);
    const one = async (path: string): Promise<void> => {
      const key = this.url(path);
      for (const cacheName of earlier) {
        const had = await caches.match(key, { cacheName });
        if (had && await hashOf(await had.clone().arrayBuffer()) === this.listed(path)[0]) return cache.put(key, had);
      }
      await cache.put(key, await this.download(path));
    };
    let failed: unknown;
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let p = todo.shift(); p !== undefined && !failed; p = todo.shift()) await one(p).catch((e) => { failed ??= e; });
    }));
    if (failed) { await caches.delete(this.shell); throw failed; }
  }

  /** Clear this app's own earlier versions. Other sites share the origin: only names with this path's prefix go. */
  async activate(): Promise<void> {
    const { caches, scope } = this.host;
    for (const n of await caches.keys()) if (n.startsWith(cachePrefix(scope)) && n !== this.shell && n !== this.later) await caches.delete(n);
    if (!await caches.has(this.later)) return;
    const cache = await caches.open(this.later), current = new Set(Object.keys(this.files.later).map((p) => this.laterKey(p)));
    for (const k of await cache.keys()) if (!current.has(k.url)) await cache.delete(k);
  }

  /** The answer to a request, or null to leave it to the browser. */
  answer(req: Req): Promise<Response> | null {
    const { kind, path } = route(req, this.host.scope, this.files);
    if (kind === 'pass') return null;
    if (kind === 'absent') return Promise.resolve(new Response('not found', { status: 404 }));
    return kind === 'later' ? this.answerLater(path) : this.answerShell(path, req.url);
  }

  private async answerShell(path: string, url: string): Promise<Response> {
    const { caches } = this.host, key = this.url(path);
    const hit = await caches.match(key, { cacheName: this.shell });
    if (hit) return hit;
    if (!await caches.has(this.shell)) {
      // the browser threw the files away: step aside, and the next visit starts afresh
      if (path === 'index.html') await this.host.unregister().catch(() => {});
      return this.host.fetch(url);
    }
    return this.fresh(path, this.shell, key);
  }

  private async answerLater(path: string): Promise<Response> {
    const key = this.laterKey(path);
    return await this.host.caches.match(key, { cacheName: this.later }) ?? this.fresh(path, this.later, key);
  }

  private async fresh(path: string, cacheName: string, key: string): Promise<Response> {
    let r: Response;
    try { r = await this.download(path); } catch (e) {
      this.host.tell({ type: 'hs-missing', path, why: e instanceof Changed ? 'changed' : 'offline' });
      return Response.error();
    }
    try {
      const cache = await this.host.caches.open(cacheName);
      await cache.put(key, r.clone());
      if (cacheName === this.later) {
        const bytes = new Map(Object.entries(this.files.later).map(([p, l]) => [this.laterKey(p), l[1]]));
        const kept = (await cache.keys()).map((k) => ({ key: k.url, bytes: bytes.get(k.url) ?? 0 }));
        for (const k of overLimit(kept, this.files.limit, key)) await cache.delete(k);
      }
    } catch { /* storage full: shown now, not kept */ }
    return r;
  }
}

/** The editor's own open tabs, without the project page. */
export const editorTabs = <T extends { url: string }>(tabs: readonly T[], scope: string): T[] =>
  tabs.filter((c) => route({ method: 'GET', url: c.url }, scope, { shell: {}, later: {} }).kind === 'page');

/** The `model:` a library file is drawn for, or null for a picture. */
export function modelOf(path: string): string | null {
  const kit = /^library\/kenney\/([^/]+)\.glb$/.exec(path), own = /^library\/models\/([^/]+)\/model\.glb$/.exec(path);
  return kit ? kit[1]! : own ? `lib:${own[1]}` : null;
}

// Publish targets (E7, #245): where a build pair is uploaded. A local folder, an in-memory fake, and Home
// Assistant with the Home Studio integration (#378, `--target ha`), which stores versions itself (#409).
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { BuildManifest, ViewerRef } from '../core/publish-plan.ts';
import { loadConfig, normalizeUrl, type HaConfigOptions } from '../ha/config.ts';
import { HaConnection, HaError } from '../ha/client.ts';
import { cleanBuiltBy, type BuiltBy } from '../core/built-by.ts';
import { cleanInstance, type HaInstance } from '../core/ha-instance.ts';
import { cleanFileList, cleanLimits, FILE_LIMITS, SHA256, type FileLimits, type FileList } from '../core/ha-files.ts';

export interface ActivePointer { version: string; previous?: string; at: string }

export interface PublishTarget {
  readActive(): Promise<ActivePointer | null>;
  readManifest(version: string): Promise<BuildManifest | null>;
  /** Versions fully committed, not staging. */
  listVersions(): Promise<string[]>;
  /** Files already staged for a version (resume). */
  stagedFiles(version: string): Promise<string[]>;
  putFile(version: string, path: string, bytes: Uint8Array): Promise<void>;
  readFile(version: string, path: string, staged?: boolean): Promise<Uint8Array | null>;
  /** Staging becomes a committed version (manifest included). */
  commit(version: string, manifest: BuildManifest): Promise<void>;
  /** Atomic: readers see the old or the new pointer, never half. */
  writeActive(p: ActivePointer): Promise<void>;
  removeVersion(version: string): Promise<void>;
  cleanStaging(keep?: string): Promise<string[]>;
}

const safe = (p: string) => { if (p.startsWith('/') || p.split('/').some((s) => s === '..' || s === '')) throw new Error(`unsafe path '${p}'`); return p; };

export class LocalTarget implements PublishTarget {
  constructor(readonly root: string) {}
  private v = (v: string) => join(this.root, 'versions', safe(v));
  private s = (v: string) => join(this.root, '.staging', safe(v));
  async readActive() {
    const f = join(this.root, 'active.json');
    return existsSync(f) ? JSON.parse(await readFile(f, 'utf8')) as ActivePointer : null;
  }
  async readManifest(version: string) {
    const f = join(this.v(version), 'manifest.json');
    return existsSync(f) ? JSON.parse(await readFile(f, 'utf8')) as BuildManifest : null;
  }
  async listVersions() {
    const d = join(this.root, 'versions');
    return existsSync(d) ? (await readdir(d)).filter((n) => existsSync(join(d, n, 'manifest.json'))).sort() : [];
  }
  async stagedFiles(version: string) {
    const out: string[] = [];
    const walk = async (rel: string) => {
      for (const e of await readdir(join(this.s(version), rel), { withFileTypes: true }))
        e.isDirectory() ? await walk(rel ? `${rel}/${e.name}` : e.name) : out.push(rel ? `${rel}/${e.name}` : e.name);
    };
    if (existsSync(this.s(version))) await walk('');
    return out;
  }
  async putFile(version: string, path: string, bytes: Uint8Array) {
    const f = join(this.s(version), safe(path)), tmp = `${f}.part`;
    await mkdir(dirname(f), { recursive: true });
    await writeFile(tmp, bytes);
    await rename(tmp, f);
  }
  async readFile(version: string, path: string, staged = false) {
    const f = join(staged ? this.s(version) : this.v(version), safe(path));
    return existsSync(f) ? new Uint8Array(await readFile(f)) : null;
  }
  async commit(version: string, manifest: BuildManifest) {
    await writeFile(join(this.s(version), 'manifest.json'), JSON.stringify(manifest, null, 1));
    await mkdir(join(this.root, 'versions'), { recursive: true });
    await rm(this.v(version), { recursive: true, force: true });
    await rename(this.s(version), this.v(version));
  }
  async writeActive(p: ActivePointer) {
    await mkdir(this.root, { recursive: true });
    const f = join(this.root, 'active.json'), tmp = `${f}.tmp`;
    await writeFile(tmp, JSON.stringify(p, null, 1));
    await rename(tmp, f);
  }
  async removeVersion(version: string) { await rm(this.v(version), { recursive: true, force: true }); }
  async cleanStaging(keep?: string) {
    const d = join(this.root, '.staging');
    if (!existsSync(d)) return [];
    const gone: string[] = [];
    for (const n of await readdir(d)) if (n !== keep) { await rm(join(d, n), { recursive: true, force: true }); gone.push(n); }
    return gone;
  }
}

/** In memory, for tests. */
export class FakeTarget implements PublishTarget {
  versions = new Map<string, { files: Map<string, Uint8Array>; manifest: BuildManifest }>();
  staging = new Map<string, Map<string, Uint8Array>>();
  active: ActivePointer | null = null;
  async readActive() { return this.active ? { ...this.active } : null; }
  async readManifest(v: string) { return this.versions.get(v)?.manifest ?? null; }
  async listVersions() { return [...this.versions.keys()].sort(); }
  async stagedFiles(v: string) { return [...(this.staging.get(v)?.keys() ?? [])]; }
  async putFile(v: string, p: string, b: Uint8Array) { safe(p); if (!this.staging.has(v)) this.staging.set(v, new Map()); this.staging.get(v)!.set(p, b.slice()); }
  async readFile(v: string, p: string, staged = false) { return (staged ? this.staging.get(v) : this.versions.get(v)?.files)?.get(p) ?? null; }
  async commit(v: string, manifest: BuildManifest) { this.versions.set(v, { files: this.staging.get(v) ?? new Map(), manifest }); this.staging.delete(v); }
  async writeActive(p: ActivePointer) { this.active = { ...p }; }
  async removeVersion(v: string) { this.versions.delete(v); }
  async cleanStaging(keep?: string) { const g = [...this.staging.keys()].filter((k) => k !== keep); g.forEach((k) => this.staging.delete(k)); return g; }
}

/** Wraps a target so the n-th upload (and later calls) throws: an interrupted upload. */
export function interruptAfter(t: PublishTarget, n: number): PublishTarget {
  let puts = 0;
  return new Proxy(t, {
    get(o, k) {
      const v = (o as never)[k] as unknown;
      if (k === 'putFile') return async (...a: [string, string, Uint8Array]) => { if (puts++ >= n) throw new Error('connection lost (simulated)'); return o.putFile(...a); };
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(o) : v;
    },
  });
}

// --- Home Assistant (#378) -------------------------------------------------------------------------------
// The integration (ha-home-studio custom_components/home_studio/studio.py, #409) keeps versions under
// <config>/home_studio/versions/<version>/, switches active.json in one step and keeps the previous one. It
// names the version itself and takes only these files. The same calls as the sidebar panel's Publish and
// Versions (src/ha/panel-host.ts), made with a long-lived token instead of the panel's session.

/** The single list of files Home Assistant takes. MUST match PUBLISH_FILES in ha-home-studio
 *  custom_components/home_studio/studio.py (a separate repo, so no test can compare them: change both together).
 *  sun.json and derived-entities.json exist only when the house asks for them (`ha_entities:`); without them the
 *  integration creates no sun or derived sensors. Everything here is uploaded when the build produced it. */
export const HA_PUBLISH_FILES = ['house.glb', 'twin.json', 'building.json', 'house.yaml', 'sun.json', 'derived-entities.json'] as const;
export interface HaVersion { version: string; at: string | null; revision: number | null; files: Record<string, { size: number; sha256: string }>;
  /** the house's own files kept with it (#813), and who built it (#814); absent: the integration does not say */
  house_files?: FileList; built_by?: BuiltBy }
/** `keep`: how many of the newest versions it keeps, when the integration says so (else HA_KEEP). */
export interface HaVersions { active: string | null; previous: string | null; versions: HaVersion[]; keep?: number }
export interface HaPointer { version: string; previous?: string; at: string; pruned?: string[] }
export interface HaDraftInfo { text: string | null; revision: number; saved_at?: string | null; source: 'draft' | 'published' | 'none';
  /** the house's own files (#813); absent: the integration is older than them */
  files?: FileList;
  /** which Home Assistant it is (#817); absent: the integration is older than that, or could not keep its id */
  instance?: HaInstance }
/** What the integration can do (home_studio/studio/info). An older one: no features. `editor`: the Home Studio that runs inside it. */
export interface HaInfo { files: boolean; builtBy: boolean; limits: FileLimits; editor: { version: string; commit: string; at: string | null } | null }
/** The neighbours' file kept with the draft (site.context, #761): the integration's home_studio/studio/context. */
export interface HaContextInfo { text: string | null; sha256: string | null; size: number; saved_at?: string | null; source: 'draft' | 'published' | 'none' }

export class HaTargetError extends Error {
  /** `reason`: the integration's own word for a refusal, such as 'different_house' (#647) */
  constructor(message: string, readonly status?: number, readonly reason?: string) { super(message); }
}

/** How long a file may take: half a minute, and then what a slow network (250 kB/s) needs. */
const fileSeconds = (bytes: number) => 30 + Math.ceil(bytes / 250_000);

/** Home Assistant with the Home Studio integration. The token is only sent to `url`; it is never printed,
 *  stored or put into an error message. */
export class HaTarget {
  readonly kind = 'ha' as const;
  readonly url: string;
  readonly #token: string;
  constructor(o: { url: string; token: string }) { this.url = normalizeUrl(o.url); this.#token = o.token; }

  private async ws<T>(fn: (c: HaConnection) => Promise<T>): Promise<T> {
    const c = new HaConnection(this.url, this.#token);
    try { await c.connect(); return await fn(c); } finally { c.close(); }
  }
  async versions(): Promise<HaVersions> {
    const v = await this.ws((c) => c.studioRequest('home_studio/studio/versions'));
    if (Array.isArray(v?.versions)) v.versions = v.versions.map(({ built_by, house_files, ...x }: any) => {
      const by = cleanBuiltBy(built_by);
      return { ...x, ...(house_files && typeof house_files === 'object' ? { house_files: cleanFileList(house_files) } : {}), ...(by ? { built_by: by } : {}) };
    });
    return v;
  }
  /** What this integration can do; one from before the question can do none of it. */
  async info(): Promise<HaInfo> {
    let v: any;
    try { v = await this.ws((c) => c.studioRequest('home_studio/studio/info')); } catch (e) {
      if (e instanceof HaError && e.haCode === 'unknown_command') return { files: false, builtBy: false, limits: FILE_LIMITS, editor: null };
      throw e;
    }
    const can = (f: string) => Array.isArray(v?.features) && v.features.includes(f);
    const by = v?.editor ? cleanBuiltBy({ app: 'home-studio', version: v.editor.version, commit: v.editor.commit, where: 'panel' }) : null;
    return { files: can('files'), builtBy: can('built_by'), limits: cleanLimits(v?.limits), editor: by && { version: by.version, commit: by.commit, at: typeof v.editor.at === 'string' ? v.editor.at.slice(0, 40) : null } };
  }
  /** Makes a stored version the active one (what the panel's Versions → Use does). */
  activate(version: string): Promise<HaPointer> { return this.ws((c) => c.studioRequest('home_studio/studio/activate', { version })); }
  async draft(): Promise<HaDraftInfo> {
    const { files, instance, ...v } = await this.ws((c) => c.studioRequest('home_studio/studio/draft'));
    const who = cleanInstance(instance);
    return { ...v, ...(files && typeof files === 'object' ? { files: cleanFileList(files) } : {}), ...(who ? { instance: who } : {}) };
  }
  /** Saves the Studio draft (what the panel's Save does) over `revision`; a stale one is refused (HaError haCode 'stale'). Never publishes.
   *  `files`: the whole new list, each of them there already (else haCode 'missing_files' and nothing is saved). */
  saveDraft(text: string, revision: number, files?: FileList): Promise<{ revision: number; saved_at: string | null }> { return this.ws((c) => c.studioRequest('home_studio/studio/save', { text, revision, ...(files ? { files } : {}) })); }
  /** Which of these fingerprints it does not hold yet. */
  async lacks(sha256: string[]): Promise<Set<string>> {
    if (!sha256.length) return new Set();
    const v = await this.ws((c) => c.studioRequest('home_studio/studio/files/have', { sha256 }));
    return new Set(Array.isArray(v?.missing) ? v.missing.filter((x: unknown) => sha256.includes(x as string)) : sha256);
  }
  /** One request to the address of the settings and nowhere else: a redirect is not followed, so the token stays there. What
   *  went wrong is said by its code, never by the words of the runtime, which could hold a header. */
  private async http(path: string, seconds: number, init: RequestInit = {}): Promise<Response> {
    let r: Response;
    try { r = await fetch(`${this.url}${path}`, { ...init, redirect: 'manual', signal: AbortSignal.timeout(seconds * 1000), headers: { ...init.headers, authorization: `Bearer ${this.#token}` } }); }
    catch (e) { throw this.lost(e); }
    if (r.status >= 300 && r.status < 400) throw new HaTargetError(`${this.url} sends to another address; give the address itself in the settings`, r.status);
    return r;
  }
  private lost(e: unknown): HaTargetError {
    const { name, code } = e as { name?: string; code?: unknown };
    return new HaTargetError(`cannot reach Home Assistant at ${this.url}: ${name === 'TimeoutError' ? 'it took too long' : typeof code === 'string' ? code : 'the connection was lost'}`);
  }
  private fileRefused(r: Response): HaTargetError {
    const [why, reason] = r.status === 401 ? ['the token was refused'] : r.status === 403 ? ['the token is not an administrator\'s', 'not_admin'] : r.status === 413 ? ['it is too large', 'too_large']
      : r.status === 507 ? ['there is no room left', 'no_room'] : r.status === 404 ? ['it is not there', 'no_file'] : [`error ${r.status}`];
    return new HaTargetError(`Home Assistant refused a file: ${why}`, r.status, reason);
  }
  /** PUT /api/home_studio/files/<sha256>: kept under its fingerprint, which Home Assistant checks. Again is no harm. */
  async putHouseFile(sha256: string, bytes: Uint8Array): Promise<void> {
    if (!SHA256.test(sha256) || bytes.length > FILE_LIMITS.file) throw new HaTargetError('not a file that can be sent');
    const r = await this.http(`/api/home_studio/files/${sha256}`, fileSeconds(bytes.length), { method: 'PUT', body: bytes as BodyInit, headers: { 'content-type': 'application/octet-stream' } });
    if (!r.ok) throw this.fileRefused(r);
    await r.body?.cancel();
  }
  /** GET /api/home_studio/files/<sha256>, never more than `size` bytes. The caller holds them against the fingerprint. */
  async getHouseFile(sha256: string, size: number): Promise<Uint8Array> {
    if (!SHA256.test(sha256) || size > FILE_LIMITS.file) throw new HaTargetError('not a file that can be fetched');
    const r = await this.http(`/api/home_studio/files/${sha256}`, fileSeconds(size));
    if (!r.ok) throw this.fileRefused(r);
    const out = new Uint8Array(size);
    let at = 0;
    try {
      for await (const chunk of (r.body ?? []) as AsyncIterable<Uint8Array>) {
        if (at + chunk.length > size) throw new HaTargetError('Home Assistant sent more than the file it named', undefined, 'other_bytes');
        out.set(chunk, at); at += chunk.length;
      }
    } catch (e) { throw e instanceof HaTargetError ? e : this.lost(e); }
    return out.subarray(0, at);
  }
  /** The GeoJSON that the draft's site.context names (#761), kept by the integration under its own fixed name. */
  context(): Promise<HaContextInfo> { return this.ws((c) => c.studioRequest('home_studio/studio/context')); }
  /** Stores (null: removes) the draft's neighbours' file; refused (haCode 'invalid' or 'too_large') unless it is GeoJSON under 2 MB. */
  saveContext(text: string | null): Promise<{ sha256: string | null; size: number; saved_at: string | null }> { return this.ws((c) => c.studioRequest('home_studio/studio/context/save', { text })); }
  states(): Promise<{ entity_id: string; state: string }[]> { return this.ws((c) => c.states()); }

  /** POST /api/home_studio/publish: stored, checked and switched by the integration; a failure keeps the active one. */
  async publish(files: Record<string, Uint8Array>, revision?: number, more: { houseFiles?: FileList; builtBy?: BuiltBy } = {}): Promise<HaPointer> {
    const form = new FormData();
    for (const [name, bytes] of Object.entries(files)) {
      if (!(HA_PUBLISH_FILES as readonly string[]).includes(name)) throw new HaTargetError(`Home Assistant does not take ${name}`);
      form.append(name, new Blob([bytes as BlobPart]), name);
    }
    if (revision !== undefined) form.append('revision', String(revision));
    if (more.houseFiles) form.append('house_files', JSON.stringify(more.houseFiles));
    if (more.builtBy) form.append('built_by', JSON.stringify(more.builtBy));
    const r = await this.http('/api/home_studio/publish', 600, { method: 'POST', body: form });
    const body = await r.json().catch(() => ({})) as Record<string, unknown>;
    if (!r.ok) {
      const why = r.status === 401 ? 'the token was refused' : r.status === 404 ? 'the Home Studio integration is not set up there (or is older than its Publish)' : String(body.message ?? r.statusText);
      throw new HaTargetError(`Home Assistant refused the publish (${r.status}): ${why}`, r.status, typeof body.reason === 'string' ? body.reason : undefined);
    }
    return body as unknown as HaPointer;
  }

  /** A file of the active version, as the card reads it (GET /home_studio_house/<name>, no token needed). */
  async houseFile(name: 'twin.json' | 'house.glb' | 'building.json'): Promise<Uint8Array | null> {
    const r = await fetch(`${this.url}/home_studio_house/${name}`).catch(() => null);
    return r?.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  }

  /** The viewer the integration serves to dashboards (its vendored house-viewer.js), or null when unreadable. */
  async viewer(): Promise<ViewerRef | null> {
    const r = await fetch(`${this.url}/home_studio_card/vendor/house-viewer.js`).catch(() => null);
    if (!r?.ok) return null;
    const js = await r.text();
    const api = /\bVIEWER_API\s*=\s*(\d+)/.exec(js), v = /\bvar version\s*=\s*["'](\d+\.\d+\.\d+)["']/.exec(js);
    return api && v ? { apiVersion: Number(api[1]), version: v[1] } : null;
  }
}

export type AnyTarget = PublishTarget | HaTarget;
export const isHaTarget = (t: AnyTarget): t is HaTarget => (t as HaTarget).kind === 'ha';

/** `dir:<path>`, or `ha` (the Home Assistant saved in the editor's settings or HA_URL/HA_TOKEN), or `ha:<url>`
 *  (only when that is the configured instance: the token is never sent anywhere else). */
export function parseTarget(spec: string, o: HaConfigOptions = {}): AnyTarget {
  if (spec.startsWith('dir:') && spec.length > 4) return new LocalTarget(spec.slice(4));
  if (spec === 'ha' || spec.startsWith('ha:')) {
    const cfg = loadConfig(o);
    if (!cfg) throw new Error('no Home Assistant is configured: save the URL and a token in the editor\'s Home Assistant settings, or set HA_URL and HA_TOKEN');
    if (spec.startsWith('ha:') && normalizeUrl(spec.slice(3)) !== cfg.url) throw new Error(`${spec.slice(3)} is not the configured Home Assistant (${cfg.url}); the token is only sent there`);
    return new HaTarget(cfg);
  }
  throw new Error(`unknown target '${spec}': use dir:<path> or ha`);
}

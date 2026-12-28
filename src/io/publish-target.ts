// Publish targets (E7, #245): where a build pair is uploaded. A local folder, an in-memory fake, and Home
// Assistant with the Home Studio integration (#378, `--target ha`), which stores versions itself (#409).
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { BuildManifest, ViewerRef } from '../core/publish-plan.ts';
import { loadConfig, normalizeUrl, type HaConfigOptions } from '../ha/config.ts';
import { HaConnection } from '../ha/client.ts';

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
export interface HaVersion { version: string; at: string | null; revision: number | null; files: Record<string, { size: number; sha256: string }> }
/** `keep`: how many of the newest versions it keeps, when the integration says so (none does yet: HA_KEEP). */
export interface HaVersions { active: string | null; previous: string | null; versions: HaVersion[]; keep?: number }
export interface HaPointer { version: string; previous?: string; at: string; pruned?: string[] }
export interface HaDraftInfo { text: string | null; revision: number; saved_at?: string | null; source: 'draft' | 'published' | 'none' }
/** The neighbours' file kept with the draft (site.context, #761): the integration's home_studio/studio/context. */
export interface HaContextInfo { text: string | null; sha256: string | null; size: number; saved_at?: string | null; source: 'draft' | 'published' | 'none' }

export class HaTargetError extends Error {
  /** `reason`: the integration's own word for a refusal, such as 'different_house' (#647) */
  constructor(message: string, readonly status?: number, readonly reason?: string) { super(message); }
}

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
  versions(): Promise<HaVersions> { return this.ws((c) => c.studioRequest('home_studio/studio/versions')); }
  /** Makes a stored version the active one (what the panel's Versions → Use does). */
  activate(version: string): Promise<HaPointer> { return this.ws((c) => c.studioRequest('home_studio/studio/activate', { version })); }
  draft(): Promise<HaDraftInfo> { return this.ws((c) => c.studioRequest('home_studio/studio/draft')); }
  /** Saves the Studio draft (what the panel's Save does) over `revision`; a stale one is refused (HaError haCode 'stale'). Never publishes. */
  saveDraft(text: string, revision: number): Promise<{ revision: number; saved_at: string | null }> { return this.ws((c) => c.studioRequest('home_studio/studio/save', { text, revision })); }
  /** The GeoJSON that the draft's site.context names (#761), kept by the integration under its own fixed name. */
  context(): Promise<HaContextInfo> { return this.ws((c) => c.studioRequest('home_studio/studio/context')); }
  /** Stores (null: removes) the draft's neighbours' file; refused (haCode 'invalid' or 'too_large') unless it is GeoJSON under 2 MB. */
  saveContext(text: string | null): Promise<{ sha256: string | null; size: number; saved_at: string | null }> { return this.ws((c) => c.studioRequest('home_studio/studio/context/save', { text })); }
  states(): Promise<{ entity_id: string; state: string }[]> { return this.ws((c) => c.states()); }

  /** POST /api/home_studio/publish: stored, checked and switched by the integration; a failure keeps the active one. */
  async publish(files: Record<string, Uint8Array>, revision?: number): Promise<HaPointer> {
    const form = new FormData();
    for (const [name, bytes] of Object.entries(files)) {
      if (!(HA_PUBLISH_FILES as readonly string[]).includes(name)) throw new HaTargetError(`Home Assistant does not take ${name}`);
      form.append(name, new Blob([bytes as BlobPart]), name);
    }
    if (revision !== undefined) form.append('revision', String(revision));
    let r: Response;
    try { r = await fetch(`${this.url}/api/home_studio/publish`, { method: 'POST', body: form, headers: { authorization: `Bearer ${this.#token}` } }); }
    catch (e) { throw new HaTargetError(`cannot reach Home Assistant at ${this.url}: ${(e as Error).message}`); }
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

// Publish targets (E7, #245): where a build pair is uploaded. A local folder and an in-memory fake;
// a real Home Assistant target is not implemented (needs the owner's approval).
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { BuildManifest } from '../core/publish-plan.ts';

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

export function parseTarget(spec: string): PublishTarget {
  if (spec.startsWith('dir:') && spec.length > 4) return new LocalTarget(spec.slice(4));
  throw new Error(`unknown target '${spec}': use dir:<path> (a real Home Assistant target is not available yet)`);
}

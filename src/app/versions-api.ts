// Earlier versions of an example house (#424, N3 #306): history/ beside the house, as the CLI writes it
// (src/io/snapshots.ts). Development only.
//   GET  /api/versions?house=<name>                     → { versions: SnapshotEntry[] } newest first
//   GET  /api/versions/<id>?house=<name>                → { entry, manifest, text, now: {alts, assets} }
//   GET  /api/versions/<id>/objects/<sha256>?house=     → one file that version holds
//   POST /api/versions?house=<name>   {text, name?, reason?} → { entry }: the sent house text, its alternatives and files; reason: saved or
//        before-outside (#896), which is kept once (entry null when a version holds the text)
// The access checks of the other local routes (refuse). Only houses the server already serves, ids looked up in the
// index, objects only those a version's manifest names: no request names a path. Never writes the house.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { refuse } from './agent-api.ts';
import { openProject, type Project } from '../io/project.ts';
import { dependencyPaths } from '../io/project-deps.ts';
import { holdsText } from '../core/snapshots.ts';
import { createSnapshot, listSnapshots, loadIndex, loadManifest, readObject } from '../io/snapshots.ts';

const BASE = '/api/versions';
/** Bytes of a request, of a file kept in a version, and how many versions with a name a house may have: those made by
 *  themselves are not counted, or many saves would stop a person from keeping one. */
const MAX_BODY = 2 * 1024 * 1024, MAX_FILE = 100 * 1024 * 1024, MAX_VERSIONS = 2000;

export interface VersionsHouse { dir: string; allows(file: string): boolean }   // allows: would the server serve this file
export type VersionsHouses = (name: string) => VersionsHouse | undefined;

const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const fail = (error: string, status = 400) => Response.json({ error }, { status, headers });

const isLink = (p: string) => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };
const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
const isFile = (p: string) => { try { return statSync(p).isFile(); } catch { return false; } };

/** Alternatives and referenced files as they are now, hashed as the manifest does it. */
function now(project: Project, house: VersionsHouse, paths: string[]) {
  const out = { alts: {} as Record<string, string>, assets: {} as Record<string, string> };
  const ok = (f: string) => isFile(f) && house.allows(f) && statSync(f).size <= MAX_FILE;
  const alts = project.paths.alts;
  if (existsSync(alts)) for (const n of readdirSync(alts)) if (/\.ya?ml$/i.test(n) && ok(join(alts, n))) out.alts[n] = sha(join(alts, n));
  for (const p of paths) { const f = join(dirname(resolve(project.housePath)), p); if (ok(f)) out.assets[p] = sha(f); }
  return out;
}

async function readBody(req: Request): Promise<string | null> {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return null;
  const chunks: Uint8Array[] = []; let size = 0;
  if (req.body) for await (const chunk of req.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function handleVersions(req: Request, srv: Parameters<typeof refuse>[1], houses: VersionsHouses): Promise<Response> {
  if (refuse(req, srv)) return fail('only the editor on this server, on this computer, may use versions', 403);
  const url = new URL(req.url);
  const house = houses(url.searchParams.get('house') ?? '');
  if (!house) return fail('no such house', 404);
  const parts = url.pathname.slice(BASE.length).split('/').filter(Boolean);
  if (req.method !== 'GET' && !(req.method === 'POST' && !parts.length)) return fail('GET or POST', 405);
  try {
    const project = openProject(house.dir), path = project.housePath;
    // a linked history folder would read and write somewhere else
    if (isLink(project.paths.history) || isLink(join(project.paths.history, 'objects'))) return fail('the history folder is a link', 403);
    if (req.method === 'POST') {
      if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return fail('send application/json', 415);
      const body = await readBody(req);
      if (body === null) return fail('the house is too large', 413);
      let v: { text?: unknown; name?: unknown; reason?: unknown };
      try { v = JSON.parse(body); } catch { return fail('the body is not JSON'); }
      if (typeof v?.text !== 'string' || !v.text || (v.name !== undefined && (typeof v.name !== 'string' || v.name.length > 120))
        || ![undefined, 'manual', 'saved', 'before-outside'].includes(v.reason as string | undefined)) return fail('a version is {text, name?, reason?}');
      const index = loadIndex(path), reason = v.reason as 'manual' | 'saved' | 'before-outside' | undefined;
      if ((reason ?? 'manual') !== 'manual' && holdsText(index, createHash('sha256').update(v.text).digest('base64url'))) return Response.json({ entry: null }, { headers });
      if (index.snapshots.filter((s) => s.named).length >= MAX_VERSIONS) return fail('there are too many versions with a name', 409);
      const entry = createSnapshot(path, { text: v.text, name: v.name as string | undefined, reason, allow: (f) => house.allows(f) && statSync(f).size <= MAX_FILE });
      return Response.json({ entry }, { headers });
    }
    if (!parts.length) return Response.json({ versions: listSnapshots(path) }, { headers });
    const entry = loadIndex(path).snapshots.find((s) => s.id === parts[0]);
    if (!entry || !/^[\w-]+$/.test(entry.id)) return fail('no such version', 404);
    const manifest = loadManifest(path, entry.id);
    const held = [manifest.house, ...Object.values(manifest.alts), ...Object.values(manifest.assets)];
    if (parts.length === 3 && parts[1] === 'objects') {
      const hash = parts[2]!;
      if (!/^[0-9a-f]{64}$/.test(hash) || !held.includes(hash)) return fail('no such file', 404);
      return new Response(new Uint8Array(readObject(path, hash)), { headers: { ...headers, 'content-type': 'application/octet-stream' } });
    }
    if (parts.length !== 1) return fail('not found', 404);
    let named: string[] = [];
    try { named = dependencyPaths(parse(readFileSync(path, 'utf8'))); } catch { /* the version's own paths are still compared */ }
    const text = readObject(path, manifest.house).toString('utf8');
    const paths = [...new Set([...Object.keys(manifest.assets), ...named])].filter((p) => dependencyPaths([p]).includes(p));
    return Response.json({ entry, manifest, text, now: now(project, house, paths) }, { headers });
  } catch (e) {
    console.warn('versions:', e);
    return fail('the history of this house could not be read or written', 500);
  }
}

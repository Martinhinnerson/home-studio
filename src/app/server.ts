// The editor's development server: `bun --hot src/app/server.ts [house folder ...]`. Serves the app
// (Bun bundles index.html and its TypeScript), the build worker (build-worker.ts, bundled on request:
// Bun's HTML bundler doesn't bundle workers) and, in development, houses to open: the bundled examples and
// examples from ha-home-studio, read-only, and any other house folders named on the command line or in
// HOME_STUDIO_HOUSES (folders with a house.yaml, separated by the path delimiter, ":" on macOS), which Save
// writes to (house-save-api.ts, #804).
// GET /api/examples lists them; /examples/<name>/<file> serves a house file and its models;
// /library/<file> the model library ("library:" paths). The app itself needs no server once bundled.

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, join, normalize, relative, resolve, sep } from 'node:path';
import { parse as parseYaml } from 'yaml';
import index from './index.html';
import { handleTasks } from './tasks-api.ts';
import { handleMesh } from './mesh-api.ts';
import { handleAnnotations } from './annotations-api.ts';
import { createHaApi } from './ha-api.ts';
import { handleLm } from './map-lm-api.ts';
import { handleImport, handlePalettes, handleTemplate } from './palettes-api.ts';
import { handleProjectFiles } from './project-files-api.ts';
import haHarness from './ha-harness.html';
import designer from './designer.html';
import { handleCard } from './designer-api.ts';
import { isPrivatePath, openProject } from '../io/project.ts';
import { createAgentApi, isLoopbackHost, type AgentApiOptions } from './agent-api.ts';
import { checkHost } from './host-check.ts';
import { handleLibrary } from './library-api.ts';
import { handleHouses } from './houses-api.ts';
import { handlePlaceGuide } from './place-guide-api.ts';
import { handleAlternatives } from './alternatives-api.ts';
import { handleVersions, type VersionsHouses } from './versions-api.ts';
import { createHouseSave, writableHouses } from './house-save-api.ts';
import { createHouseHa } from './house-ha-api.ts';
import { handleRecords } from './records-api.ts';
import { handleWishes } from './wishes-api.ts';
import { handleAutomations } from './automations-api.ts';
import { handleMeasure } from './measure-api.ts';
import { pdfjsFiles } from './pdfjs-server.ts';
import { createPhotoApi, type PhotoApiOptions } from './photo-api.ts';

const LIBRARY = resolve(import.meta.dir, '../../library');
// ha-home-studio, or ha-house3d where the folder still has the old name
const EXAMPLES = resolve(process.env.HOME_STUDIO_EXAMPLES
  ?? ['ha-home-studio', 'ha-house3d'].map((r) => join(homedir(), 'Projects', r, 'examples')).find((d) => existsSync(d))
  ?? join(homedir(), 'Projects', 'ha-home-studio', 'examples'));
const BUNDLED_EXAMPLES = resolve(import.meta.dir, '../../examples');
const PORT = Number(process.env.PORT ?? 5173);

const hasHouse = (dir: string): boolean => {
  try { return statSync(join(dir, 'house.yaml')).isFile(); } catch { return false; }
};

export function listExamples(dir = EXAMPLES): string[] {
  try {
    return readdirSync(dir).filter((n) => hasHouse(join(dir, n))).sort();
  } catch {
    return [];
  }
}

/** The houses to offer, by name: the examples' folders, then the extra folders (named by their folder,
 *  with its parent's name when that is taken). Extra folders without a house.yaml are left out. */
export function houseFolders(examples = EXAMPLES, extra: string[] = []): Map<string, string> {
  const out = new Map<string, string>();
  for (const n of listExamples(examples)) out.set(n, join(examples, n));
  for (const e of extra) {
    if (!e) continue;
    const dir = resolve(e);
    if (!hasHouse(dir) || [...out.values()].includes(dir)) continue;
    let name = basename(dir);
    if (out.has(name)) name = `${basename(dirname(dir))}-${name}`;
    for (let i = 2; out.has(name); i++) name = `${basename(dir)}-${i}`;
    out.set(name, dir);
  }
  return out;
}

/** A file under a folder, or null when the path leaves it. */
export function exampleFile(rel: string, dir = EXAMPLES): string | null {
  let p: string;
  try { p = normalize(join(dir, decodeURIComponent(rel))); } catch { return null; }
  return p.startsWith(dir + sep) ? p : null;
}

/** <name>/<file> against the houses: the file's path, or null. */
export function houseFile(rel: string, houses: Map<string, string>): string | null {
  const i = rel.indexOf('/');
  if (i <= 0) return null;
  let name: string;
  try { name = decodeURIComponent(rel.slice(0, i)); } catch { return null; }
  const dir = houses.get(name);
  return dir ? exampleFile(rel.slice(i + 1), dir) : null;
}

/** Names never served from a house folder, whatever the project says: hidden files and credentials. */
const SECRET = /^(\.|secrets?\.ya?ml$|credentials?(\.|$)|id_(rsa|ed25519|ecdsa))|\.(pem|key|p12|pfx)$/i;

/** houseFile without what is private to the project (records, measurements, history ...), hidden files,
 *  credentials and links that lead out of the house's folder (#398): null, as when the file is not there. */
export function servedHouseFile(rel: string, houses: Map<string, string>): string | null {
  const p = houseFile(rel, houses);
  if (!p) return null;
  const dir = houses.get(decodeURIComponent(rel.slice(0, rel.indexOf('/'))))!;
  try {
    if (isPrivatePath(openProject(dir), p)) return null;
    const real = existsSync(p) ? relative(realpathSync(dir), realpathSync(p)) : '';      // a harmless name can link to a secret one
    return [relative(dir, p), real].some((r) => r.split(sep).some((name) => SECRET.test(name))) ? null : p;
  } catch { return null; }
}

async function serveFile(p: string | null, req: Request): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('read only', { status: 405 });
  if (!p) return new Response('not found', { status: 404 });
  const f = Bun.file(p);
  return (await f.exists()) ? new Response(f) : new Response('not found', { status: 404 });
}

/** The build worker as one script for the browser. */
async function workerScript(): Promise<string> {
  const r = await Bun.build({ entrypoints: [join(import.meta.dir, 'build-worker.ts')], target: 'browser', format: 'esm' });
  if (!r.success || !r.outputs[0]) throw new Error(r.logs.map(String).join('\n'));
  return r.outputs[0].text();
}

/** Local, isolated editor for tests and previews. Only serve explicitly selected examples. */
/** dev: development features (the task list, fresh bundles). hmr: push reloads to open pages when source
 *  files change (`bun run dev:live`). Off otherwise: Bun's live-reload bundler can keep a file it read while git was
 *  replacing it as an empty module, and the editor then fails to start until the server is restarted (#445). */
/** Browser tests (test/browser/live.ts) shorten the live stream's heartbeat: HOME_STUDIO_HA_HEARTBEAT_MS. */
function liveTimings(): { live?: { heartbeatMs: number; reconnectMs: number[] }; timeoutMs?: number } {
  const ms = Number(process.env.HOME_STUDIO_HA_HEARTBEAT_MS);
  return ms > 0 ? { live: { heartbeatMs: ms, reconnectMs: [ms * 2] }, timeoutMs: ms * 4 } : {};
}

/** options.agent: the editor chat (docs/agent-chat.md), development only; `{fake: true}` offers scripted answers for tests. */
export function serveEditor(houses: () => Map<string, string>, port = 0, dev = false, tasksDir?: string, hmr = dev, options: { agent?: AgentApiOptions; /** folders named at start: only their houses are written (#804) */ writable?: string[]; saveToken?: string; /** tests: a renderer of their own */ photo?: PhotoApiOptions } = {}) {
  let worker: Promise<string> | null = null;
  const listen = process.env.HOME_STUDIO_HOST ?? '127.0.0.1';
  let pdfjs: Map<string, string> | null = null;           // looked up when first asked for: the app starts without the package
  const agent = dev ? createAgentApi({ houseDir: (name) => houses().get(name), ...options.agent }) : null;
  const ha = dev ? createHaApi({ houseRaw: (name) => {     // Home Assistant: reads, plus registered light commands (docs/ha-connection.md)
    const dir = houses().get(name);
    return dir ? parseYaml(readFileSync(join(dir, 'house.yaml'), 'utf8')) : null;
  }, houseDir: (name) => houses().get(name), ...liveTimings() }) : null;
  // the person's own furniture library (#418) and versions (#424): development only, this computer only; needs no AI
  const library = dev && isLoopbackHost(options.agent?.host ?? listen);
  // earlier versions of a served house (#424): history/ beside it; development only, this computer only
  const versioned: VersionsHouses = (name) => {
    const dir = houses().get(name);
    return dir ? { dir, allows: (file) => servedHouseFile(`${encodeURIComponent(name)}/${relative(dir, file).split(sep).map(encodeURIComponent).join('/')}`, houses()) !== null } : undefined;
  };
  // Save writes the houses the server was started with (#804): development only, listening on this computer only
  const saves = dev && isLoopbackHost(listen) && options.writable?.length ? createHouseSave({
    houses: () => writableHouses(houses(), options.writable!, [EXAMPLES, BUNDLED_EXAMPLES]),
    allows: (name, file) => !!versioned(name)?.allows(file), token: options.saveToken }) : null;
  const houseHa = saves ? createHouseHa(saves) : null;      // those houses and Home Assistant's draft and published house (#812)
  const photos = library ? createPhotoApi(options.photo) : null;      // pictures by the renderer on this Mac (#823): this computer only
  const houseDirOf = (req: Request) => {
    const name = new URL(req.url).searchParams.get('house');
    return name ? houses().get(name) : undefined;
  };
  const server = Bun.serve({
    hostname: listen,
    port,
    development: dev ? { hmr } : false,
    routes: checkHost({     // every handler answers only to this server's own names (#565)
      '/': index,
      '/api/examples': () => Response.json([...houses().keys()]),
      // The user's paint palettes (read only): ~/.config/home-studio/palettes, ?q= searches them (docs/paint-palettes.md).
      // ?house=<example name> reads that house's palettes/ folder first; POST /api/palettes/import writes only there (#205).
      '/api/palettes': (req: Request) => handlePalettes(req, { houseDir: houseDirOf(req) }),
      '/api/palettes/import': (req: Request) => handleImport(req, { houseDir: houseDirOf(req) }),
      '/api/palettes/template.csv': () => handleTemplate(),
      '/build-worker.js': async () => {
        if (dev || !worker) worker = workerScript();
        try {
          return new Response(await worker, { headers: { 'content-type': 'text/javascript' } });
        } catch (e) {
          worker = null;
          return new Response(String(e), { status: 500 });
        }
      },
      // Features of this server, so the page can ask without provoking a failed request.
      '/api/project-files': (req: Request) => handleProjectFiles(req, houseDirOf(req)),   // names of palettes/, models/ ... for .hstudio export (#304)
      '/api/share-runtime': async () => new Response(await (await import('../share/bundle.ts')).shareRuntime(), { headers: { 'content-type': 'text/javascript; charset=utf-8' } }),   // the shared page's code (#631)
      '/api/features': async () => Response.json({ pictures: !!photos && await photos.offered(), tasks: dev, ha: dev, lantmateriet: dev, agent: !!agent?.enabled, library, versions: library, alternatives: library, records: library, mesh: library, automations: library, wishes: library, ...(saves ? { saves: saves.names() } : {}) }),
      // The task list is a development tool: no routes in a production run.
      '/api/tasks': (req: Request) => dev ? handleTasks(req, tasksDir) : new Response('not found', { status: 404 }),
      '/api/tasks/*': (req: Request) => dev ? handleTasks(req, tasksDir) : new Response('not found', { status: 404 }),
      // The owner's spatial instructions for agents (#314): the house's annotations sidecar, development only.
      '/api/annotations': (req: Request) => dev ? handleAnnotations(req, houseDirOf(req)) : new Response('not found', { status: 404 }),
      '/api/annotations/*': (req: Request) => dev ? handleAnnotations(req, houseDirOf(req)) : new Response('not found', { status: 404 }),
      // Home Assistant entities and settings: development only, like the task list.
      '/api/ha/*': (req: Request, srv: any) => ha ? ha.handle(req, srv) : new Response('not found', { status: 404 }),
      // Lantmäteriet's orthophoto for Render's map (#692): the owner's credentials stay here, tiles are passed on. Development only.
      '/api/map/lm/*': (req: Request) => dev ? handleLm(req) : new Response('not found', { status: 404 }),
      // The editor chat with a local agent (#274): loopback, same-origin, development only.
      '/api/agent': (req: Request, srv: any) => agent ? agent.handle(req, srv) : new Response('not found', { status: 404 }),
      '/api/agent/chat': (req: Request, srv: any) => agent ? agent.handle(req, srv) : new Response('not found', { status: 404 }),
      '/api/agent/task': (req: Request, srv: any) => agent ? agent.handle(req, srv) : new Response('not found', { status: 404 }),
      // The placement guide's skipped devices (#420), per house: development only, this computer only.
      '/api/place-guide/*': (req: Request, srv: any) => library ? handlePlaceGuide(req, srv, (n) => houses().get(n)) : new Response('not found', { status: 404 }),
      // The person's own library of pieces (<config>/library), shared by their houses (#418).
      '/api/library/models': (req: Request, srv: any) => library ? handleLibrary(req, srv) : new Response('not found', { status: 404 }),
      '/api/library/models/*': (req: Request, srv: any) => library ? handleLibrary(req, srv) : new Response('not found', { status: 404 }),
      // "My houses": houses saved to try again (<config>/houses, #748).
      '/api/library/houses': (req: Request, srv: any) => library ? handleHouses(req, srv) : new Response('not found', { status: 404 }),
      '/api/library/houses/*': (req: Request, srv: any) => library ? handleHouses(req, srv) : new Response('not found', { status: 404 }),
      '/api/measure': (req: Request, srv: any) => library ? handleMeasure(req, srv, houseDirOf(req)) : new Response('not found', { status: 404 }),
      '/api/records': (req: Request, srv: any) => library ? handleRecords(req, srv, houseDirOf(req)) : new Response('not found', { status: 404 }),
      '/api/mesh': (req: Request, srv: any) => library ? handleMesh(req, srv, houseDirOf(req)) : new Response('not found', { status: 404 }),   // the saved radio map (#968)
      '/api/wishes': (req: Request, srv: any) => library ? handleWishes(req, srv, houseDirOf(req)) : new Response('not found', { status: 404 }),   // the register's wishes (#396)
      '/api/automations': (req: Request, srv: any) => library ? handleAutomations(req, srv, houseDirOf(req)) : new Response('not found', { status: 404 }),   // drafts only (#286)
      '/api/photo': (req: Request, srv: any) => photos ? photos.handle(req, srv) : new Response('not found', { status: 404 }),
      '/api/photo/*': (req: Request, srv: any) => photos ? photos.handle(req, srv) : new Response('not found', { status: 404 }),
      '/api/versions': (req: Request, srv: any) => library ? handleVersions(req, srv, versioned) : new Response('not found', { status: 404 }),
      '/api/versions/*': (req: Request, srv: any) => library ? handleVersions(req, srv, versioned) : new Response('not found', { status: 404 }),
      '/api/house-save': (req: Request, srv: any) => saves ? saves.handle(req, srv) : new Response('not found', { status: 404 }),
      '/api/house-save/*': (req: Request, srv: any) => saves ? saves.handle(req, srv) : new Response('not found', { status: 404 }),
      '/api/house-ha/*': (req: Request, srv: any) => houseHa ? houseHa.handle(req, srv) : new Response('not found', { status: 404 }),
      // design alternatives of a served house (#388): made, taken onto the open house, deleted
      '/api/alternatives': (req: Request, srv: any) => library ? handleAlternatives(req, srv, houseDirOf(req)) : new Response('not found', { status: 404 }),
      '/api/alternatives/*': (req: Request, srv: any) => library ? handleAlternatives(req, srv, houseDirOf(req)) : new Response('not found', { status: 404 }),
      '/dev/ha': dev ? haHarness : new Response('not found', { status: 404 }),   // a test page for the entity picker
      // The dashboard designer (L9): saved views previewed in the card at phone, tablet and desktop sizes. Development only.
      '/designer': dev ? designer : new Response('not found', { status: 404 }),
      '/designer/*': (req: Request) => dev ? handleCard(req, houses()) : new Response('not found', { status: 404 }),
      '/card/*': (req: Request) => dev ? handleCard(req, houses()) : new Response('not found', { status: 404 }),
      // pdf.js (#477), fetched only when a PDF is opened: these files and no others
      '/pdfjs/*': (req: Request) => {
        try { pdfjs ??= pdfjsFiles(); } catch { return new Response('pdfjs-dist is not installed: run bun install', { status: 503 }); }
        return serveFile(pdfjs.get(new URL(req.url).pathname.slice('/pdfjs/'.length)) ?? null, req);
      },
      '/library/*': (req: Request) => serveFile(exampleFile(new URL(req.url).pathname.slice('/library/'.length), LIBRARY), req),
      // sandbox: a page or drawing in a house folder, opened by its address, is not a page of this server and gets no token (#804)
      '/examples/*': async (req: Request) => {
        const r = await serveFile(servedHouseFile(new URL(req.url).pathname.slice('/examples/'.length), houses()), req);
        r.headers.set('content-security-policy', 'sandbox');
        r.headers.set('x-content-type-options', 'nosniff');
        return r;
      },
    }, listen),
  });
  if (agent || ha || photos) {   // stopping the server stops the chat's agents and a picture, removes their folders, and lets go of Home Assistant
    const stop = server.stop.bind(server);
    server.stop = async (force?: boolean) => { ha?.close(); await Promise.all([agent?.close(), photos?.close()]); return stop(force); };
  }
  return server;
}

if (import.meta.main) {
  const extra = [...(process.env.HOME_STUDIO_HOUSES ?? '').split(delimiter), ...process.argv.slice(2)].filter(Boolean);
  // An example that ha-home-studio also has is offered once, from there.
  const bundled = () => { const theirs = listExamples(EXAMPLES); return listExamples(BUNDLED_EXAMPLES).filter(n => !theirs.includes(n)).map(n => join(BUNDLED_EXAMPLES, n)); };
  const houses = () => houseFolders(EXAMPLES, [...bundled(), ...extra]);
  for (const e of extra) if (!hasHouse(resolve(e))) console.warn(`no house.yaml in ${e}: left out`);
  const dev = process.env.NODE_ENV !== 'production';
  const hmr = process.env.HOME_STUDIO_HMR === '1';
  // one token for each start: `bun --hot` runs this file again when a source file changes, which is no new start
  const saveToken: string = (globalThis as any).__homeStudioSaveToken ??= randomBytes(32).toString('base64url');
  const server = serveEditor(houses, PORT, dev, undefined, hmr, { writable: extra, saveToken });
  if (dev && !hmr) console.log('reload the page yourself to see code changes (bun run dev:live reloads it for you)');
  console.log(`home-studio editor: ${server.url}`);
  const written = dev && isLoopbackHost(process.env.HOME_STUDIO_HOST ?? '127.0.0.1') ? writableHouses(houses(), extra, [EXAMPLES, BUNDLED_EXAMPLES]) : new Map();
  for (const [n, d] of houses()) console.log(`  ${server.url}?example=${encodeURIComponent(n)}   ${d}${written.has(n) ? '   (Save writes here)' : ''}`);
}

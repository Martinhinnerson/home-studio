// Saving through the local server (#804, #805; docs/saving-and-sync.md, "Save through the local server"): the page sends
// the house and the server writes it into the folder it was started with, so Save works in every browser without a
// permission and after a reload.
//   POST /api/house-save/open  {house}                          → { token, place, folder, assets }
//   POST /api/house-save       {house, place, base, text, replace?, hand?} → { ok, unkept? }, or 409 { code: 'changed', text }: the file now
//   POST /api/house-save/look  {house, place, path}             → { taken }: whether a picture or model is at that path
//   POST /api/house-save/file  {house, place, path, data}       → { ok }: a picture or model (base64), never over another
// What keeps it safe, in this order. Only houses in folders named when the server was started, chosen by their name in
// its list: no request names a place on the disk. Only this server's own page, on this computer (`refuse`, and checkHost
// around every route), JSON only, with the token made at this start. `place` says which folder the page opened, so that
// after a restart another house of the same name is never written. A house: it must read as a valid one, it must have
// been read as it is on the disk now (`base`), the earlier text is kept in History first, and commitHouse writes it
// whole or not at all, under the lock the command line uses. A file: only in references/, models/ ..., by a plain name,
// with the bytes its name says, where nothing is yet. Links that lead out are refused, private, hidden and credential
// files are never named. Answers carry a code and never a path of this computer.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { constants, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { copyFile, link, mkdir, open, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { CommitConflict, commitHouse } from '../cli/commit.ts';
import { loadHouse } from '../core/index.ts';
import { holdsText, newestHolds, throttled } from '../core/snapshots.ts';
import { PROJECT_DIRS, isCredentialPath, isPrivateName, safeRelativePath } from '../io/project-deps.ts';
import { isPrivatePath, openProject } from '../io/project.ts';
import { createSnapshot, loadIndex } from '../io/snapshots.ts';
import { refuse } from './agent-api.ts';
import { SHOWN_MARK } from './shown-mark.ts';

export const SAVE_BASE = '/api/house-save', TOKEN_HEADER = 'x-home-studio-token';
/** Bytes of a house, as a version may have; of a picture or model, as own-model.ts allows; and of the requests around them. */
export const MAX_HOUSE = 2 * 1024 * 1024, MAX_FILE = 64 * 1024 * 1024;
const MAX_HOUSE_BODY = 3 * MAX_HOUSE, MAX_FILE_BODY = Math.ceil(MAX_FILE / 3) * 4 + 4096, MAX_VERSION_FILE = 100 * 1024 * 1024;
const AUTO_MINUTES = 10;                  // how often a save keeps a version, as versions-store.ts and the command line

const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
/** A request that is not done, with a code for the page and never a path of this computer. */
export class Refusal extends Error { constructor(readonly status: number, readonly code: string, message: string, readonly more: object = {}) { super(message); } }
export const no = (status: number, code: string, message: string, more?: object): never => { throw new Refusal(status, code, message, more); };

const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
/** The fingerprint a page sends of the text it last read: SHA-256 of its UTF-8 bytes, in hex. */
export const fingerprint = (text: string): string => sha(text);
const equalSecret = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
const lookAt = (p: string) => { try { return lstatSync(p); } catch { return null; } };
export const isLink = (p: string) => !!lookAt(p)?.isSymbolicLink();
const real = (p: string) => { try { return realpathSync.native(p); } catch { return resolve(p); } };
const inside = (root: string, p: string) => p === root || p.startsWith(root.endsWith(sep) ? root : root + sep);

/** Which of the server's houses may be written: name → folder. Only those in a folder named when it was started, and
 *  never one of the examples, also when an example's own folder is named. */
export function writableHouses(houses: Map<string, string>, named: readonly string[], examples: readonly string[]): Map<string, string> {
  const mine = new Set(named.filter(Boolean).map(real)), theirs = examples.map(real);
  return new Map([...houses].filter(([, dir]) => mine.has(real(dir)) && !theirs.some((e) => inside(e, real(dir)))));
}

export interface SaveOptions {
  houses: () => Map<string, string>;               // the writable ones only
  allows: (name: string, file: string) => boolean; // would the server hand out this file of the house (servedHouseFile)
  token?: string;                                  // default: a new one
}

export interface House { name: string; dir: string; file: string; place: string; assets: string; history: string }

async function body(req: Request, max: number): Promise<Record<string, unknown>> {
  if (Number(req.headers.get('content-length') ?? 0) > max) no(413, 'large', 'it is too large');
  const chunks: Uint8Array[] = []; let size = 0;
  if (req.body) for await (const chunk of req.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > max) no(413, 'large', 'it is too large');
    chunks.push(chunk);
  }
  let v: unknown;
  try { v = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); } catch { return no(400, 'bad', 'the body is not JSON'); }
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : no(400, 'bad', 'the body is not an object');
}

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
/** The file as the page reads it (without a byte order mark), or refused when it is not text. */
export function textOf(bytes: Buffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return no(409, 'failed', 'the house file is not plain UTF-8 text'); }
}

/** How many things in the text are not as the format says, or null when it does not read as a house. */
function problemsIn(text: string): number | null {
  try {
    const { document, problems } = loadHouse(text, { lenient: true });
    return Array.isArray((document.raw() as { floors?: unknown })?.floors) ? problems.length : null;
  } catch { return null; }
}

// what a file added from the page may be: the name assetName (house-files.ts) gives it, and the first bytes of its kind
const FILE_PATH = new RegExp(`^(${PROJECT_DIRS.join('|')})/[a-z0-9][a-z0-9-]{0,79}\\.(png|jpg|webp|pdf|glb)$`);
const starts = (b: Buffer, at: number, s: string) => b.subarray(at, at + s.length).toString('latin1') === s;
const KIND: Record<string, (b: Buffer) => boolean> = {
  png: (b) => starts(b, 0, '\x89PNG\r\n\x1a\n'), jpg: (b) => starts(b, 0, '\xff\xd8\xff'), webp: (b) => starts(b, 0, 'RIFF') && starts(b, 8, 'WEBP'),
  pdf: (b) => b.subarray(0, 1024).includes('%PDF-'), glb: (b) => starts(b, 0, 'glTF'),
};

/** The answer of `run`, or its refusal. Anything unforeseen is said in the terminal only, which may name a path. */
export async function reply(who: string, run: () => Promise<object>): Promise<Response> {
  try { return Response.json(await run(), { headers }); } catch (e) {
    if (e instanceof Refusal) return Response.json({ error: e.message, code: e.code, ...e.more }, { status: e.status, headers });
    console.warn(`${who}:`, e);
    const denied = ['EACCES', 'EPERM', 'EROFS'].includes((e as NodeJS.ErrnoException).code ?? '') || (e as Error).message === 'source is read-only';
    return Response.json(denied ? { error: 'the file may not be written', code: 'denied' } : { error: 'it could not be written', code: 'failed' }, { status: denied ? 403 : 500, headers });
  }
}

/** One after another for each key, whatever became of the one before. */
export function turns(): <T>(key: string, run: () => Promise<T>) => Promise<T> {
  const queue = new Map<string, Promise<unknown>>();
  return (key, run) => {
    const mine = (queue.get(key) ?? Promise.resolve()).then(run, run);
    const done = mine.catch(() => {}).then(() => { if (queue.get(key) === done) queue.delete(key); });
    queue.set(key, done);
    return mine;
  };
}

export function createHouseSave(o: SaveOptions) {
  const token = o.token ?? randomBytes(32).toString('base64url');
  const first = new Map<string, string>();       // a name keeps the folder it first had, whatever comes and goes in the list
  const inQueue = turns();

  function find(name: unknown): House {
    const dir = typeof name === 'string' ? o.houses().get(name) : undefined;
    if (typeof name !== 'string' || !dir) return no(404, 'readonly', 'this server does not write a house of that name');
    if (!first.has(name)) first.set(name, real(dir));
    if (first.get(name) !== real(dir)) no(409, 'moved', 'that name is another house now');
    const file = join(dir, 'house.yaml'), at = lookAt(file);
    if (!at) return no(404, 'gone', 'house.yaml is not there any more');
    if (!at.isFile() || at.nlink !== 1) no(403, 'link', 'house.yaml is a link, which is not written through');
    const project = openProject(dir), paths = openProject(file).paths;
    // the list serves <folder>/house.yaml: a project whose house is another file, or whose history is outside, is only read
    if (resolve(project.housePath) !== resolve(file) || !inside(resolve(dir), resolve(paths.history))) no(403, 'readonly', 'this house is only read here');
    return { name, dir, file, place: sha(`home-studio house ${real(dir)}`).slice(0, 32), assets: project.kind === 'folder' ? 'assets/' : '', history: paths.history };
  }
  const opened = (v: Record<string, unknown>): House => {
    const house = find(v.house);
    if (v.place !== house.place) no(409, 'moved', 'the page opened another house of that name');
    return house;
  };

  /** One write at a time for each folder, so that a second tab meets the first one's text and not its lock. */
  const inTurn = <T>(house: House, run: () => Promise<T>): Promise<T> => inQueue(house.place, run);

  const revision = (text: string) => createHash('sha256').update(text).digest('base64url');
  const allow = (house: House) => (f: string) => o.allows(house.name, f) && statSync(f).size <= MAX_VERSION_FILE;
  const checkHistory = (house: House): void => {
    if ([house.history, join(house.history, 'objects'), join(house.history, 'index.json')].some(isLink)) no(403, 'link', 'the history folder is a link, which is not written through');
  };
  /** The text on the disk, kept in History before it is replaced, once: always for a save by hand and when something else
   *  wrote it, else at most one in ten minutes. Without its version nothing is written. */
  function keepVersion(house: House, disk: string, always: boolean): void {
    checkHistory(house);
    try {
      const index = loadIndex(house.file);
      if (holdsText(index, revision(disk)) || (!always && throttled(index, 'before-save', new Date(), AUTO_MINUTES))) return;
      createSnapshot(house.file, { reason: 'before-save', text: disk, allow: allow(house) });
    } catch (e) {
      console.warn('house-save: no version was kept:', e);
      no(500, 'history', 'the earlier version could not be kept, so nothing was written');
    }
  }

  /** What a person saved, kept as well (#896): another program that writes the file later cannot lose it. The house is
   *  written by now, so a version that cannot be kept is only told. */
  function keepSaved(house: House, text: string): { unkept?: true } {
    try {
      checkHistory(house);
      if (!newestHolds(loadIndex(house.file), revision(text))) createSnapshot(house.file, { reason: 'saved', text, allow: allow(house) });
      return {};
    } catch (e) {
      console.warn('house-save: the saved version was not kept:', e);
      return { unkept: true };
    }
  }

  async function save(v: Record<string, unknown>): Promise<object> {
    const { text, base, replace, hand } = v;
    if (typeof text !== 'string' || !text || typeof base !== 'string' || !/^[0-9a-f]{64}$/.test(base) || [replace, hand].some((x) => x !== undefined && typeof x !== 'boolean')) return no(400, 'bad', 'a save is {house, place, base, text, replace?, hand?}');
    const sent = Buffer.from(text);
    if (sent.length > MAX_HOUSE) no(413, 'large', 'the house is too large');
    if (text.includes(SHOWN_MARK.trimEnd())) no(422, 'design', 'this is the house with designs shown on it, not the house itself');
    const problems = problemsIn(text);
    if (problems === null || sent.toString() !== text) return no(422, 'unread', 'the text does not read as a house');
    const house = opened(v);
    return inTurn(house, async () => {
      const bytes = readFileSync(house.file), disk = textOf(bytes);
      if (fingerprint(disk) !== base) no(409, 'changed', 'the file changed since it was read', { text: disk });
      const done = () => ({ ok: true, ...(hand === true ? keepSaved(house, text) : {}) });
      if (disk === text) return done();
      // a house that had something wrong before may be saved, but no save adds to it
      if (problems > 0 && problems > (problemsIn(disk) ?? 0)) no(422, 'unread', 'the text is not a valid house');
      keepVersion(house, disk, replace === true || hand === true);
      try { await commitHouse(house.file, bytes, bytes.subarray(0, 3).equals(BOM) ? Buffer.concat([BOM, sent]) : sent, { keep: false }); } catch (e) {
        if (!(e instanceof CommitConflict)) throw e;
        const now = readFileSync(house.file);
        if (!now.equals(bytes)) no(409, 'changed', 'the file changed since it was read', { text: textOf(now) });
        no(423, 'locked', 'another program is writing the house (house.yaml.home-studio.lock)');
      }
      return done();
    });
  }

  /** Where a picture or model of that path goes, or refused. */
  function fileAt(house: House, path: unknown): string {
    if (typeof path !== 'string' || !safeRelativePath(path) || !path.startsWith(house.assets) || !FILE_PATH.test(path.slice(house.assets.length))
      || isCredentialPath(path) || isPrivateName(path)) return no(403, 'path', 'a picture or model goes in the house’s own folders, under a plain name');
    const at = join(house.dir, path);
    if (isPrivatePath(openProject(house.dir), at)) no(403, 'link', 'that folder is private or leads out of the house’s folder');
    return at;
  }

  async function add(house: House, v: Record<string, unknown>): Promise<object> {
    const at = fileAt(house, v.path);
    if (typeof v.data !== 'string' || !v.data) return no(400, 'bad', 'a file is {house, place, path, data}');
    const bytes = Buffer.from(v.data, 'base64');
    if (bytes.length > MAX_FILE) no(413, 'large', 'the file is too large');
    if (!KIND[at.slice(at.lastIndexOf('.') + 1)]!(bytes)) no(422, 'kind', 'the file is not what its name says');
    return inTurn(house, async () => {
      const there = lookAt(at);
      const same = () => { const s = lookAt(at); return !!s?.isFile() && s.size === bytes.length && readFileSync(at).equals(bytes); };
      if (there) return same() ? { ok: true } : no(409, 'taken', 'another file has that name');
      await mkdir(dirname(at), { recursive: true });
      fileAt(house, v.path);                             // again, now that its folder is there
      const tmp = join(dirname(at), `.${basename(at)}.${randomUUID()}.tmp`);
      try {
        const f = await open(tmp, 'wx');
        try { await f.writeFile(bytes); await f.sync(); } finally { await f.close(); }
        // whole, and never over a file that appeared meanwhile; a disk without hard links gets an exclusive copy
        await link(tmp, at).catch((e) => { if (e.code === 'EEXIST') throw e; return copyFile(tmp, at, constants.COPYFILE_EXCL); });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        if (!same()) no(409, 'taken', 'another file has that name');
      } finally { await unlink(tmp).catch(() => {}); }
      return { ok: true };
    });
  }

  /** What a request asks, once it is this server's page on this computer that asks it, as JSON and with the token. */
  async function asked(req: Request, srv: Parameters<typeof refuse>[1], base: string, routes: readonly string[], o: { max: (what: string) => number; open?: string }): Promise<{ what: string; v: Record<string, unknown> }> {
    if (refuse(req, srv)) no(403, 'refused', 'only the editor on this server, on this computer, may save');
    const what = new URL(req.url).pathname.slice(base.length);
    if (!routes.includes(what)) no(404, 'bad', 'not found');
    if (req.method !== 'POST') no(405, 'bad', 'POST only');
    if (!/^application\/json\s*(;|$)/i.test(req.headers.get('content-type') ?? '')) no(415, 'bad', 'send application/json');
    if (what !== o.open && !equalSecret(req.headers.get(TOKEN_HEADER) ?? '', token)) no(403, 'token', 'the server was started again since this page was opened');
    return { what, v: await body(req, o.max(what)) };
  }

  async function answer(req: Request, srv: Parameters<typeof refuse>[1]): Promise<object> {
    const { what, v } = await asked(req, srv, SAVE_BASE, ['', '/open', '/look', '/file'], { max: (w) => (w === '/file' ? MAX_FILE_BODY : w === '' ? MAX_HOUSE_BODY : 4096), open: '/open' });
    if (what === '') return save(v);
    if (what === '/open') {
      const house = find(v.house);
      return { token, place: house.place, folder: basename(resolve(house.dir)), assets: house.assets };
    }
    const house = opened(v);
    return what === '/look' ? { taken: !!lookAt(fileAt(house, v.path)) } : add(house, v);
  }

  return {
    names: () => [...o.houses().keys()],
    // for the other route that writes a house of this list (house-ha-api.ts): the same checks, and one write at a time
    asked, opened, inTurn,
    handle: (req: Request, srv: Parameters<typeof refuse>[1]): Promise<Response> => reply('house-save', () => answer(req, srv)),
  };
}
export type HouseSave = ReturnType<typeof createHouseSave>;

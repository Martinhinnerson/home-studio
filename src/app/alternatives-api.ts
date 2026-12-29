// Design alternatives of a house the dev server serves (#388): the files of `<house>.alts/` (alts/ in a project folder),
// written the way `home-studio alt` writes them. Development only. They are listed and read as the renovation view does
// (api/project-files?alts=1, then the file).
//   POST   /api/alternatives?house=<name>              {title, text}          → { name }: a whole copy of the sent house
//   POST   /api/alternatives/<name>/adopt?house=       {seen, text, unlock?}  → { text, original }: the house with it taken in
//   DELETE /api/alternatives/<name>?house=             {seen}                 → { ok }
//   POST   /api/alternatives?house=<name>              {yaml}                 → { name }: an alternative file sent whole: a design
//                                                                                of a building (#688), a new or copied one (#842)
//   PUT    /api/alternatives/<name>?house=             {seen, yaml}           → { ok }: that file, changed (edited, renamed);
//                                                                                a design stays one of the same building
// `text` is the open house, unsaved edits included; `seen` the revision of the alternative's file the person looked at.
// Adopting decides as the command line does (core/adopt.ts) and keeps the house as it was as original-<date>. It never
// writes the house: the editor takes the text as one undo step and the person saves. Access checks: agent-api.ts refuse.
import { existsSync, lstatSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { assertAdoptable, copyAlt, freeName, keptAlt, planAdoption } from '../core/adopt.ts';
import { AltError, ALT_NAME, altDir, parseAlt, stringifyAlt, type Alternative } from '../core/alternatives.ts';
import { loadHouse } from '../core/index.ts';
import { revisionOf } from '../core/sha256.ts';
import { altText } from '../cli/alt.ts';
import { openProject } from '../io/project.ts';
import { refuse } from './agent-api.ts';

const BASE = '/api/alternatives', MAX_BODY = 4 * 1024 * 1024, MAX_ALTS = 500;
const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const fail = (error: string, status = 400, more: object = {}) => Response.json({ error, ...more }, { status, headers });
const isLink = (p: string) => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };
const STATUS = { invalid_input: 400, not_found: 404, exists: 409, stale: 409, conflict: 409 } as const;

async function body(req: Request): Promise<Record<string, unknown> | Response> {
  if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return fail('send application/json', 415);
  const chunks: Uint8Array[] = []; let size = 0;
  if (req.body) for await (const chunk of req.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > MAX_BODY) return fail('the house is too large', 413);
    chunks.push(chunk);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : fail('the body is not an object');
  } catch { return fail('the body is not JSON'); }
}

export async function handleAlternatives(req: Request, srv: Parameters<typeof refuse>[1], houseDir?: string): Promise<Response> {
  if (refuse(req, srv)) return fail('only the editor on this server, on this computer, may use alternatives', 403);
  if (!houseDir) return fail('no such house', 404);
  const parts = new URL(req.url).pathname.slice(BASE.length).split('/').filter(Boolean), name = parts[0];
  const create = req.method === 'POST' && !parts.length, adopt = req.method === 'POST' && parts.length === 2 && parts[1] === 'adopt', remove = req.method === 'DELETE' && parts.length === 1;
  const replace = req.method === 'PUT' && parts.length === 1;
  if (!create && !adopt && !remove && !replace) return fail('POST, PUT or DELETE', 405);
  if (name !== undefined && !ALT_NAME.test(name)) return fail('no such alternative', 404);
  try {
    const house = openProject(houseDir).housePath, dir = altDir(house), at = (n: string) => join(dir, `${n}.yaml`);
    if (isLink(dir)) return fail('the folder of alternatives is a link', 403);      // it would read and write somewhere else
    const sent = await body(req);
    if (sent instanceof Response) return sent;
    const taken = (n: string) => existsSync(at(n)) || isLink(at(n));
    /** Never over another file: two made at once cannot replace each other. */
    const write = async (a: Alternative) => { await mkdir(dir, { recursive: true }); await writeFile(at(a.name), stringifyAlt(a), { flag: 'wx' }); };
    const loads = (text: string) => { loadHouse(text, { dir: dirname(house), lenient: true }); };

    /** An alternative file sent whole: a design of one building or another design of the whole house, and it loads. */
    const sentAlt = (yaml: unknown): Alternative | null => {
      if (typeof yaml !== 'string') return null;
      const a = parseAlt(yaml);
      if (!ALT_NAME.test(a.name)) return null;
      loads(altText(a));
      return a;
    };

    if (create && sent.yaml !== undefined) {
      const a = sentAlt(sent.yaml);
      if (!a) return fail('an alternative file is {yaml}');
      if (existsSync(dir) && readdirSync(dir).length >= MAX_ALTS) return fail('there are too many alternatives; delete some first', 409);
      const named = { ...a, name: freeName(a.name, taken) };
      await write(named);
      return Response.json({ name: named.name }, { headers });
    }
    if (create) {
      const { title, text } = sent;
      if (typeof title !== 'string' || !title.trim() || title.length > 80 || typeof text !== 'string' || !text) return fail('an alternative is {title, text}');
      if (existsSync(dir) && readdirSync(dir).length >= MAX_ALTS) return fail('there are too many alternatives; delete some first', 409);
      loads(text);
      const a = copyAlt(title.trim(), text, taken);
      await write(a);
      return Response.json({ name: a.name }, { headers });
    }

    const file = at(name!);
    if (!existsSync(file) || isLink(file)) return fail('no such alternative', 404);
    const raw = readFileSync(file, 'utf8');
    if (sent.seen !== revisionOf(raw)) return fail('the alternative changed on disk since it was read', 409, { code: 'changed' });
    if (remove) { unlinkSync(file); return Response.json({ ok: true }, { headers }); }
    if (replace) {
      const a = sentAlt(sent.yaml);
      if (!a) return fail('an alternative file is {yaml}');
      const was = parseAlt(raw);
      if ((a.building ?? '') !== (was.building ?? '') || !a.look !== !was.look) return fail('a design stays a design of the same building, a look stays a look, and an alternative of the whole house stays one');
      await writeFile(file, stringifyAlt(a));
      return Response.json({ ok: true }, { headers });
    }

    const { text, unlock } = sent;
    if (typeof text !== 'string' || !text || (unlock !== undefined && !(Array.isArray(unlock) && unlock.every((u) => typeof u === 'string')))) return fail('adopting needs {seen, text, unlock?}');
    const a = parseAlt(raw);
    assertAdoptable(a, revisionOf(text));
    const plan = planAdoption(a, altText(a), text, { unlock: unlock as string[] | undefined });
    if (plan.outcome !== 'ready') return fail(`the alternative cannot be taken: ${plan.outcome}`, 409, { code: plan.outcome });
    loads(plan.text!);
    const original = keptAlt(a, text, plan.text!, taken);
    await write(original);
    return Response.json({ text: plan.text, original: original.name }, { headers });
  } catch (e) {
    if (e instanceof AltError) return fail(e.message, STATUS[e.code], { code: e.code });
    if (!(e as NodeJS.ErrnoException).code) return fail((e as Error).message);        // the sent house or the alternative cannot be read
    console.warn('alternatives:', e);
    return fail('the alternatives of this house could not be read or written', 500);
  }
}

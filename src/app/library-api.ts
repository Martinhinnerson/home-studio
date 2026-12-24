// The person's own library of pieces (#418, src/agent/task-protocol.ts), shared by their houses and kept on this
// computer as <config>/library/<id>.json (HOME_STUDIO_CONFIG moves the config folder). Needs no AI.
//   GET    /api/library/models        → { models: LibraryEntry[], warnings: [{file, message}] }
//   PUT    /api/library/models/<id>   LibraryEntry without id → the entry saved
//   DELETE /api/library/models/<id>   → { deleted }
// The same access checks as the agent routes: this computer, this page, JSON. A file that cannot be read as an entry is
// left out and named in `warnings`. The id is the file name and is checked, so no request names a path.
import { randomBytes } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { refuse } from './agent-api.ts';
import { configDir } from '../ha/config.ts';
import { MODEL_ID } from '../core/model-spec.ts';
import { specCheck, type SpecCheck } from '../agent/tasks/spec-check.ts';
import type { LibraryEntry } from '../agent/task-protocol.ts';

/** bytes of one entry, and how many are read */
const MAX_ENTRY = 256 * 1024, MAX_ENTRIES = 1000;
const BASE = '/api/library/models';

export interface LibraryOptions { dir?: string; env?: Record<string, string | undefined>; check?: SpecCheck }
export interface LibraryWarning { file: string; message: string }

export const libraryDir = (o: LibraryOptions = {}) => o.dir ?? join(configDir({ env: o.env }), 'library');

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** An entry without its id, or what is wrong with it. `draw` also asks whether the parts can be drawn. */
function entry(v: unknown, check: SpecCheck, draw: boolean): { ok: true; entry: Omit<LibraryEntry, 'id'> } | { ok: false; problems: string[] } {
  const no = (...problems: string[]) => ({ ok: false as const, problems });
  if (!isObj(v) || Object.keys(v).some((k) => !['spec', 'made', 'by'].includes(k))) return no('an entry is {spec, made, by?}');
  if (typeof v.made !== 'string' || v.made.length > 40 || Number.isNaN(Date.parse(v.made))) return no('made is a date');
  if (v.by !== undefined && v.by !== 'ai' && v.by !== 'person') return no("by is 'ai' or 'person'");
  const spec = check.parseModelSpec(v.spec);
  if (!spec.ok) return no(...spec.problems);
  const problems = draw ? check.modelProblems(spec.spec) : [];
  return problems.length ? no(...problems) : { ok: true, entry: { spec: spec.spec, made: v.made, ...(v.by ? { by: v.by } : {}) } };
}

export function loadLibrary(o: LibraryOptions = {}): { models: LibraryEntry[]; warnings: LibraryWarning[] } {
  const dir = libraryDir(o), check = o.check ?? specCheck;
  const models: LibraryEntry[] = [], warnings: LibraryWarning[] = [];
  let names: string[];
  try { names = readdirSync(dir).filter((n) => n.endsWith('.json') && !n.startsWith('.')).sort(); } catch { return { models, warnings }; }
  for (const file of names) {
    const skip = (message: string) => warnings.push({ file, message: `skipped: ${message}` });
    const id = file.slice(0, -5);
    if (!MODEL_ID.test(id)) { skip('the file name is not a model id'); continue; }
    if (models.length >= MAX_ENTRIES) { skip(`more than ${MAX_ENTRIES} pieces`); continue; }
    try {
      const st = lstatSync(join(dir, file));
      if (!st.isFile()) { skip('not a plain file'); continue; }
      if (st.size > MAX_ENTRY) { skip('too large'); continue; }
      const r = entry(JSON.parse(readFileSync(join(dir, file), 'utf8')), check, false);
      if (r.ok) models.push({ id, ...r.entry }); else skip(r.problems.slice(0, 3).join('; '));
    } catch { skip('it could not be read as JSON'); }
  }
  return { models, warnings };
}

async function readBody(req: Request): Promise<string | null> {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_ENTRY) return null;
  const chunks: Uint8Array[] = []; let size = 0;
  if (req.body) for await (const chunk of req.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > MAX_ENTRY) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function handleLibrary(req: Request, srv: Parameters<typeof refuse>[1], o: LibraryOptions = {}): Promise<Response> {
  const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
  const fail = (error: string, status = 400, problems?: string[]) => Response.json({ error, ...(problems ? { problems } : {}) }, { status, headers });
  if (refuse(req, srv)) return fail('only the editor on this server, on this computer, may use the library', 403);
  const path = new URL(req.url).pathname;
  if (path === BASE) return req.method === 'GET' ? Response.json(loadLibrary(o), { headers }) : fail('GET only', 405);
  const id = path.startsWith(`${BASE}/`) ? path.slice(BASE.length + 1) : '';
  if (!MODEL_ID.test(id)) return fail('an id is up to 48 of a-z, 0-9 and -, starting with a letter or digit');
  const file = join(libraryDir(o), `${id}.json`);
  if (req.method === 'DELETE') {
    try { await unlink(file); } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'ENOENT' ? Response.json({ deleted: false }, { headers }) : fail('it could not be removed', 500);
    }
    return Response.json({ deleted: true }, { headers });
  }
  if (req.method !== 'PUT') return fail('PUT or DELETE', 405);
  if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return fail('send application/json', 415);
  const body = await readBody(req);
  if (body === null) return fail('the piece is too large', 413);
  let value: unknown;
  try { value = JSON.parse(body); } catch { return fail('the body is not JSON'); }
  const r = entry(value, o.check ?? specCheck, true);
  if (!r.ok) return fail('this piece cannot be saved', 422, r.problems);
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await mkdir(libraryDir(o), { recursive: true, mode: 0o700 });
    await writeFile(tmp, JSON.stringify(r.entry, null, 1) + '\n', { mode: 0o600, flag: 'wx' });
    await rename(tmp, file);
  } catch {
    await rm(tmp, { force: true }).catch(() => {});
    return fail('it could not be saved', 500);
  }
  return Response.json({ id, ...r.entry } satisfies LibraryEntry, { headers });
}

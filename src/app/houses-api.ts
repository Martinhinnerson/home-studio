// "My houses" (#748): houses the person has saved to try again, shared by their houses and kept on this computer as
// <config>/houses/<id>.json (HOME_STUDIO_CONFIG moves the config folder), as their own furniture is (library-api.ts).
//   GET    /api/library/houses        → { houses: [{id, name, made, text}], warnings: [{file, message}] }
//   PUT    /api/library/houses/<id>   {name, made, text} → the entry saved
//   DELETE /api/library/houses/<id>   → { deleted }
// `text` is a house file holding that one house. The same access checks as the library routes; the id is the file name
// and is checked, so no request names a path.
import { randomBytes } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { refuse } from './agent-api.ts';
import { configDir } from '../ha/config.ts';
import { loadHouse } from '../core/index.ts';

const MAX_ENTRY = 512 * 1024, MAX_ENTRIES = 500, BASE = '/api/library/houses';
const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
export interface MyHouse { id: string; name: string; made: string; text: string }
export interface HousesOptions { dir?: string; env?: Record<string, string | undefined> }

export const housesDir = (o: HousesOptions = {}) => o.dir ?? join(configDir({ env: o.env }), 'houses');

/** An entry without its id, or what is wrong with it. */
function entry(v: unknown): { ok: true; entry: Omit<MyHouse, 'id'> } | { ok: false; problem: string } {
  const no = (problem: string) => ({ ok: false as const, problem });
  const o = v as Record<string, unknown>;
  if (!o || typeof o !== 'object' || Object.keys(o).some((k) => !['name', 'made', 'text'].includes(k))) return no('an entry is {name, made, text}');
  if (typeof o.name !== 'string' || !o.name.trim() || o.name.length > 80) return no('name is up to 80 characters');
  if (typeof o.made !== 'string' || o.made.length > 40 || Number.isNaN(Date.parse(o.made))) return no('made is a date');
  if (typeof o.text !== 'string' || !o.text.trim()) return no('text is a house file');
  try { loadHouse(o.text, { lenient: true }); } catch (e) { return no(`it is not a house file: ${(e as Error).message.slice(0, 200)}`); }
  return { ok: true, entry: { name: o.name.trim(), made: o.made, text: o.text } };
}

export function loadMyHousesFrom(o: HousesOptions = {}): { houses: MyHouse[]; warnings: { file: string; message: string }[] } {
  const dir = housesDir(o), houses: MyHouse[] = [], warnings: { file: string; message: string }[] = [];
  let names: string[];
  try { names = readdirSync(dir).filter((n) => n.endsWith('.json') && !n.startsWith('.')).sort(); } catch { return { houses, warnings }; }
  for (const file of names) {
    const skip = (message: string) => warnings.push({ file, message: `skipped: ${message}` });
    const id = file.slice(0, -5);
    if (!ID.test(id)) { skip('the file name is not an id'); continue; }
    if (houses.length >= MAX_ENTRIES) { skip(`more than ${MAX_ENTRIES} houses`); continue; }
    try {
      const st = lstatSync(join(dir, file));
      if (!st.isFile()) { skip('not a plain file'); continue; }
      if (st.size > MAX_ENTRY) { skip('too large'); continue; }
      const r = entry(JSON.parse(readFileSync(join(dir, file), 'utf8')));
      if (r.ok) houses.push({ id, ...r.entry }); else skip(r.problem);
    } catch { skip('it could not be read as JSON'); }
  }
  return { houses, warnings };
}

export async function handleHouses(req: Request, srv: Parameters<typeof refuse>[1], o: HousesOptions = {}): Promise<Response> {
  const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
  const fail = (error: string, status = 400) => Response.json({ error }, { status, headers });
  if (refuse(req, srv)) return fail('only the editor on this server, on this computer, may use the library', 403);
  const path = new URL(req.url).pathname;
  if (path === BASE) return req.method === 'GET' ? Response.json(loadMyHousesFrom(o), { headers }) : fail('GET only', 405);
  const id = path.startsWith(`${BASE}/`) ? path.slice(BASE.length + 1) : '';
  if (!ID.test(id)) return fail('an id is up to 48 of a-z, 0-9 and -, starting with a letter or digit');
  const file = join(housesDir(o), `${id}.json`);
  if (req.method === 'DELETE') {
    try { await unlink(file); } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'ENOENT' ? Response.json({ deleted: false }, { headers }) : fail('it could not be removed', 500);
    }
    return Response.json({ deleted: true }, { headers });
  }
  if (req.method !== 'PUT') return fail('PUT or DELETE', 405);
  if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return fail('send application/json', 415);
  if (Number(req.headers.get('content-length') ?? 0) > MAX_ENTRY) return fail('the house is too large', 413);
  const body = await req.text();
  if (body.length > MAX_ENTRY) return fail('the house is too large', 413);
  let value: unknown;
  try { value = JSON.parse(body); } catch { return fail('the body is not JSON'); }
  const r = entry(value);
  if (!r.ok) return fail(r.problem, 422);
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await mkdir(housesDir(o), { recursive: true, mode: 0o700 });
    await writeFile(tmp, JSON.stringify(r.entry, null, 1) + '\n', { mode: 0o600, flag: 'wx' });
    await rename(tmp, file);
  } catch {
    await rm(tmp, { force: true }).catch(() => {});
    return fail('it could not be saved', 500);
  }
  return Response.json({ id, ...r.entry }, { headers });
}

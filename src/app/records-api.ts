// What the person noted about their things (#461, core/records.ts), for a house on the dev server. Private data.
//   GET /api/records?house=<name>                       → { records }
//   PUT /api/records?house=<name>  {id, record, base}   → { records }: one record written (null: removed)
// The access checks of the other local routes (refuse): only the editor, only on this computer, only houses the server
// already serves. The file is where the CLI keeps it (private/records.yaml or <house>.records.yaml); no request names a
// path, a linked file is refused, and nothing here reaches a build, an export or the chat.
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseRecords, putRecord, RecordsConflict, RecordsError } from '../core/records.ts';
import { openProject } from '../io/project.ts';
import { refuse } from './agent-api.ts';

const MAX_BODY = 256 * 1024;
const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const fail = (error: string, status = 400) => Response.json({ error }, { status, headers });
const isLink = (p: string) => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };

export async function handleRecords(req: Request, srv: Parameters<typeof refuse>[1], houseDir: string | undefined): Promise<Response> {
  if (refuse(req, srv)) return fail('only the editor on this server, on this computer, may use the records', 403);
  if (!houseDir) return fail('no such house', 404);
  if (req.method !== 'GET' && req.method !== 'PUT') return fail('GET or PUT', 405);
  let body: { id?: unknown; record?: any; base?: any } | null = null;
  if (req.method === 'PUT') {
    if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return fail('send application/json', 415);
    if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return fail('the record is too large', 413);
    const text = await req.text();
    if (text.length > MAX_BODY) return fail('the record is too large', 413);
    try { body = JSON.parse(text); } catch { return fail('the body is not JSON'); }
    if (typeof body?.id !== 'string' || body.record === undefined || body.base === undefined) return fail('send {id, record, base}');
  }
  try {
    const project = openProject(houseDir), file = project.paths.records;
    if (isLink(file) || (dirname(file) !== dirname(project.housePath) && isLink(dirname(file)))) return fail('the records file is a link', 403);
    // from here to the rename nothing waits, so two requests cannot interleave
    let text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    if (body) {
      text = putRecord(text, body.id as string, body.record, body.base);
      mkdirSync(dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      try { writeFileSync(tmp, text, { mode: 0o600 }); renameSync(tmp, file); } finally { rmSync(tmp, { force: true }); }
    }
    return Response.json({ records: parseRecords(text).records }, { headers });
  } catch (e) {
    if (e instanceof RecordsConflict) return fail(e.message, 409);
    if (e instanceof RecordsError) return fail(e.message, 422);
    return fail('the records of this house could not be read or written', 500);      // no path, no contents
  }
}

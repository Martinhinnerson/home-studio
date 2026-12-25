// The measurement session (#262) of a house on the dev server, for the editor's panel (#588). Private data.
//   GET  /api/measure?house=<name>             → { log }: the log file's text
//   POST /api/measure?house=<name>  {entries}  → { log }: the entries added to it
// The access checks of the other local routes (refuse): only the editor, only on this computer, only houses the server
// already serves. The file is where the CLI keeps it (private/measure.yaml or <house>.measure.yaml); no request names a
// path, a linked file is refused, and the house file is never touched.
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { appendedLog } from '../core/measure-session.ts';
import { openProject } from '../io/project.ts';
import { refuse } from './agent-api.ts';
import { cleanEntries } from './measure-entries.ts';

const MAX_BODY = 512 * 1024;
const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const fail = (error: string, status = 400) => Response.json({ error }, { status, headers });
const isLink = (p: string) => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };

export async function handleMeasure(req: Request, srv: Parameters<typeof refuse>[1], houseDir: string | undefined): Promise<Response> {
  if (refuse(req, srv)) return fail('only the editor on this server, on this computer, may use the measurements', 403);
  if (!houseDir) return fail('no such house', 404);
  if (req.method !== 'GET' && req.method !== 'POST') return fail('GET or POST', 405);
  let add: ReturnType<typeof cleanEntries> = null;
  if (req.method === 'POST') {
    if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return fail('send application/json', 415);
    if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return fail('too large', 413);
    const text = await req.text();
    if (text.length > MAX_BODY) return fail('too large', 413);
    try { add = cleanEntries(JSON.parse(text)?.entries); } catch { return fail('the body is not JSON'); }
    if (!add) return fail('send {entries} of the measurement log');
  }
  try {
    const project = openProject(houseDir), file = project.paths.measure;
    if (isLink(file) || (dirname(file) !== dirname(project.housePath) && isLink(dirname(file)))) return fail('the measurement file is a link', 403);
    // from here to the rename nothing waits, so two requests cannot interleave
    let log = existsSync(file) ? readFileSync(file, 'utf8') : '';
    if (add) {
      log = appendedLog(log, add);
      mkdirSync(dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      try { writeFileSync(tmp, log, { mode: 0o600 }); renameSync(tmp, file); } finally { rmSync(tmp, { force: true }); }
    }
    return Response.json({ log }, { headers });
  } catch {
    return fail('the measurements of this house could not be read or written', 500);   // no path, no contents
  }
}

// The automation drafts (#286) of a house on the dev server, in the folder the CLI keeps them in (io/automation-store.ts).
//   GET    /api/automations?house=<name>                    → { drafts: [{name, text}] }
//   PUT    /api/automations?house=<name>  {draft, base}     → { drafts }: base null: a new one; else the text it replaces
//   DELETE /api/automations?house=<name>  {name, base}      → { drafts }
// The access checks of the other local routes (refuse). Only files: nothing here knows Home Assistant, and there is no
// route that installs a draft (that is the CLI's reviewed step).
import { DraftStoreError, readStoredText, removeDraft, storedNames, writeDraft, type StoreCode } from '../io/automation-store.ts';
import { readDraft } from '../core/automation-draft.ts';
import { openProject } from '../io/project.ts';
import { refuse } from './agent-api.ts';

const MAX_BODY = 128 * 1024, MAX_DRAFTS = 500;
const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const fail = (error: string, status = 400) => Response.json({ error }, { status, headers });
const STATUS: Record<StoreCode, number> = { invalid_input: 400, path_refused: 403, not_found: 404, exists: 409, changed: 409, invalid_draft: 422 };

export async function handleAutomations(req: Request, srv: Parameters<typeof refuse>[1], houseDir: string | undefined): Promise<Response> {
  if (refuse(req, srv)) return fail('only the editor on this server, on this computer, may use the automation drafts', 403);
  if (!houseDir) return fail('no such house', 404);
  if (!['GET', 'PUT', 'DELETE'].includes(req.method)) return fail('GET, PUT or DELETE', 405);
  let body: any = null;
  if (req.method !== 'GET') {
    if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return fail('send application/json', 415);
    if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return fail('the draft is too large', 413);
    const text = await req.text();
    if (text.length > MAX_BODY) return fail('the draft is too large', 413);
    try { body = JSON.parse(text); } catch { return fail('the body is not JSON'); }
    const base = body?.base;
    if (req.method === 'PUT' ? !body?.draft || (base !== null && typeof base !== 'string') : typeof base !== 'string') return fail('send {draft, base} or {name, base}');
  }
  try {
    const dir = openProject(houseDir).paths.automations;
    if (req.method === 'PUT') {
      const { draft, problems } = readDraft(body.draft);
      if (problems.length) return fail(problems.map((p) => `${p.at}: ${p.message}`).join('; ').slice(0, 1200), 422);
      if (body.base === null && storedNames(dir).length >= MAX_DRAFTS) return fail('there are too many drafts', 409);
      writeDraft(dir, draft, body.base);
    } else if (req.method === 'DELETE') removeDraft(dir, body.name, body.base);
    return Response.json({ drafts: storedNames(dir).map((name) => ({ name, text: readStoredText(dir, name) })) }, { headers });
  } catch (e) {
    if (e instanceof DraftStoreError) return fail(e.message, STATUS[e.code]);
    return fail('the drafts of this house could not be read or written', 500);      // no path, no contents
  }
}

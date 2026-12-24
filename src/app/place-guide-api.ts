// The placement guide's skip list over HTTP (#420, src/io/placement-state.ts), development server only. The page
// builds the guide itself from GET /api/ha/snapshot; this keeps only which devices were left out, per house.
//   GET  /api/place-guide/state?house=<name>                     → { skipped: [entry id] }
//   POST /api/place-guide/skip?house=<name> {ids, skip: boolean} → { skipped } (skip false: bring back)
// The same access checks as the agent and library routes: this computer, this page, JSON. The house is one of the
// server's by name, so no request names a path. Nothing goes to Home Assistant.
import { refuse } from './agent-api.ts';
import { readPlacementState, setSkipped } from '../io/placement-state.ts';

const MAX_BODY = 32 * 1024, MAX_IDS = 500, MAX_ID = 300;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const fail = (status: number, error: string) => json({ error }, status);

export async function handlePlaceGuide(req: Request, srv: Parameters<typeof refuse>[1], houseDir: (name: string) => string | undefined): Promise<Response> {
  const why = refuse(req, srv);
  if (why) return fail(403, why);
  const url = new URL(req.url), route = url.pathname.slice('/api/place-guide/'.length);
  const method = route === 'state' ? 'GET' : route === 'skip' ? 'POST' : null;
  if (!method) return fail(404, 'not found');
  if (req.method !== method) return fail(405, `use ${method}`);
  const name = url.searchParams.get('house'), dir = name ? houseDir(name) : undefined;
  if (!dir) return fail(404, 'no such house');
  try {
    if (method === 'GET') return json({ skipped: readPlacementState(dir).skipped });
    if (!(req.headers.get('content-type') ?? '').startsWith('application/json')) return fail(415, 'send application/json');
    if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return fail(413, 'the request is too large');
    const text = await req.text();
    if (text.length > MAX_BODY) return fail(413, 'the request is too large');
    let body: any;
    try { body = JSON.parse(text); } catch { return fail(400, 'body is not JSON'); }
    const ids = body?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_IDS || !ids.every((x) => typeof x === 'string' && x && x.length <= MAX_ID) || typeof body.skip !== 'boolean') {
      return fail(400, 'send {ids: [device id], skip: true or false}');
    }
    return json({ skipped: setSkipped(dir, ids, body.skip).skipped });
  } catch {
    return fail(500, 'could not read or write the placement state');   // the message could name a path
  }
}

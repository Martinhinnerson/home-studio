// The task list's HTTP API (development server only): /api/tasks, /api/tasks/:id, /api/tasks/files/<id>-<n>.png.
// Same-origin requests from localhost only; every path is built from a validated number or a strict file name.

import { SketchError } from '../tasks/sketch.ts';
import { join } from 'node:path';
import { taskSketch, attachmentsOf, createTask, defaultTasksDir, getTask, listTasks, saveAttachment, TaskError, updateTask, type Task } from '../tasks/store.ts';

export const MAX_SCREENSHOT = 8 * 1024 * 1024;   // decoded PNG bytes
const MAX_BODY = 12 * 1024 * 1024;                // request body
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
const fail = (status: number, error: string) => json({ error }, status);

/** null when the request may proceed, else the refusal. */
export function originProblem(req: Request): Response | null {
  const host = req.headers.get('host') ?? '';
  if (!LOCAL.test(host)) return fail(403, 'tasks are only served to localhost');
  const origin = req.headers.get('origin');
  if (origin !== null && !(origin === `http://${host}` || origin === `https://${host}`)) return fail(403, 'cross-origin request refused');
  const site = req.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin' && site !== 'none') return fail(403, 'cross-origin request refused');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    if (origin === null && site === null) return fail(403, 'an Origin header is required');
    if (!(req.headers.get('content-type') ?? '').startsWith('application/json')) return fail(415, 'send application/json');
  }
  return null;
}

const view = (dir: string, t: Task) => {
  const { file, ...rest } = t;
  return { ...rest, file, attachments: attachmentsOf(dir, t.id) };
};

function decodePng(url: unknown): Uint8Array {
  const m = typeof url === 'string' ? /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(url) : null;
  if (!m) throw new TaskError('screenshot must be a PNG data URL', 'invalid');
  if (m[1].length > MAX_SCREENSHOT * 1.4) throw new TaskError('screenshot too large', 'invalid');
  const bytes = Uint8Array.from(Buffer.from(m[1], 'base64'));
  if (bytes.length > MAX_SCREENSHOT) throw new TaskError('screenshot too large', 'invalid');
  return bytes;
}

async function readJson(req: Request): Promise<Record<string, any>> {
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > MAX_BODY) throw new TaskError('request too large', 'invalid');
  const raw = await req.text();
  if (raw.length > MAX_BODY) throw new TaskError('request too large', 'invalid');
  let v: unknown;
  try { v = JSON.parse(raw); } catch { throw new TaskError('body is not JSON', 'invalid'); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new TaskError('body must be an object', 'invalid');
  return v as Record<string, any>;
}

const STATUS_OF: Record<TaskError['code'], number> = { 'not-found': 404, taken: 409, conflict: 409, invalid: 400, forbidden: 403 };

export async function handleTasks(req: Request, dir = defaultTasksDir()): Promise<Response> {
  const refused = originProblem(req);
  if (refused) return refused;
  const url = new URL(req.url);
  const rest = url.pathname.replace(/^\/api\/tasks\/?/, '');
  try {
    if (rest === 'marks' && req.method === 'GET') {
      return json(listTasks(dir).filter(t => (t.anchor || t.sketch) && (t.status === 'open' || t.status === 'taken') &&
        t.context?.house === url.searchParams.get('house')).map(t => ({
          id: t.id, title: t.title, anchor: t.anchor, sketch: taskSketch(dir,t),
        })));
    }
    if (rest.startsWith('files/')) {
      const name = rest.slice(6);
      if (req.method !== 'GET' || !/^\d+-\d+\.png$/.test(name)) return fail(404, 'not found');
      const f = Bun.file(join(dir, 'files', name));
      return (await f.exists()) ? new Response(f, { headers: { 'content-type': 'image/png', 'cache-control': 'no-store' } }) : fail(404, 'not found');
    }
    if (rest === '') {
      if (req.method === 'GET') {
        const status = url.searchParams.get('status') || undefined, label = url.searchParams.get('label') || undefined;
        return json(listTasks(dir, { status, label }).map((t) => view(dir, t)));
      }
      if (req.method === 'POST') {
        const b = await readJson(req);
        const png = b.screenshot === undefined || b.screenshot === null ? null : decodePng(b.screenshot);
        let t = await createTask(dir, { title: b.title, body: b.body, labels: b.labels, priority: b.priority, context: b.context, anchor: b.anchor, sketch: b.sketch, by: 'owner' });
        if (png) {
          const rel = saveAttachment(dir, t.id, png);
          t = await updateTask(dir, t.id, { by: 'owner', note: `screenshot: ${rel}` });
        }
        return json(view(dir, t), 201);
      }
      return fail(405, 'method not allowed');
    }
    if (!/^\d{1,9}$/.test(rest)) return fail(404, 'not found');
    const id = Number(rest);
    if (req.method === 'GET') return json(view(dir, getTask(dir, id)));
    if (req.method === 'PATCH') {
      const b = await readJson(req);
      for (const k of Object.keys(b)) if (!['status', 'labels', 'priority', 'note', 'by'].includes(k)) throw new TaskError(`unknown field: ${k}`, 'invalid');
      return json(view(dir, await updateTask(dir, id, { status: b.status, labels: b.labels, priority: b.priority, note: b.note, by: b.by ?? 'owner' })));
    }
    return fail(405, 'method not allowed');
  } catch (e) {
    if (e instanceof SketchError) return fail(400, e.message);
    if (e instanceof TaskError) return fail(STATUS_OF[e.code], e.message);
    throw e;
  }
}

// The editor's spatial instructions (P5, #314), development server only: /api/annotations?house=<name>.
//   GET              the house's annotations ({version, annotations})
//   POST             add one (the editor sends the shape, text, camera, revision, targets and pins); returns it with its id
//   PATCH  /<id>     {status: open|done} or {text}
//   DELETE /<id>     remove it
// Same-origin requests from localhost only (tasks-api's rules). Written to the house's sidecar, never the house file.
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { AnnotationError, MAX_ANNOTATIONS, MAX_TEXT, annotationsPath, annotationsText, cleanAnnotation, nextId, parseAnnotations, type AnnotationFile } from '../tasks/annotations.ts';
import { originProblem } from './tasks-api.ts';

const MAX_BODY = 256 * 1024;
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
const fail = (status: number, error: string) => json({ error }, status);

export function sidecarOf(houseDir: string): string {
  return annotationsPath(join(houseDir, 'house.yaml'), existsSync(join(houseDir, 'project.yaml')));
}

function read(file: string): AnnotationFile {
  return parseAnnotations(existsSync(file) ? readFileSync(file, 'utf8') : null);
}

function write(file: string, f: AnnotationFile): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, annotationsText(f));
  try { renameSync(tmp, file); } catch (e) { try { unlinkSync(tmp); } catch { /* gone */ } throw e; }
}

async function body(req: Request): Promise<Record<string, any>> {
  const raw = await req.text();
  if (raw.length > MAX_BODY) throw new AnnotationError('request too large');
  let v: unknown;
  try { v = JSON.parse(raw); } catch { throw new AnnotationError('body is not JSON'); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new AnnotationError('body must be an object');
  return v as Record<string, any>;
}

/** houseDir: the folder of the house named by ?house=, or undefined when there is no such house. */
export async function handleAnnotations(req: Request, houseDir: string | undefined): Promise<Response> {
  const refused = originProblem(req);
  if (refused) return refused;
  if (!houseDir) return fail(404, 'no such house');
  const file = sidecarOf(houseDir);
  const rest = new URL(req.url).pathname.replace(/^\/api\/annotations\/?/, '');
  try {
    if (rest === '') {
      if (req.method === 'GET') return json(read(file));
      if (req.method !== 'POST') return fail(405, 'method not allowed');
      const b = await body(req), f = read(file);
      if (f.annotations.length >= MAX_ANNOTATIONS) throw new AnnotationError(`at most ${MAX_ANNOTATIONS} annotations: remove some first`);
      const a = cleanAnnotation({ ...b, id: nextId(f), created: new Date().toISOString(), by: 'owner', status: 'open' });
      f.annotations.push(a);
      write(file, f);
      return json(a, 201);
    }
    if (!/^a\d{1,6}$/.test(rest)) return fail(404, 'not found');
    const f = read(file), i = f.annotations.findIndex((a) => a.id === rest);
    if (i < 0) return fail(404, `no annotation ${rest}`);
    if (req.method === 'DELETE') { f.annotations.splice(i, 1); write(file, f); return json({ removed: rest }); }
    if (req.method !== 'PATCH') return fail(405, 'method not allowed');
    const b = await body(req);
    for (const k of Object.keys(b)) if (k !== 'status' && k !== 'text') throw new AnnotationError(`unknown field: ${k}`);
    if (b.status !== undefined && b.status !== 'open' && b.status !== 'done') throw new AnnotationError('status must be open or done');
    if (b.text !== undefined && (typeof b.text !== 'string' || b.text.length > MAX_TEXT)) throw new AnnotationError(`text must be at most ${MAX_TEXT} characters`);
    f.annotations[i] = cleanAnnotation({ ...f.annotations[i], ...b });
    write(file, f);
    return json(f.annotations[i]);
  } catch (e) {
    if (e instanceof AnnotationError) return fail(400, e.message);
    throw e;
  }
}

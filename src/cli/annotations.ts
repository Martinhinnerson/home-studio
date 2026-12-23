// home-studio annotations <house.yaml> [list|show <id>] [--all] [--json]   (P5, #314, first slice)
// Read-only. The owner's circles, arrows and notes drawn in the editor (the house's annotations sidecar), each with
// its instruction, camera, coordinates, the revision it was drawn on and where its targets are now.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { parse } from 'yaml';
import { AnnotationError, annotationsPath, describeShape, describeTarget, parseAnnotations, resolveTargets, type Annotation } from '../tasks/annotations.ts';
import { firstTree } from '../app/house-track.ts';

const HELP = `usage: home-studio annotations <house.yaml> [list] [--all] [--json]
       home-studio annotations <house.yaml> show <id> [--json]
The owner's spatial instructions (circles, arrows and notes drawn in the editor), from <house>.annotations.json
(private/annotations.json in a project folder). Open ones only unless --all.
Each gives its text, shape and coordinates (metres), camera, the revision it was drawn on (stale: the house has
changed since) and its targets: ok, changed (the same object, edited since), or missing / ambiguous. A missing
target is gone: ask the owner, never act on another object in its place. "now" is the target's current ref.
JSON v1: {version, revision, file, annotations: [...]} or {version, error: {code, message}}. Exit 2 bad input.`;

export function annotationsFile(house: string): string {
  return annotationsPath(house, existsSync(join(dirname(house), 'project.yaml')));
}

export async function runAnnotations(args: string[]): Promise<number> {
  let json = false;
  try {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { json: { type: 'boolean' }, all: { type: 'boolean' }, help: { type: 'boolean' } } });
    json = !!values.json;
    if (values.help || !positionals.length) { console.log(HELP); return values.help ? 0 : 2; }
    const [file, sub = 'list', id] = positionals;
    if (sub !== 'list' && sub !== 'show') throw new AnnotationError(`unknown subcommand ${sub}: use list or show <id>`);
    if (sub === 'show' && !id) throw new AnnotationError('show needs an annotation id (a1, a2, …)');
    const house = resolve(file);
    const text = readFileSync(house, 'utf8');
    const revision = createHash('sha256').update(text).digest('base64url');
    const side = annotationsFile(house);
    const all = parseAnnotations(existsSync(side) ? readFileSync(side, 'utf8') : null).annotations;
    let chosen: Annotation[];
    if (sub === 'show') {
      const a = all.find((x) => x.id === id);
      if (!a) throw new AnnotationError(`no annotation ${id}${all.length ? ` (there are ${all.map((x) => x.id).join(', ')})` : ''}`);
      chosen = [a];
    } else chosen = all.filter((a) => values.all || a.status === 'open');
    const tree = firstTree(parse(text));
    const out = chosen.map((a) => ({
      id: a.id, kind: a.kind, status: a.status, text: a.text, floor: a.floor, points: a.points, ...(a.kind === 'circle' ? { normal: a.normal } : {}),
      camera: a.camera, view: a.view, revision: a.revision, stale: a.revision !== revision, created: a.created, by: a.by,
      targets: resolveTargets(null, a, tree),
    }));
    if (json) { console.log(JSON.stringify({ version: 1, revision, file: side, annotations: out })); return 0; }
    if (!out.length) { console.log(all.length ? `no open annotations (${all.length} done; --all lists them)` : 'no annotations'); return 0; }
    for (const a of out) {
      const targets = a.targets.length ? a.targets.map(describeTarget).join('; ') : 'no target';
      console.log(`${a.id} [${a.status}] ${describeShape(a)} -> ${targets}${a.stale ? ' · drawn on an older revision' : ''}`);
      if (a.text) console.log(`   "${a.text}"`);
      if (sub === 'show') console.log(`   camera ${JSON.stringify(a.camera)} (${a.view}) · revision ${a.revision} · ${a.created} by ${a.by}`);
    }
    return 0;
  } catch (e) {
    const known = e instanceof AnnotationError;
    const message = String((e as Error).message).slice(0, 320);
    if (json) console.log(JSON.stringify({ version: 1, error: { code: known ? 'invalid' : 'io_failed', message } }));
    else console.error(message);
    return known ? 2 : 1;
  }
}

if (import.meta.main) process.exitCode = await runAnnotations(process.argv.slice(2));

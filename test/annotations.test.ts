// Spatial instructions for agents (#314): pinning targets, finding them again without retargeting, the dev
// server's /api/annotations and `home-studio annotations`.
import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { handleAnnotations } from '../src/app/annotations-api.ts';
import { AnnotationError, annotationsPath, cleanAnnotation, describeShape, nextId, parseAnnotations, pinTargets, resolveTargets } from '../src/tasks/annotations.ts';

const cli = join(import.meta.dir, '../src/cli/main.ts');
const sha = (s: string) => createHash('sha256').update(s).digest('base64url');
const HOUSE = `house: Notes
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0]}
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 6, 4]]}
    furniture:
      - {id: washer, type: dishwasher, name: Dishwasher, at: [1, 1]}
      - {id: fridge, type: fridge, name: Fridge, at: [3, 1]}
`;
const CAMERA = { position: [3, -6, 5], target: [3, 2, 0] };
const base = (refs: string[], raw = parse(HOUSE)) => ({
  id: 'a1', kind: 'circle', text: 'Move this 30 cm left', floor: 'main', points: [[1, 1, 0], [1.4, 1, 0]], camera: CAMERA,
  revision: sha(HOUSE), ...pinTargets(raw, refs),
});

test('targets are found again by id, key or unchanged content; a gone one is reported, never replaced', () => {
  const a = cleanAnnotation(base(['washer', 'main.walls[1]', 'main.rooms[0]']));
  expect(a.targets.map((t) => t.label)).toEqual(['washer', 'main.walls[1]', 'kitchen']);
  expect(resolveTargets(parse(HOUSE), a).map((t) => t.status)).toEqual(['ok', 'ok', 'ok']);

  // the first wall removed: the pinned wall is now walls[0], the same entry by content
  const fewer = parse(HOUSE); fewer.floors[0].walls.shift();
  const r = resolveTargets(fewer, a);
  expect(r[1]).toMatchObject({ status: 'ok', ref: 'main.walls[1]', now: 'main.walls[0]' });

  // the washer deleted: missing, even though the fridge now sits at its index
  const gone = parse(HOUSE); gone.floors[0].furniture.shift();
  const g = resolveTargets(gone, a);
  expect(g[0].status).toBe('missing');
  expect('now' in g[0]).toBe(false);
  expect(g[2].status).toBe('ok');

  // the washer moved: the same object, changed
  const moved = parse(HOUSE); moved.floors[0].furniture[0].at = [2, 2];
  expect(resolveTargets(moved, a)[0]).toMatchObject({ status: 'changed', now: 'washer' });

  // an id-less wall edited is reported rather than guessed
  const edited = parse(HOUSE); edited.floors[0].walls[1].to = [6, 5];
  expect(resolveTargets(edited, a)[1].status).toBe('missing');
});

test('annotations are validated and described', () => {
  expect(() => pinTargets(parse(HOUSE), ['nothing'])).toThrow(AnnotationError);
  expect(() => cleanAnnotation({ ...base([]), kind: 'square' })).toThrow('kind');
  expect(() => cleanAnnotation({ ...base([]), kind: 'note', text: '', points: [[0, 0, 0]] })).toThrow('note needs');
  expect(() => cleanAnnotation({ ...base([]), points: [[0, 0, 0], [0, 0, 0]] })).toThrow('larger');
  expect(() => cleanAnnotation({ ...base([]), camera: { position: [0, 0, 0], target: [0, 0, 0] } })).toThrow('differ');
  expect(() => cleanAnnotation({ ...base(['washer']), pins: {} })).toThrow('no pin');
  const a = cleanAnnotation({ ...base([]), camera: { ...CAMERA, ortho: 8 } });
  expect(a.view).toBe('plan');
  expect(describeShape(a)).toBe('circle r 0.4 m at x 1, y 1, z 0 [main]');
  expect(nextId({ version: 1, annotations: [a, { ...a, id: 'a7' }] })).toBe('a8');
  expect(() => parseAnnotations('{"version":2,"annotations":[]}')).toThrow('version 1');
  expect(annotationsPath('/p/house.yaml')).toBe('/p/house.annotations.json');
  expect(annotationsPath('/p/house.yaml', true)).toBe('/p/private/annotations.json');
});

function project(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hs-annot-'));
  writeFileSync(join(dir, 'house.yaml'), HOUSE);
  return dir;
}
const req = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) => new Request('http://localhost:5173/api/annotations' + path, {
  method, body: body === undefined ? undefined : JSON.stringify(body),
  headers: { host: 'localhost:5173', ...(method !== 'GET' ? { origin: 'http://localhost:5173', 'content-type': 'application/json' } : {}), ...headers },
});

test('the dev server adds, lists, closes and removes annotations in the sidecar only', async () => {
  const dir = project();
  const { id: _id, ...body } = base(['washer']);
  const made = await handleAnnotations(req('?house=x', 'POST', { ...body, by: 'mallory', status: 'done' }), dir);
  expect(made.status).toBe(201);
  const a = await made.json();
  expect(a).toMatchObject({ id: 'a1', by: 'owner', status: 'open', targets: [{ ref: 'washer' }] });
  expect((await handleAnnotations(req('?house=x', 'POST', { ...body, kind: 'arrow' }), dir).then((r) => r.json())).id).toBe('a2');
  expect(readFileSync(join(dir, 'house.yaml'), 'utf8')).toBe(HOUSE);
  const list = await (await handleAnnotations(req('?house=x'), dir)).json();
  expect(list.annotations.map((x: any) => x.id)).toEqual(['a1', 'a2']);
  expect((await handleAnnotations(req('/a1?house=x', 'PATCH', { status: 'done' }), dir)).status).toBe(200);
  expect((await handleAnnotations(req('/a1?house=x', 'PATCH', { floor: 'x' }), dir)).status).toBe(400);
  expect((await handleAnnotations(req('/a2?house=x', 'DELETE'), dir)).status).toBe(200);
  expect(parseAnnotations(readFileSync(join(dir, 'house.annotations.json'), 'utf8')).annotations.map((x) => [x.id, x.status])).toEqual([['a1', 'done']]);
  expect((await handleAnnotations(req('?house=x', 'POST', { ...body, kind: 'circle', points: [[0, 0, 0]] }), dir)).status).toBe(400);
  expect((await handleAnnotations(req('?house=x', 'POST', body, { origin: 'http://evil.example' }), dir)).status).toBe(403);
  expect((await handleAnnotations(req('?house=x'), undefined)).status).toBe(404);

  // a damaged sidecar is refused, never overwritten
  writeFileSync(join(dir, 'house.annotations.json'), '{broken');
  expect((await handleAnnotations(req('?house=x', 'POST', body), dir)).status).toBe(400);
  expect(readFileSync(join(dir, 'house.annotations.json'), 'utf8')).toBe('{broken');

  // a project folder keeps them private
  const folder = project();
  writeFileSync(join(folder, 'project.yaml'), 'format: home-studio-project\nversion: 1\n');
  expect((await handleAnnotations(req('?house=x', 'POST', body), folder)).status).toBe(201);
  expect(existsSync(join(folder, 'private', 'annotations.json'))).toBe(true);
});

const run = (...args: string[]) => {
  const p = Bun.spawnSync(['bun', cli, 'annotations', ...args], { stdout: 'pipe', stderr: 'pipe' });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};

test('an agent reads them with home-studio annotations: stale revisions and gone targets are reported', () => {
  const dir = project(), house = join(dir, 'house.yaml');
  const note = cleanAnnotation({ ...base(['washer']), kind: 'note', points: [[1, 1, 0]], text: 'Plumbing for the washer here' });
  const ring = cleanAnnotation({ ...base(['main.walls[2]']), id: 'a2' });
  const done = { ...ring, id: 'a3', status: 'done' };
  writeFileSync(join(dir, 'house.annotations.json'), JSON.stringify({ version: 1, annotations: [note, ring, done] }));

  let r = run(house, '--json');
  expect(r.code).toBe(0);
  let j = JSON.parse(r.out);
  expect(j.revision).toBe(sha(HOUSE));
  expect(j.annotations.map((a: any) => [a.id, a.stale, a.targets[0].status, a.targets[0].now])).toEqual([['a1', false, 'ok', 'washer'], ['a2', false, 'ok', 'main.walls[2]']]);
  expect(j.annotations[0]).toMatchObject({ text: 'Plumbing for the washer here', camera: CAMERA, points: [[1, 1, 0]] });

  const changed = parse(HOUSE); changed.floors[0].furniture.shift(); changed.floors[0].walls.shift();
  writeFileSync(house, JSON.stringify(changed));
  j = JSON.parse(run(house, '--json', '--all').out);
  expect(j.annotations.map((a: any) => [a.id, a.stale, a.targets[0].status, a.targets[0].now])).toEqual([
    ['a1', true, 'missing', undefined], ['a2', true, 'ok', 'main.walls[1]'], ['a3', true, 'ok', 'main.walls[1]']]);

  r = run(house, 'show', 'a1');
  expect(r.out).toContain('a1 [open] note at x 1, y 1, z 0 [main] -> washer: missing');
  expect(r.out).toContain('"Plumbing for the washer here"');
  expect(r.out).toContain('camera {"position":[3,-6,5]');
  expect(run(house, 'show', 'a9', '--json')).toMatchObject({ code: 2 });
  expect(run(join(mkdtempSync(join(tmpdir(), 'hs-annot-')), 'none.yaml')).code).toBe(1);
});

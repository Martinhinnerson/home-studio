// The dev server's design alternatives (#388): made, taken onto the open house and deleted beside the house, with the
// command line's checks; the house file itself is never written, and nobody else may ask.
import { afterAll, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { serveEditor } from '../src/app/server.ts';
import { createAlt, listAlts, loadAlt } from '../src/cli/alt.ts';
import { stringifyAlt } from '../src/core/alternatives.ts';
import { revisionOf } from '../src/core/sha256.ts';

const HOUSE = `# mine
house: T
floors:
  - id: main
    z: 0
    walls:
      - {id: w-s, from: [0, 0], to: [6, 0], confirmed: [length]}
      - {id: w-e, from: [6, 0], to: [6, 4]}
      - {id: w-n, from: [6, 4], to: [0, 4]}
      - {id: w-w, from: [0, 4], to: [0, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]]}
    furniture:
      - {id: table, type: box, name: Table, at: [3, 2], size: [1, 0.6, 0.8]}
`;
const root = mkdtempSync(join(tmpdir(), 'alts-api-')), dir = join(root, 'shed'), linked = join(root, 'linked'), house = join(dir, 'house.yaml');
for (const d of [dir, linked, join(root, 'away')]) mkdirSync(d);
writeFileSync(house, HOUSE);
writeFileSync(join(linked, 'house.yaml'), HOUSE);
symlinkSync(join(root, 'away'), join(linked, 'house.alts'));
const houses = () => new Map([['shed', dir], ['linked', linked]]);
const server = serveEditor(houses, 0, true, undefined, false), production = serveEditor(houses, 0, false);
afterAll(() => { server.stop(true); production.stop(true); rmSync(root, { recursive: true, force: true }); });

const call = async (method: string, path: string, body?: unknown, o: { house?: string; headers?: Record<string, string>; server?: typeof server } = {}) => {
  const url = (o.server ?? server).url, r = await fetch(new URL(`api/alternatives${path}?house=${o.house ?? 'shed'}`, url), {
    method, headers: { origin: url.origin, 'content-type': 'application/json', ...o.headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};
const alts = join(dir, 'house.alts'), seen = (name: string) => revisionOf(readFileSync(join(alts, `${name}.yaml`), 'utf8'));

test('make one of the open house, take it onto a draft, delete it: the house file stays', async () => {
  const draft = HOUSE.replace('at: [3, 2]', 'at: [1, 1]');
  expect(await call('POST', '', { title: 'Större kök', text: draft })).toEqual({ status: 200, body: { name: 'storre-kok' } });
  expect((await call('POST', '', { title: 'Större kök', text: HOUSE })).body.name).toBe('storre-kok-2');
  expect(await loadAlt(house, 'storre-kok')).toMatchObject({ title: 'Större kök', copy: true, base: { text: draft } });
  expect((await listAlts(house)).alternatives.map((a) => a.name)).toEqual(['storre-kok', 'storre-kok-2']);

  const r = await call('POST', '/storre-kok/adopt', { seen: seen('storre-kok'), text: HOUSE });
  expect(r.body.text).toBe(draft);
  expect((await loadAlt(house, r.body.original)).text).toBe(HOUSE);
  expect((await loadAlt(house, 'storre-kok')).adopted).toBeUndefined();      // no saved house holds it
  expect((await call('DELETE', '/storre-kok-2', { seen: seen('storre-kok-2') })).status).toBe(200);
  expect(existsSync(join(alts, 'storre-kok-2.yaml'))).toBe(false);
  expect(readFileSync(house, 'utf8')).toBe(HOUSE);
});

test('the command line’s checks: conflicts, confirmed measurements, a file that changed since', async () => {
  await createAlt(house, 'ops', { ops: [{ op: 'move', id: 'table', at: [4, 3] }] });
  const before = readdirSync(alts).length;
  const conflict = await call('POST', '/ops/adopt', { seen: seen('ops'), text: HOUSE.replace('at: [3, 2]', 'at: [1, 1]') });
  expect([conflict.status, conflict.body.code]).toEqual([409, 'conflict']);
  const other = await call('POST', '/ops/adopt', { seen: seen('ops'), text: HOUSE.replace('name: Studio', 'name: Shop') });
  expect(parse(other.body.text).floors[0]).toMatchObject({ rooms: [{ name: 'Shop' }], furniture: [{ at: [4, 3] }] });

  await call('POST', '', { title: 'longer', text: HOUSE.replace('to: [6, 0]', 'to: [7, 0]') });
  const body = { seen: seen('longer'), text: HOUSE };
  expect((await call('POST', '/longer/adopt', body)).body.code).toBe('refused');
  expect((await call('POST', '/longer/adopt', { ...body, unlock: ['w-s:length'] })).status).toBe(200);
  const stale = await call('POST', '/longer/adopt', { ...body, seen: 'other' });
  expect([stale.status, stale.body.code]).toEqual([409, 'changed']);
  expect((await call('DELETE', '/longer', { seen: 'other' })).status).toBe(409);
  expect(readdirSync(alts).length).toBe(before + 3);       // the two kept originals and "longer"
  expect(readFileSync(house, 'utf8')).toBe(HOUSE);
});

test('what is not an alternative of a served house is refused', async () => {
  expect((await call('POST', '', { title: 'x', text: 'floors: {' })).status).toBe(400);
  for (const body of [{}, { title: ' ', text: HOUSE }, { title: 'x'.repeat(81), text: HOUSE }, [1]]) expect((await call('POST', '', body)).status).toBe(400);
  for (const path of ['/nope', '/..%2F..%2Fhouse', '/%2e%2e']) expect([404, 405]).toContain((await call('DELETE', path, { seen: '' })).status);
  expect((await call('POST', '', { title: 'x', text: HOUSE }, { house: 'other' })).status).toBe(404);
  expect((await call('POST', '', { title: 'x', text: HOUSE }, { house: 'linked' })).status).toBe(403);
  expect(readdirSync(join(root, 'away'))).toEqual([]);
  expect((await call('POST', '', { title: 'x', text: HOUSE }, { headers: { origin: 'http://evil.example' } })).status).toBe(403);
  expect((await call('POST', '', { title: 'x', text: HOUSE }, { headers: { 'content-type': 'text/plain' } })).status).toBe(415);
  expect((await call('GET', '')).status).toBe(405);
  expect((await call('POST', '', { title: 'x', text: HOUSE }, { server: production })).status).toBe(404);
});

test('a building design is written and replaced whole (#688), only when it is one and only over what was read', async () => {
  const yard = `${HOUSE}  - {id: shed, building: Shed, z: 0, height: 2.4, walls: [{id: s1, from: [10, 0], to: [13, 0], outer: true}, {id: s2, from: [13, 0], to: [13, 3], outer: true}, {id: s3, from: [13, 3], to: [10, 3], outer: true}, {id: s4, from: [10, 3], to: [10, 0], outer: true}]}\n`;
  const design = { name: 'shed-red', building: 'Shed', created: '2026-01-01T10:00:00Z', base: { revision: revisionOf(yard), text: yard }, text: yard };
  expect((await call('POST', '', { yaml: 'name: x' })).status).toBe(400);
  expect((await call('POST', '', { yaml: stringifyAlt(design) })).body).toEqual({ name: 'shed-red' });
  expect((await call('POST', '', { yaml: stringifyAlt(design) })).body).toEqual({ name: 'shed-red-2' });
  const next = stringifyAlt({ ...design, title: 'Red' });
  expect((await call('PUT', '/shed-red', { seen: 'other', yaml: next })).status).toBe(409);
  expect((await call('PUT', '/shed-red', { seen: seen('shed-red'), yaml: next })).status).toBe(200);
  expect((await loadAlt(house, 'shed-red')).title).toBe('Red');
  expect((await call('PUT', '/shed-red', { seen: seen('shed-red'), yaml: next }, { headers: { origin: 'http://elsewhere.test' } })).status).toBe(403);
  expect(readFileSync(house, 'utf8')).toBe(HOUSE);
});

test('an alternative of the whole house is made, edited and renamed whole (#842); it stays one of the whole house', async () => {
  const style = { name: 'dark-kitchen', title: 'Dark kitchen', created: '2026-01-01T10:00:00Z', base: { revision: revisionOf(HOUSE), text: HOUSE } };
  expect((await call('POST', '', { yaml: stringifyAlt(style) })).body).toEqual({ name: 'dark-kitchen' });
  const edited = stringifyAlt({ ...style, text: HOUSE.replace('at: [3, 2]', 'at: [2, 2]') });
  expect((await call('PUT', '/dark-kitchen', { seen: seen('dark-kitchen'), yaml: edited })).status).toBe(200);
  expect((await loadAlt(house, 'dark-kitchen')).text).toContain('at: [2, 2]');
  expect((await call('PUT', '/dark-kitchen', { seen: seen('dark-kitchen'), yaml: stringifyAlt({ ...style, building: 'Shed' }) })).status).toBe(400);
  expect(readFileSync(house, 'utf8')).toBe(HOUSE);
});

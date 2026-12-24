// #461: the editor's inventory: the local route (access checks, conflicts, links, nothing else changed) and the form's
// reading of typed text. Made-up data in temporary folders.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fromFields, isEmpty, shared, today, toFields, webLink } from '../src/app/records-form.ts';
import { serveEditor } from '../src/app/server.ts';
import { parseRecords, putRecord, recordProblem, RecordsConflict, type ObjectRecord } from '../src/core/records.ts';

const HOUSE = `house: Test
floors:
  - id: main
    z: 0
    walls: []
    furniture:
      - {id: fridge, type: box, name: Fridge, at: [1, 1], size: [1, 1, 1]}
`;
const dir = mkdtempSync(join(tmpdir(), 'hs-records-')), villa = join(dir, 'villa'), linked = join(dir, 'linked'), broken = join(dir, 'broken');
const side = join(villa, 'house.records.yaml');
let server: ReturnType<typeof serveEditor>, plain: ReturnType<typeof serveEditor>, url: string;
beforeAll(() => {
  for (const d of [villa, linked, broken]) { mkdirSync(d); writeFileSync(join(d, 'house.yaml'), HOUSE); }
  writeFileSync(join(dir, 'elsewhere.yaml'), 'records: {}\n');
  symlinkSync(join(dir, 'elsewhere.yaml'), join(linked, 'house.records.yaml'));
  writeFileSync(join(broken, 'house.records.yaml'), 'records: {fridge: {nonsense: SECRET-X}}\n');
  const houses = () => new Map([['villa', villa], ['linked', linked], ['broken', broken]]);
  server = serveEditor(houses, 0, true, undefined, false);
  plain = serveEditor(houses, 0, false, undefined, false);
  url = server.url.origin;
});
afterAll(async () => { await server.stop(true); await plain.stop(true); rmSync(dir, { recursive: true, force: true }); });

const put = (body: unknown, headers: Record<string, string> = {}, house = 'villa') =>
  fetch(`${url}/api/records?house=${house}`, { method: 'PUT', headers: { origin: url, 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const get = (house = 'villa', headers: Record<string, string> = {}) => fetch(`${url}/api/records?house=${house}`, { headers });

describe('the records route', () => {
  test('writes the CLI’s file for this account only, keeps comments, never touches the house', async () => {
    expect((await (await get()).json()).records).toEqual({});
    expect(existsSync(side)).toBe(false);
    writeFileSync(side, '# mine\nrecords:\n  other: {model: Z}   # kept\n');
    const r = await put({ id: 'fridge', base: null, record: { maker: 'Acme', serial: 'SN-1' } });
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect((await r.json()).records.fridge).toEqual({ maker: 'Acme', serial: 'SN-1' });
    const text = readFileSync(side, 'utf8');
    expect(text).toContain('# mine'); expect(text).toContain('# kept');
    expect(parseRecords(text).records.other).toEqual({ model: 'Z' });
    expect(statSync(side).mode & 0o077).toBe(0);
    expect(readFileSync(join(villa, 'house.yaml'), 'utf8')).toBe(HOUSE);
    expect(readdirSync(villa).sort()).toEqual(['house.records.yaml', 'house.yaml']);      // no temporary file left
    expect((await fetch(`${url}/examples/villa/house.records.yaml`)).status).toBe(404);   // not served as a file
  });

  test('a change made elsewhere is not overwritten', async () => {
    const before = readFileSync(side, 'utf8');
    expect((await put({ id: 'fridge', base: { maker: 'Old' }, record: { maker: 'New' } })).status).toBe(409);
    expect((await put({ id: 'fridge', base: null, record: null })).status).toBe(409);
    expect(readFileSync(side, 'utf8')).toBe(before);
  });

  test('only this page, on this computer, served houses, JSON, a record, a sane size', async () => {
    const good = { id: 'x', base: null, record: { model: 'M' } }, before = readFileSync(side, 'utf8');
    expect((await get('villa', { origin: 'https://elsewhere.example' })).status).toBe(403);
    expect((await get('villa', { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await get('villa', { host: 'elsewhere.example' })).status).toBe(403);
    expect((await put(good, { origin: 'https://elsewhere.example' })).status).toBe(403);
    expect((await get('nothing')).status).toBe(404);
    expect((await get('..%2Fvilla')).status).toBe(404);
    expect((await put(good, { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await put('{')).status).toBe(400);
    expect((await put({ id: 'x', record: {} })).status).toBe(400);
    expect((await put({ ...good, record: { evil: 1 } })).status).toBe(422);
    expect((await put({ ...good, record: { notes: 'x'.repeat(300 * 1024) } })).status).toBe(413);
    expect((await fetch(`${url}/api/records?house=villa`, { method: 'DELETE', headers: { origin: url } })).status).toBe(405);
    expect(readFileSync(side, 'utf8')).toBe(before);
  });

  test('a link is refused, a damaged file is neither shown nor overwritten, and there is no route outside development', async () => {
    expect((await get('linked')).status).toBe(403);
    expect((await put({ id: 'fridge', base: null, record: { model: 'M' } }, {}, 'linked')).status).toBe(403);
    expect(readFileSync(join(dir, 'elsewhere.yaml'), 'utf8')).toBe('records: {}\n');
    const r = await get('broken');
    expect(r.status).toBe(422);
    expect(await r.text()).not.toMatch(/SECRET-X|hs-records/);
    expect((await put({ id: 'fridge', base: null, record: { model: 'M' } }, {}, 'broken')).status).toBe(422);
    expect(readFileSync(join(broken, 'house.records.yaml'), 'utf8')).toContain('SECRET-X');
    expect((await fetch(`${plain.url.origin}/api/records?house=villa`)).status).toBe(404);
    expect((await (await fetch(`${plain.url.origin}/api/features`)).json()).records).toBe(false);
  });
});

describe('one record', () => {
  test('put, remove, conflict', () => {
    const a = putRecord('', 'x', { model: 'A' }, null);
    expect(parseRecords(a).records).toEqual({ x: { model: 'A' } });
    expect(parseRecords(putRecord(a, 'x', null, { model: 'A' })).records).toEqual({});
    expect(() => putRecord(a, 'x', { model: 'B' }, null)).toThrow(RecordsConflict);
    expect(parseRecords(putRecord('', 'constructor', { model: 'A' }, null)).records.constructor as unknown).toEqual({ model: 'A' });
  });
  test('kinds of values', () => {
    expect(recordProblem({ warranty_until: '2026-02-30' })).toBe('warranty_until');
    expect(recordProblem({ purchase: { price: -1 } })).toBe('purchase');
    expect(recordProblem({ field_private: { nope: true } })).toBe('field_private');
    expect(recordProblem({ service: [{ date: '2026-01-02', note: 'ok' }], ha: { entity_id: 'switch.demo' }, service_every: '12m' })).toBeNull();
  });
});

describe('the form', () => {
  const full: ObjectRecord = { maker: 'Acme', size: { w: 0.6, d: 0.6, h: 0.85 }, purchase: { price: 1299.5, currency: 'SEK' }, service_every: '1y', manuals: ['a.pdf'], ha: { entity_id: 'switch.demo' }, photos: ['p.jpg'] };
  const read = (over: object, base = full) => fromFields(base, { ...toFields(base), ...over });
  test('unchanged is unchanged, and what the form does not show is kept', () => {
    expect(read({})).toEqual({ ok: true, record: full });
    expect(read({ maker: 'Bolt' })).toEqual({ ok: true, record: { ...full, maker: 'Bolt' } });
  });
  test('emptied fields go', () => {
    const r = read({ size: '', price: '', currency: '', every: '', manuals: ' ' });
    expect(r).toEqual({ ok: true, record: { maker: 'Acme', ha: full.ha, photos: ['p.jpg'] } });
  });
  test('sizes, prices and spans as people write them', () => {
    expect(read({ size: '0,6x0.55 x 1,8' })).toMatchObject({ record: { size: { w: 0.6, d: 0.55, h: 1.8 } } });
    expect(read({ size: '60 x 60' })).toMatchObject({ ok: false, key: 'size' });
    expect(read({ price: '12 999,50' })).toMatchObject({ record: { purchase: { price: 12999.5, currency: 'SEK' } } });
    for (const price of ['1,299', '1.299', 'free', '-3']) expect(read({ price })).toMatchObject({ ok: false, key: 'price' });
    expect(read({ every: '6', unit: 'm' })).toMatchObject({ record: { service_every: '6m' } });
    expect(read({ every: '0' })).toMatchObject({ ok: false, key: 'every' });
    expect(read({ warranty_until: 'soon' })).toMatchObject({ ok: false, key: 'warranty_until' });
  });
  test('which fields exports may carry follows the record’s own flags', () => {
    expect(shared({}, 'maker')).toBe(true); expect(shared({}, 'price')).toBe(false);
    expect(shared({ field_private: { serial: false, maker: true } }, 'serial')).toBe(true);
    expect(shared({ field_private: { maker: true } }, 'maker')).toBe(false);
    expect(shared({ private: true }, 'maker')).toBe(false);
    expect(isEmpty({ private: true })).toBe(true); expect(isEmpty({ notes: 'x' })).toBe(false);
  });
  test('only web addresses become links; today is the local day', () => {
    expect(webLink('https://example.com/m.pdf')).toBe('https://example.com/m.pdf');
    for (const x of ['javascript:alert(1)', 'file:///etc/passwd', 'manuals/a.pdf']) expect(webLink(x)).toBeNull();
    expect(today(new Date(2026, 0, 5, 0, 5))).toBe('2026-01-05');
  });
});

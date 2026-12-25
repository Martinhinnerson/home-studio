// Filling a measuring session with several readings (#588): order, names, blocked lines, the log and the apply step,
// through the CLI's `measure fill` and through the server route the editor uses.
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HouseDocument } from '../src/core/document.ts';
import { fillEntries, fillRows } from '../src/core/measure-fill.ts';
import { appendEntries, applyOps, checks, loadSession, parseLog, plan, rankTargets, sidecarPath, targetKey, type Entry } from '../src/core/measure.ts';
import { parseReadings } from '../src/core/readings.ts';
import { runMeasure } from '../src/cli/measure.ts';
import { handleMeasure } from '../src/app/measure-api.ts';

const HOUSE = `house: Fill
floors:
  - id: g
    name: Ground
    z: 0
    walls:
      - {id: south, from: [0, 0], to: [8, 0], outer: true, openings: [{id: win1, type: window, offset: 2, width: 1.2}]}   # kept
      - {id: east, from: [8, 0], to: [8, 6], outer: true}
      - {id: north, from: [8, 6], to: [0, 6], outer: true, confirmed: [length]}
      - {id: west, from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 8, 6]]}
`;
const dirs: string[] = [];
const house = () => { const d = mkdtempSync(join(tmpdir(), 'fill-')); dirs.push(d); const p = join(d, 'house.yaml'); writeFileSync(p, HOUSE); return p; };
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const raw = () => HouseDocument.parse(HOUSE).raw();
const open = () => rankTargets(raw(), parseLog('')).filter((t) => t.status === 'open');
const keys = (text: string, o: Parameters<typeof fillRows>[3] = {}) =>
  fillRows(raw(), parseReadings(text).readings, open(), o).map((r) => (r.blocked ? `!${r.blocked}` : `${targetKey(r.target!)}=${r.reading.value}:${r.verdict}`));

async function quiet(args: string[]): Promise<{ code: number; out: string }> {
  const out: string[] = [], log = console.log, err = console.error;
  console.log = console.error = (...a: unknown[]) => { out.push(a.join(' ')); };
  try { return { code: await runMeasure(args), out: out.join('\n') }; } finally { console.log = log; console.error = err; }
}

describe('filling targets', () => {
  const [first, second, third] = open().map(targetKey);
  test('values go into the open targets in order; a bad line keeps its place; far values are marked', () => {
    expect(keys('3\nErr\n3').map((k) => k.split('=')[0])).toEqual([first!, '!error-code', third!]);
    expect(keys('99')[0]).toBe('!ambiguous');
    expect(keys('40')[0]).toBe(`${first}=40:conflict`);
  });
  test('start, skip and names', () => {
    expect(keys('3', { from: second })[0]).toStartWith(second!);
    expect(keys('3', { skip: new Set([first!]) })[0]).toStartWith(second!);
    expect(keys('east\t5.6\n3')).toEqual(['east|wall.length=5.6:update', `${first}=3:${fillRows(raw(), parseReadings('3').readings, open())[0]!.verdict}`]);
    expect(keys('north\t5.9')).toEqual(['!confirmed']);           // never slides onto another target
    expect(keys('win1\t1.3')).toEqual(['!several-quantities']);
    expect(keys('east\t5.9\neast\t5.8')[1]).toBe('!taken');
    expect(keys(Array(open().length + 1).fill('1.0').join('\n')).at(-1)).toBe('!no-target');
  });
  test('the entries are laser readings; apply confirms them and leaves the confirmed wall alone', () => {
    const p = house(), doc = HouseDocument.parse(HOUSE);
    const rows = fillRows(doc.raw(), parseReadings('east\t5.6\nwin1:opening.width\t130 cm').readings, open());
    const add = fillEntries(parseLog(''), rows);
    expect(add.filter((e) => e.k === 'measure').map((e: any) => [e.target, e.value, e.unit, e.span, e.source])).toEqual([['east', 5.6, 'm', 'left', 'laser'], ['win1', 1.3, 'cm', 'hole', 'laser']]);
    const s = appendEntries(p, add);
    expect(readFileSync(p, 'utf8')).toBe(HOUSE);                  // nothing changes the house until apply
    const pl = plan(doc.raw(), s);
    applyOps(doc, pl.ops.map((x) => x.op), pl.confirm);
    expect(doc.toString()).toContain('# kept');
    // the wall across its end moves whole; its confirmed length stays (#613)
    expect(doc.toString()).toMatch(/id: east, from: \[8, 0\], to: \[8, 5\.9\]/);
    expect(doc.toString()).toMatch(/id: north, from: \[8, 5\.9\], to: \[0, 5\.9\].*confirmed: \[length\]/);
    expect(doc.toString()).toMatch(/id: win1.*confirmed: \[width\]/);
    expect(pl.unmarked.map((x) => x.check.target.id)).toEqual(['east']);   // between faces of walls of no confirmed thickness (#614)
  });
  test('a reading taken back is gone; the target is open again', () => {
    const p = house();
    let s = appendEntries(p, fillEntries(parseLog(''), fillRows(raw(), parseReadings('east\t5.9').readings, open())));
    expect(checks(raw(), s)).toHaveLength(1);
    s = appendEntries(p, [{ k: 'drop', target: 'east', what: 'wall.length', at: new Date().toISOString() }]);
    expect(checks(raw(), loadSession(p))).toHaveLength(0);
    expect(rankTargets(raw(), s).find((t) => t.id === 'east')!.status).toBe('open');
  });
});

describe('measure fill', () => {
  test('dry run writes nothing; a bad line stops it unless skipped; the house is untouched', async () => {
    const p = house(), file = join(p, '..', 'readings.csv');
    writeFileSync(file, 'No\tDistance\n1\t7,9 m\n2\tErr\n3\t5.9 m\n');
    let r = await quiet([p, 'fill', file, '--dry-run', '--skip-unread']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('dry run: 2 reading(s)');
    expect(r.out).toContain('line 1: no reading in');
    expect(existsSync(sidecarPath(p))).toBe(false);
    r = await quiet([p, 'fill', file]);
    expect(r.code).toBe(1);
    expect(r.out).toContain('NOT STORED');
    expect(existsSync(sidecarPath(p))).toBe(false);
    r = await quiet([p, 'fill', file, '--skip-unread', '--from', 'east']);
    expect(r.code).toBe(0);
    const s = loadSession(p);
    expect(s.measurements.map((m) => [m.source, m.value])).toEqual([['laser', 7.9], ['laser', 5.9]]);
    expect(s.measurements[0]!.target).toBe('east');
    expect(readFileSync(p, 'utf8')).toBe(HOUSE);
  });
  test('standard input, and --source manual', async () => {
    const p = house();
    const run = Bun.spawnSync(['bun', join(import.meta.dir, '../src/cli/main.ts'), 'measure', p, 'fill', '-', '--source', 'manual'], { stdin: Buffer.from('590 cm\n') });
    expect(run.exitCode).toBe(0);
    expect(loadSession(p).measurements.map((m) => [m.source, m.value, m.unit])).toEqual([['manual', 5.9, 'cm']]);
  });
  test('record takes feet and inches too', async () => {
    const p = house();
    expect((await quiet([p, 'record', 'east', '19\' 4"'])).code).toBe(0);
    expect(loadSession(p).measurements[0]).toMatchObject({ value: 5.893, unit: 'ft' });
  });
});

describe('the editor\'s route', () => {
  const srv = { requestIP: () => ({ address: '127.0.0.1' }), port: 80 } as any;
  const req = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
    new Request('http://localhost/api/measure?house=x', { method, headers: { host: 'localhost', origin: 'http://localhost', 'content-type': 'application/json', ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
  test('appends known entries only, to the sidecar, never the house; other origins are refused', async () => {
    const p = house(), dir = join(p, '..');
    const entry: Entry = { k: 'measure', target: 'east', what: 'wall.length', value: 5.9, unit: 'm', input: '5.9', source: 'laser', taken_at: '2026-01-01T00:00:00.000Z' };
    const ok = await handleMeasure(req('POST', { entries: [{ ...entry, extra: 'x' }] }), srv, dir);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as any).log).not.toContain('extra');
    expect(loadSession(p).measurements).toHaveLength(1);
    expect(readFileSync(p, 'utf8')).toBe(HOUSE);
    for (const bad of [{ entries: [{ k: 'other' }] }, { entries: [{ ...entry, value: 'x' }] }, {}]) expect((await handleMeasure(req('POST', bad), srv, dir)).status).toBe(400);
    expect((await handleMeasure(req('POST', { entries: [entry] }, { origin: 'http://evil.example' }), srv, dir)).status).toBe(403);
    expect((await handleMeasure(req('GET'), srv, undefined)).status).toBe(404);
  });
});

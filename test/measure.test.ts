import { describe, expect, test } from 'bun:test';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { HouseDocument } from '../src/core/document.ts';
import { appendEntries, applyOps, checks, loadSession, makeMeasurement, MockLaser, nextTarget, parseLog, plan, rankTargets, recordFromDevice, resolveTarget, sidecarPath } from '../src/core/measure.ts';
import { runMeasure } from '../src/cli/measure.ts';

const HOUSE = `house: T
floors:
  - id: ground
    z: 0
    walls:
      - {id: south, from: [0, 0], to: [6, 0], openings: [{id: win1, type: window, offset: 1, width: 1.2}, {id: door1, type: door, offset: 4, width: 0.9}]}
      - {id: east, from: [6, 0], to: [6, 4]}
      - {id: north, from: [6, 4], to: [0, 4]}
      - {id: west, from: [0, 4], to: [0, 0]}
      - {id: shed, from: [8, 0], to: [10, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]]}
`;
function tmp() {
  const dir = mkdtempSync(join(tmpdir(), 'measure-'));
  const house = join(dir, 'house.yaml'); writeFileSync(house, HOUSE);
  return { dir, house, raw: parse(HOUSE) };
}
const quiet = async <T>(f: () => Promise<T>): Promise<{ r: T; out: string }> => {
  const l = console.log, e = console.error; let out = '';
  console.log = (...a) => { out += a.join(' ') + '\n'; }; console.error = (...a) => { out += a.join(' ') + '\n'; };
  try { return { r: await f(), out }; } finally { console.log = l; console.error = e; }
};

describe('H3 measurement sessions', () => {
  test('ranking: a wall closing a loop and placing openings beats a free-standing wall', () => {
    const { raw } = tmp();
    const r = rankTargets(raw, loadSession('/nonexistent/x.yaml'));
    const score = (id: string, what: string) => r.find((t) => t.id === id && t.what === what)!.score;
    expect(score('south', 'wall.length')).toBeGreaterThan(score('east', 'wall.length'));
    expect(score('east', 'wall.length')).toBeGreaterThan(score('shed', 'wall.length'));
    expect(r[0].id).toBe('south');
    expect(r.find((t) => t.id === 'south' && t.what === 'wall.length')!.reason).toContain('closes a loop');
    expect(r.every((t, i) => i === 0 || r[i - 1].score >= t.score)).toBe(true);
  });

  test('manual entry with units, rejected junk', () => {
    const { raw } = tmp();
    const t = resolveTarget(raw, loadSession('/x/y.yaml'), 'south', 'wall.length');
    const e = (v: string) => makeMeasurement(t, v) as any;
    expect(e('5.95').value).toBe(5.95);
    expect(e('595cm').value).toBe(5.95);
    expect(e('5950 mm').value).toBe(5.95);
    expect(e('5,95 m').value).toBe(5.95);
    expect(() => e('abc')).toThrow();
    expect(() => e('-2')).toThrow();
    expect(() => resolveTarget(raw, loadSession('/x/y.yaml'), 'nope')).toThrow(/no measurement target/);
    expect(() => resolveTarget(raw, loadSession('/x/y.yaml'), 'win1')).toThrow(/several quantities/);
  });

  test('resume after a crash: a truncated last line keeps earlier entries and the next append repairs it', () => {
    const { house, raw } = tmp();
    const t = resolveTarget(raw, loadSession(house), 'south', 'wall.length');
    const t2 = resolveTarget(raw, loadSession(house), 'east', 'wall.length');
    appendEntries(house, [{ k: 'target', ...t }, makeMeasurement(t, '5.9')]);
    appendFileSync(sidecarPath(house), '- {"k":"measure","target":"east","what":"wall.len');   // power cut mid-line
    const s = loadSession(house);
    expect(s.measurements.length).toBe(1);
    expect(s.dropped).toBe(1);
    appendEntries(house, [makeMeasurement(t2, '3.95', { source: 'laser' })]);
    const s2 = loadSession(house);
    expect(s2.measurements.map((m) => m.target)).toEqual(['south', 'east']);
    expect(s2.dropped).toBe(0);
    expect(readdirSync(join(house, '..')).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    expect(rankTargets(raw, s2).find((x) => x.id === 'south' && x.what === 'wall.length')!.status).toBe('measured');
    expect(nextTarget(raw, s2)!.status).toBe('open');
    expect(parseLog('garbage\n- {"k":"skip","target":"a","what":"wall.length","at":"x"}\n').skipped.size).toBe(1);
  });

  test('mock laser input is recorded as source laser', async () => {
    const { raw } = tmp();
    const t = resolveTarget(raw, loadSession('/x/y.yaml'), 'win1', 'opening.width');
    const dev = new MockLaser([{ value: 134, unit: 'cm' }]);
    const e = (await recordFromDevice(dev, t, { note: 'frame to frame' })) as any;
    expect(dev.connected).toBe(true);
    expect(e).toMatchObject({ source: 'laser', value: 1.34, unit: 'cm', note: 'frame to frame' });
    await expect(dev.read()).rejects.toThrow(/no reading/);
    await expect(new MockLaser([]).read()).rejects.toThrow(/not connected/);
  });

  test('apply produces the expected ops and edits the house; confirmed values need none', () => {
    const { house, raw } = tmp();
    const s0 = loadSession(house);
    const rec = (id: string, what: any, v: string) => makeMeasurement(resolveTarget(raw, s0, id, what), v);
    const s = appendEntries(house, [rec('south', 'wall.length', '5.9'), rec('win1', 'opening.width', '1.2'), rec('win1', 'opening.sill', '95 cm'), rec('ground', 'floor.ceiling', '2.6')]);
    const p = plan(raw, s);
    expect(p.ops.map((o) => o.op)).toEqual([
      { op: 'wall.move-end', wall: 'south', end: 'to', at: [5.9, 0] },
      { op: 'opening.set', opening: 'win1', sill: 0.95 },
      { op: 'floor.set', floor: 'ground', height: 2.6 },
    ]);
    expect(p.skipped.map((x) => x.check.verdict)).toEqual(['confirms']);
    const doc = HouseDocument.parse(HOUSE);
    applyOps(doc, p.ops.map((o) => o.op));
    const out = doc.raw();
    expect(out.floors[0].walls[0].to).toEqual([5.9, 0]);
    expect(out.floors[0].walls[1].from).toEqual([5.9, 0]);   // the joined wall follows
    expect(out.floors[0].walls[0].openings[0].sill).toBe(0.95);
    expect(out.floors[0].height).toBe(2.6);
    expect(HOUSE).toContain('to: [6, 0]');   // nothing written by plan()
  });

  test('door and window heights become door.height and head', () => {
    const { house, raw } = tmp();
    const s0 = loadSession(house);
    const s = appendEntries(house, [makeMeasurement(resolveTarget(raw, s0, 'door1', 'opening.height'), '2.1'), makeMeasurement(resolveTarget(raw, s0, 'win1', 'opening.height'), '1.3')]);
    const doc = HouseDocument.parse(HOUSE);
    applyOps(doc, plan(raw, s).ops.map((o) => o.op));
    const o = doc.raw().floors[0].walls[0].openings;
    expect(o[0].head).toBeCloseTo(2.2, 5);   // default sill 0.9 + 1.3
    expect(o[1].door.height).toBe(2.1);
  });

  test('conflict: a value far from the model is held back unless forced; disagreeing repeats are noted', () => {
    const { house, raw } = tmp();
    const s0 = loadSession(house);
    const t = resolveTarget(raw, s0, 'south', 'wall.length');
    const s = appendEntries(house, [makeMeasurement(t, '2.1'), makeMeasurement(t, '2.5')]);
    const c = checks(raw, s)[0];
    expect(c.verdict).toBe('conflict');
    expect(c.notes[0]).toContain('readings disagree');
    expect(plan(raw, s).ops).toEqual([]);
    expect(plan(raw, s).skipped[0].why).toContain('conflicts');
    expect(plan(raw, s, { force: true }).ops.length).toBe(1);
  });

  test('CLI: start, next, record with photo, status, apply dry-run and write, resume', async () => {
    const { house } = tmp();
    let q = await quiet(() => runMeasure([house, 'start']));
    expect(q.r).toBe(0); expect(q.out).toContain('next: south:wall.length');
    q = await quiet(() => runMeasure([house, 'next']));
    expect(q.out).toContain('score');
    q = await quiet(() => runMeasure([house, 'record', 'south', '5.9m', '--photo', 'photos/south.jpg']));
    expect(q.r).toBe(0); expect(q.out).toContain('update');
    q = await quiet(() => runMeasure([house, 'record', 'east', '9']));
    expect(q.out).toContain('conflict');
    q = await quiet(() => runMeasure([house, 'record', 'win1', '1']));
    expect(q.r).toBe(1);   // several quantities
    q = await quiet(() => runMeasure([house, 'skip', 'shed:wall.length']));
    q = await quiet(() => runMeasure([house, 'start']));   // resume: no new targets
    expect(q.out).toContain('(0 new)');
    q = await quiet(() => runMeasure([house, 'status']));
    expect(q.out).toContain('photos/south.jpg'); expect(q.out).toContain('skipped');
    q = await quiet(() => runMeasure([house, 'apply', '--dry-run']));
    expect(q.out).toContain('"wall.move-end"'); expect(q.out).toContain('conflicts');
    expect(readFileSync(house, 'utf8')).toBe(HOUSE);
    q = await quiet(() => runMeasure([house, 'apply']));
    expect(q.r).toBe(0);
    expect(parse(readFileSync(house, 'utf8')).floors[0].walls[0].to).toEqual([5.9, 0]);
    q = await quiet(() => runMeasure([house, 'apply']));
    expect(q.out).toContain('model already agrees');
    expect(existsSync(sidecarPath(house))).toBe(true);
  });
});

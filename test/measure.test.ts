import { describe, expect, test } from 'bun:test';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { HouseDocument } from '../src/core/document.ts';
import { appendEntries, applyOps, checks, loadSession, makeMeasurement, MockLaser, nextTarget, parseLog, plan, rankTargets, recordFromDevice, resolveTarget, sidecarPath } from '../src/core/measure.ts';
import { runMeasure } from '../src/cli/measure.ts';
import { runArchive } from '../src/cli/archive.ts';
import { photosDir } from '../src/core/measure-photos.ts';
import { createHash } from 'node:crypto';
import { BleLaser, type BleLink } from '../src/io/laser-ble.ts';
import { mergeEntries } from '../src/core/measure-merge.ts';
import { unpackArchive } from '../src/io/archive.ts';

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
    expect(parseLog('garbage\n- {"k":"skip","target":"a","what":"wall.length","at":"x"}\n').skipped.length).toBe(1);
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
      { op: 'wall.move', wall: 'east', by: [-0.1, 0] },
      { op: 'opening.set', opening: 'win1', sill: 0.95 },
      { op: 'floor.set', floor: 'ground', height: 2.6 },
    ]);
    expect(p.skipped.map((x) => x.check.verdict)).toEqual(['confirms']);
    const doc = HouseDocument.parse(HOUSE);
    applyOps(doc, p.ops.map((o) => o.op));
    const out = doc.raw();
    expect(out.floors[0].walls[0].to).toEqual([5.9, 0]);
    expect(out.floors[0].walls[1]).toMatchObject({ from: [5.9, 0], to: [5.9, 4] });   // the wall there moves whole (#613)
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
    const s = appendEntries(house, [makeMeasurement(t, '2.1'), makeMeasurement(t, '2.5')]);   // too short for its openings: refused even with force
    const c = checks(raw, s)[0];
    expect(c.verdict).toBe('conflict');
    expect(c.notes[0]).toContain('readings disagree');
    expect(plan(raw, s).ops).toEqual([]);
    expect(plan(raw, s).skipped[0].why).toContain('conflicts');
    expect(plan(raw, s, { force: true }).skipped[0]).toMatchObject({ code: 'refused' });
    const east = appendEntries(house, [makeMeasurement(resolveTarget(raw, s0, 'east', 'wall.length'), '2.5')]);
    expect(plan(raw, east).ops).toEqual([]);
    expect(plan(raw, east, { force: true }).ops.length).toBe(1);
  });

  test('CLI: start, next, record with photo, status, apply dry-run and write, resume', async () => {
    const { house } = tmp();
    mkdirSync(join(house, '..', 'photos')); writeFileSync(join(house, '..', 'photos', 'south.jpg'), 'jpegbytes');
    let q = await quiet(() => runMeasure([house, 'start']));
    expect(q.r).toBe(0); expect(q.out).toContain('next: south:wall.length');
    q = await quiet(() => runMeasure([house, 'next']));
    expect(q.out).toContain('score');
    q = await quiet(() => runMeasure([house, 'record', 'south', '5.9m', '--photo', join(house, '..', 'photos', 'south.jpg')]));
    expect(q.r).toBe(0); expect(q.out).toContain('update');
    q = await quiet(() => runMeasure([house, 'record', 'east', '9']));
    expect(q.out).toContain('conflict');
    q = await quiet(() => runMeasure([house, 'record', 'win1', '1']));
    expect(q.r).toBe(1);   // several quantities
    q = await quiet(() => runMeasure([house, 'skip', 'shed:wall.length']));
    q = await quiet(() => runMeasure([house, 'start']));   // resume: no new targets
    expect(q.out).toContain('(0 new)');
    q = await quiet(() => runMeasure([house, 'status']));
    expect(q.out).toContain(createHash('sha256').update('jpegbytes').digest('hex') + '.jpg'); expect(q.out).toContain('skipped');
    q = await quiet(() => runMeasure([house, 'apply', '--dry-run']));
    expect(q.out).toContain('"wall.move"'); expect(q.out).toContain('conflicts');
    expect(readFileSync(house, 'utf8')).toBe(HOUSE);
    q = await quiet(() => runMeasure([house, 'apply']));
    expect(q.r).toBe(0);
    expect(parse(readFileSync(house, 'utf8')).floors[0].walls[0].to).toEqual([6.02, 0]);   // 5.9 between the faces of two 12 cm walls
    q = await quiet(() => runMeasure([house, 'apply']));
    expect(q.out).toContain('model already agrees');
    expect(existsSync(sidecarPath(house))).toBe(true);
  });

  test('start stamps stable ids once; a session survives a wall inserted before the target', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'measure-'));
    const house = join(dir, 'h.yaml');
    writeFileSync(house, `house: T
floors:
  - id: g
    walls:
      - [0, 0, 6, 0]
      - {from: [6, 0], to: [6, 4], openings: [{type: window, offset: 1, width: 1}]}
      - [6, 4, 0, 4]
      - [0, 4, 0, 0]
`);
    let q = await quiet(() => runMeasure([house, 'start']));
    expect(q.out).toContain('stamped 5 stable id(s)');
    const after = parse(readFileSync(house, 'utf8'));
    const ids = after.floors[0].walls.map((w: any) => w.id);
    expect(ids.every((i: string) => /^w-/.test(i))).toBe(true);
    expect(after.floors[0].walls[1].openings[0].id).toMatch(/^o-/);
    q = await quiet(() => runMeasure([house, 'start']));
    expect(q.out).not.toContain('stamped');
    q = await quiet(() => runMeasure([house, 'record', ids[2], '5.9']));
    expect(q.r).toBe(0);
    // a wall inserted before the target: positions shift, ids do not
    const text = readFileSync(house, 'utf8').replace('    walls:\n', '    walls:\n      - {id: extra, from: [20, 0], to: [22, 0]}\n');
    writeFileSync(house, text);
    const s = loadSession(house);
    expect(s.measurements[0].target).toBe(ids[2]);
    const p = plan(parse(text), s);
    expect(p.skipped.filter((x) => x.why.includes('stale'))).toEqual([]);
    expect(p.ops.length).toBe(1);
    q = await quiet(() => runMeasure([house, 'apply']));
    expect(q.r).toBe(0);
    const w = parse(readFileSync(house, 'utf8')).floors[0].walls;
    expect(w.find((x: any) => x.id === ids[2]).to).toEqual([-0.02, 4]);
  });

  test('room width: apply moves the wall that is not confirmed; both confirmed is a conflict', () => {
    const { house, raw } = tmp();
    const s = appendEntries(house, [makeMeasurement(resolveTarget(raw, loadSession(house), 'studio', 'room.width'), '3.9')]);
    const p = plan(raw, s);
    expect(p.ops.map((o) => o.op)).toEqual([{ op: 'wall.move', wall: 'north', by: [0, -0.1] }]);
    const doc = HouseDocument.parse(HOUSE);
    applyOps(doc, p.ops.map((o) => o.op));
    const w = doc.raw().floors[0].walls;
    expect(w.find((x: any) => x.id === 'north')).toMatchObject({ from: [6, 3.9], to: [0, 3.9] });
    expect(w.find((x: any) => x.id === 'east').to).toEqual([6, 3.9]);   // the joined walls follow
    // the far wall is confirmed: the near (south) wall moves the other way
    const mk = (ids: string[]) => { let t = HOUSE; for (const id of ids) t = t.replace(`{id: ${id}, `, `{id: ${id}, confirmed: [length], `); return parse(t); };
    expect(plan(mk(['north']), s).ops.map((o) => o.op)).toEqual([{ op: 'wall.move', wall: 'south', by: [0, 0.1] }]);
    const both = plan(mk(['north', 'south']), s);
    expect(both.ops).toEqual([]);
    expect(both.skipped[0].why).toContain('conflict');
    expect(both.skipped[0].why).toContain('north');
  });

  test('photos: private copy named by hash, listed per target, packed only with --private', async () => {
    const { house } = tmp();
    const dir = join(house, '..');
    writeFileSync(join(dir, 'a.JPG'), 'same'); writeFileSync(join(dir, 'b.jpg'), 'same'); writeFileSync(join(dir, 'c.png'), 'other');
    const hash = createHash('sha256').update('same').digest('hex');
    let q = await quiet(() => runMeasure([house, 'record', 'south', '5.9', '--photo', join(dir, 'a.JPG')]));
    expect(q.r).toBe(0);
    await quiet(() => runMeasure([house, 'record', 'south', '5.91', '--photo', join(dir, 'b.jpg')]));   // identical bytes: one copy
    await quiet(() => runMeasure([house, 'record', 'east', '4', '--photo', join(dir, 'c.png')]));
    expect(readdirSync(photosDir(house)).sort()).toEqual([`${hash}.jpg`, `${createHash('sha256').update('other').digest('hex')}.png`].sort());
    expect(loadSession(house).measurements[0].photo).toBe(`${hash}.jpg`);
    q = await quiet(() => runMeasure([house, 'photos', 'south']));
    expect(q.out.trim().split('\n').length).toBe(2); expect(q.out).toContain(hash); expect(q.out).not.toContain('missing');
    q = await quiet(() => runMeasure([house, 'record', 'south', '5', '--photo', join(dir, 'nope.jpg')]));
    expect(q.r).toBe(1);
    // pack: the private folder stays out unless asked
    const names = async (args: string[]) => {
      const out = join(dir, 'p.hstudio');
      await quiet(() => runArchive('pack', [house, '--out', out, ...args]));
      const { files } = await unpackArchive(new Uint8Array(readFileSync(out)));
      return [...files.keys()];
    };
    expect((await names([])).some((n) => n.includes('.measure/'))).toBe(false);
    expect((await names(['--private'])).filter((n) => n.includes('.measure/photos/')).length).toBe(2);
  });

  test('merge: union of two device logs, duplicates once, disagreements kept and flagged, idempotent and symmetric', async () => {
    const a = tmp(), b = tmp();
    const t = (h: { house: string; raw: any }, id: string, what: any) => resolveTarget(h.raw, loadSession(h.house), id, what);
    const same = makeMeasurement(t(a, 'south', 'wall.length'), '5.9', { now: new Date('2026-01-01T10:00:00Z') });
    appendEntries(a.house, [{ k: 'target', ...t(a, 'south', 'wall.length') }, same, makeMeasurement(t(a, 'east', 'wall.length'), '4.0', { now: new Date('2026-01-01T10:05:00Z') })]);
    appendEntries(b.house, [{ k: 'target', ...t(b, 'south', 'wall.length') }, same, makeMeasurement(t(b, 'east', 'wall.length'), '4.1', { source: 'laser', now: new Date('2026-01-01T10:06:00Z') }),
      makeMeasurement(t(b, 'win1', 'opening.width'), '1.2', { now: new Date('2026-01-01T09:00:00Z') })]);
    const q = await quiet(() => runMeasure([a.house, 'merge', sidecarPath(b.house)]));
    expect(q.r).toBe(0);
    expect(q.out).toContain('2 new entries'); expect(q.out).toContain('2 duplicate(s)');
    expect(q.out).toContain('DISAGREE east:wall.length');
    const s = loadSession(a.house);
    expect(s.measurements.map((m) => `${m.target}:${m.value}`)).toEqual(['win1:1.2', 'south:5.9', 'east:4', 'east:4.1']);
    expect(s.targets.map((x) => x.id).sort()).toEqual(['south']);
    expect(checks(a.raw, s).find((c) => c.target.id === 'east')!.notes[0]).toContain('readings disagree');
    // merging again changes nothing; the other direction gives the same entries
    const before = readFileSync(sidecarPath(a.house), 'utf8');
    await quiet(() => runMeasure([a.house, 'merge', sidecarPath(b.house)]));
    expect(readFileSync(sidecarPath(a.house), 'utf8')).toBe(before);
    const ab = mergeEntries(loadSession(a.house).entries, loadSession(b.house).entries).entries;
    const ba = mergeEntries(loadSession(b.house).entries, loadSession(a.house).entries).entries;
    expect(ba).toEqual(ab);
    expect((await quiet(() => runMeasure([a.house, 'merge', join(a.house, '..', 'nope.measure.yaml')]))).r).toBe(1);
  });

  test('laser-ble skeleton: no link fails clearly; a fake link yields readings through MeasureDevice', async () => {
    const profile = { name: 'fake', service: 's', measurement: 'm', decode: (f: Uint8Array) => (f[0] === 1 ? { value: f[1] * 10, unit: 'cm' as const } : null) };
    await expect(new BleLaser(profile).connect()).rejects.toThrow(/skeleton/);
    const frames = [new Uint8Array([0, 0]), new Uint8Array([1, 13])];
    const link: BleLink = { open: async () => {}, nextFrame: async () => frames.shift()!, close: async () => {} };
    const { raw } = tmp();
    const e = (await recordFromDevice(new BleLaser(profile, link), resolveTarget(raw, loadSession('/x/y.yaml'), 'win1', 'opening.width'))) as any;
    expect(e).toMatchObject({ source: 'laser', value: 1.3, unit: 'cm' });
  });
});

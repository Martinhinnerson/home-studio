// #616: a reading stays on the wall, opening, room or floor it was taken on when the house is edited before it is applied:
// followed when others are added or removed, held back when that thing has changed, is gone or cannot be told apart. Our
// own apply, undo and redo lose nothing.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanEntries } from '../src/app/measure-entries.ts';
import { runMeasure } from '../src/cli/measure.ts';
import { HouseDocument } from '../src/core/document.ts';
import { fillEntries, fillRows } from '../src/core/measure-fill.ts';
import { mergeEntries } from '../src/core/measure-merge.ts';
import { appendedLog, appliedEntries, applyOps, buildTargets, checks, dropEntries, dropReadings, followTarget, makeMeasurement, parseLog, plan, rankTargets, strayReadings, targetOf, unsureReadings, type Entry, type What } from '../src/core/measure-session.ts';
import { wallLines } from '../src/core/measure-spans.ts';
import { parseReadings } from '../src/core/readings.ts';

const RECT = ['from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, offset: 2, width: 1.2}, {type: window, offset: 5, width: 1.2}]',
  'from: [8, 0], to: [8, 6], outer: true', 'from: [8, 6], to: [0, 6], outer: true', 'from: [0, 6], to: [0, 0], outer: true'];
const SHED = 'from: [20, 0], to: [24, 0]';
const house = (walls: string[], rooms = '{key: hall, name: Hall, rects: [[0, 0, 8, 6]]}', more = '') =>
  `house: T\nfloors:\n  - id: g\n    z: 0\n    walls:\n${walls.map((w) => `      - {${w}}`).join('\n')}\n    rooms:\n      - ${rooms}\n${more}`;
const thick = (walls: string[]) => walls.map((w) => `${w}, thickness: 0.3, confirmed: [thickness]`);
const raw = (t: string) => HouseDocument.parse(t).raw();
let clock = 0;
const tick = () => new Date(Date.UTC(2026, 0, 1) + ++clock * 1000);
/** One reading, as the editor and the CLI log it. */
const read = (text: string, id: string, value: number, what: What = 'wall.length'): Entry => {
  const t = buildTargets(raw(text)).find((x) => x.id === id && x.what === what)!;
  return makeMeasurement(targetOf(t), `${value} m`, { source: 'laser', span: t.span.key, now: tick() });
};
const log = (...e: Entry[]) => appendedLog('', e);
/** Applies as the editor does: the edit, then what it adds to the log. */
function apply(text: string, l: string) {
  const doc = HouseDocument.parse(text), s = parseLog(l), p = plan(doc.raw(), s);
  applyOps(doc, p.ops.map((x) => x.op), p.confirm);
  const add = appliedEntries(doc.raw(), p, s, tick());
  return { text: doc.toString(), log: appendedLog(l, add), add, p };
}
const on = (text: string, l: string) => checks(raw(text), parseLog(l)).map((c) => [c.target.id, c.target.what, c.measured, c.verdict]);
const strays = (text: string, l: string) => strayReadings(raw(text), parseLog(l)).map((x) => [x.measurement.target, x.why]);

describe('walls without an id', () => {
  const before = house(RECT);
  const l = log(read(before, 'g.walls[1]', 5.6));

  test('a wall put in before it: the reading goes along, and apply changes the wall that was measured', () => {
    const now = house([SHED, ...RECT]);
    expect(on(now, l)).toEqual([['g.walls[2]', 'wall.length', 5.6, 'update']]);
    expect(rankTargets(raw(now), parseLog(l)).filter((t) => t.status === 'measured').map((t) => t.id)).toEqual(['g.walls[2]']);
    const w = wallLines(raw(apply(now, l).text), 0);
    expect(w.map((x) => [...x.a, ...x.b])).toEqual([[20, 0, 24, 0], [0, 0, 8, 0], [8, 0, 8, 5.9], [8, 5.9, 0, 5.9], [0, 5.9, 0, 0]]);
  });
  test('one before it removed: likewise', () => {
    const was = house([SHED, ...RECT]);
    expect(on(before, log(read(was, 'g.walls[2]', 5.6)))).toEqual([['g.walls[1]', 'wall.length', 5.6, 'update']]);
  });
  test('moved, changed or removed: held back, whatever has its number now; nothing is applied or marked, not even with force', () => {
    for (const walls of [RECT.with(1, 'from: [8, 0], to: [8, 5.5], outer: true'), RECT.toSpliced(1, 1), RECT.with(1, 'from: [8, 0], to: [8, 6], bulge: 0.1')]) {
      const r = raw(house(thick(walls)));
      expect(strays(house(thick(walls)), l)).toEqual([['g.walls[1]', 'changed']]);
      const p = plan(r, parseLog(l), { force: true });
      expect([p.ops, p.confirm, p.strays.length]).toEqual([[], [], 1]);
    }
  });
  test('two alike: held back', () => {
    expect(strays(house([...RECT, RECT[1]!]), l)).toEqual([['g.walls[1]', 'alike']]);
  });
  test('another thickness, a mark or an id is not another wall', () => {
    const now = house([SHED, ...RECT.with(1, 'id: east, from: [8, 0], to: [8, 6], thickness: 0.2, confirmed: [thickness]')]);
    expect(on(now, l).map((x) => x[0])).toEqual(['east']);
  });
  test('an older entry without a place goes by its number, as before, and that is said', () => {
    const { place: _p, ...old } = read(before, 'g.walls[1]', 5.6) as any;
    const now = house([SHED, ...RECT]);
    expect(on(now, log(old)).map((x) => x[0])).toEqual(['g.walls[1]']);
    expect(unsureReadings(raw(now), parseLog(log(old)))).toHaveLength(1);
    expect(unsureReadings(raw(now), parseLog(l))).toEqual([]);
  });
});

describe('apply, undo and redo', () => {
  for (const [name, walls] of [['no marks', RECT], ['thickness confirmed, so apply marks and names the walls', thick(RECT)]] as const) test(name, () => {
    const before = house([...walls]);
    // all four sides, a window and a skip
    const l = log(read(before, 'g.walls[0]', 7.6), read(before, 'g.walls[1]', 5.6), read(before, 'g.walls[2]', 7.6), read(before, 'g.walls[3]', 5.6), read(before, 'g.walls[0].openings[1]', 1.1, 'opening.width'),
      { k: 'skip', target: 'g.walls[0].openings[0]', what: 'opening.width', at: tick().toISOString(), place: buildTargets(raw(before)).find((t) => t.id === 'g.walls[0].openings[0]')!.place });
    const fine = (text: string, log: string, verdict: string) => {
      expect(strays(text, log)).toEqual([]);
      expect(on(text, log).map((x) => x[3])).toEqual(Array(5).fill(verdict));
      expect(rankTargets(raw(text), parseLog(log)).filter((t) => t.status === 'skipped')).toHaveLength(1);
    };
    fine(before, l, 'update');
    const one = apply(before, l);
    fine(one.text, one.log, 'confirms');
    expect(one.p.drift).toEqual({ off: [], slanted: [] });
    // again at once: nothing to do, nothing logged
    const twice = apply(one.text, one.log);
    expect([twice.text, twice.p.ops, twice.add]).toEqual([one.text, [], []]);
    // undo: the house as it was
    fine(before, one.log, 'update');
    // and again, or redo
    const again = apply(before, one.log);
    expect([again.text, again.add.filter((e) => e.k === 'moved')]).toEqual([one.text, []]);
    fine(one.text, again.log, 'confirms');
    // after it, a wall put in first
    const at = one.text.indexOf('      - {');
    const more = `${one.text.slice(0, at)}      - {${SHED}}\n${one.text.slice(at)}`;
    fine(more, one.log, 'confirms');
  });
  test('a wall that apply gave an id is known by it when it is moved by hand later', () => {
    const before = house(thick(RECT)), one = apply(before, log(read(before, 'g.walls[1]', 5.6)));
    const id = wallLines(raw(one.text), 0)[1]!.name;
    expect(id).toMatch(/^w-/);
    const later = one.text.replaceAll('[8, ', '[8.4, ');
    expect(on(later, one.log)).toEqual([[id, 'wall.length', 5.6, 'confirms']]);
  });
  test('walls in one line move together and later moves still name them (no ids in the file)', () => {
    const split = ['from: [0, 0], to: [5, 0], outer: true', 'from: [5, 0], to: [8, 0], outer: true', ...RECT.slice(1), 'from: [5, 0], to: [5, 6]'];
    const before = house(split, '{key: hall, name: Hall, rects: [[0, 0, 5, 6]]}');
    const l = log(read(before, 'g.walls[0]', 4.7), read(before, 'g.walls[2]', 5.6), read(before, 'g.walls[3]', 7.55), read(before, 'g.walls[5]', 5.6));
    const one = apply(before, l);
    expect([one.p.skipped, one.p.drift]).toEqual([[], { off: [], slanted: [] }]);
    expect(on(one.text, one.log).map((x) => x[3])).toEqual(Array(4).fill('confirms'));
    expect(strays(before, one.log)).toEqual([]);
  });
});

describe('openings, rooms and floors', () => {
  test('an opening without an id: by its wall, kind and offset', () => {
    const before = house(RECT), l = log(read(before, 'g.walls[0].openings[1]', 1.1, 'opening.width'));
    const first = (o: string) => RECT.with(0, `from: [0, 0], to: [8, 0], outer: true, openings: [${o}]`);
    const [A, B] = ['{type: window, offset: 2, width: 1.2}', '{type: window, offset: 5, width: 1.2}'];
    expect(on(house([SHED, ...first(`{type: door, offset: 0.4, width: 0.9}, ${A}, ${B}`)]), l).map((x) => x[0])).toEqual(['g.walls[1].openings[2]']);
    expect(on(house(first(B!)), l).map((x) => x[0])).toEqual(['g.walls[0].openings[0]']);
    for (const o of [A!, `${A}, {type: window, offset: 5.4, width: 1.2}`, `${A}, {type: door, offset: 5, width: 0.9}`]) expect(strays(house(first(o)), l)).toEqual([['g.walls[0].openings[1]', 'changed']]);
    // on a wall with an id, by that
    const named = (at: number) => house([`id: south, from: [0, 0], to: [${at}, 0], openings: [${A}, ${B}]`]);
    expect(on(named(9), log(read(named(8), 'south.openings[1]', 1.1, 'opening.width'))).map((x) => x[0])).toEqual(['south.openings[1]']);
  });
  test('a room made after another was removed gets its key, not its reading', () => {
    const room = (r: string) => house(RECT, `{${r}}`);
    const plain = log(read(room('key: room1, rects: [[0, 0, 4, 6]]'), 'room1', 3.8, 'room.width'));
    expect(strays(room('key: room1, rects: [[5, 0, 8, 6]]'), plain)).toEqual([['room1', 'changed']]);
    expect(on(room('key: room1, rects: [[0, 0, 4.2, 6]]'), plain)).toHaveLength(1);        // its wall was moved: the same room
    const ided = log(read(room('key: room1, id: r-a, rects: [[0, 0, 4, 6]]'), 'room1', 3.8, 'room.width'));
    expect(strays(room('key: room1, id: r-b, rects: [[0, 0, 4, 6]]'), ided)).toEqual([['room1', 'changed']]);
    expect(on(room('key: study, id: r-a, rects: [[5, 0, 8, 6]]'), ided).map((x) => x[0])).toEqual(['study']);
  });
  test('two floors with a room of one key: each has its own name and reading', () => {
    const up = `  - id: up\n    z: 3\n    walls:\n${RECT.map((w) => `      - {${w}}`).join('\n')}\n    rooms:\n      - {key: hall, rects: [[0, 0, 8, 6]]}\n`;
    const both = house(RECT, undefined, up);
    expect(buildTargets(raw(both)).filter((t) => t.what === 'room.width').map((t) => t.id).sort()).toEqual(['g/hall', 'up/hall']);
    const l = log(read(both, 'up/hall', 5.6, 'room.width'));
    const p = plan(raw(both), parseLog(l));
    expect(p.ops.map((x) => JSON.stringify(x.op))).toHaveLength(1);
    expect(JSON.stringify(p.ops[0]!.op)).toContain('up.walls[');
    // measured while there was one: still that one
    expect(on(both, log(read(house(RECT), 'hall', 5.6, 'room.width'))).map((x) => x[0])).toEqual(['g/hall']);
    // an older entry cannot tell which
    const { place: _p, ...old } = read(house(RECT), 'hall', 5.6, 'room.width') as any;
    expect(strays(both, log(old))).toEqual([['hall', 'alike']]);
  });
  test('a floor made anew under the same id is another floor', () => {
    const l = log(read(house(RECT), 'g', 2.5, 'floor.ceiling'));
    expect(on(house([SHED, ...RECT.slice(1)]), l)).toHaveLength(1);
    expect(strays(house(['from: [1, 1], to: [5, 1]']), l)).toEqual([['g', 'changed']]);
  });
});

describe('the other entries', () => {
  const before = house(RECT), now = house([SHED, ...RECT]);
  test('a skip follows its wall and does not skip the one that has its number now', () => {
    const t = buildTargets(raw(before)).find((x) => x.id === 'g.walls[1]')!;
    const s = parseLog(log({ k: 'skip', target: t.id, what: t.what, at: tick().toISOString(), place: t.place }));
    expect(rankTargets(raw(now), s).filter((x) => x.status === 'skipped').map((x) => x.id)).toEqual(['g.walls[2]']);
    const other = parseLog(appendedLog(log(...s.entries), [read(now, 'g.walls[1]', 5.6)]));
    expect(rankTargets(raw(now), other).filter((x) => x.status === 'skipped').map((x) => x.id)).toEqual(['g.walls[2]']);
  });
  test('taking one back leaves the reading another wall had under that number', () => {
    const l = log(read(before, 'g.walls[1]', 5.6), read(now, 'g.walls[1]', 7.6));       // east, then south
    expect(on(now, l).map((x) => [x[0], x[2]])).toEqual([['g.walls[2]', 5.6], ['g.walls[1]', 7.6]]);
    const south = buildTargets(raw(now)).find((x) => x.id === 'g.walls[1]')!;
    expect(on(now, appendedLog(l, dropEntries(raw(now), parseLog(l), south, tick()))).map((x) => [x[0], x[2]])).toEqual([['g.walls[2]', 5.6]]);
    // one that cannot be placed can be taken back too
    const gone = house(RECT.toSpliced(1, 1)), stray = strayReadings(raw(gone), parseLog(l)).map((x) => x.measurement);
    expect(stray).toHaveLength(1);
    expect(strays(gone, appendedLog(l, dropReadings(stray, tick())))).toEqual([]);
  });
  test('merge: two logs with other numbers for one wall; the same number for two walls is no disagreement', () => {
    const mine = [read(before, 'g.walls[1]', 5.6)], theirs = [read(now, 'g.walls[2]', 5.7), read(now, 'g.walls[1]', 7.6)];
    const m = mergeEntries(mine, theirs), back = mergeEntries(theirs, mine);
    expect(back.entries).toEqual(m.entries);
    expect(m.disagreements.map((d) => d.readings.map((r) => r.value))).toEqual([[5.6, 5.7]]);
    expect(on(now, log(...m.entries)).map((x) => [x[0], x[2]])).toEqual([['g.walls[2]', 5.7], ['g.walls[1]', 7.6]]);
  });
  test('merge keeps what apply logged, in either order', () => {
    const one = apply(before, log(read(before, 'g.walls[1]', 5.6))), other = [read(before, 'g', 2.5, 'floor.ceiling')];
    for (const m of [mergeEntries(parseLog(one.log).entries, other), mergeEntries(other, parseLog(one.log).entries)]) expect(strays(one.text, log(...m.entries))).toEqual([]);
  });
  test('the server route keeps places and refuses what is not one', () => {
    const one = apply(before, log(read(before, 'g.walls[1]', 5.6)));
    const list = [...parseLog(one.log).entries, ...dropReadings(parseLog(one.log).measurements, tick())];
    expect(list.map((e) => e.k)).toEqual(['measure', 'applied', 'moved', 'drop']);
    expect(cleanEntries(list)).toEqual(list);
    for (const place of [null, 'x', {}, { floor: 'g', line: [1, 2, 3] }, { floor: 'g', line: [1, 2, 3, 'x'] }, { floor: 'g', has: [1] }]) expect(cleanEntries([{ ...list[0], place }])).toBeNull();
    expect(cleanEntries([{ ...list[0], place: { floor: 'g', line: [0, 0, 1, 0], evil: 1 } }])).toEqual([{ ...list[0], place: { floor: 'g', line: [0, 0, 1, 0] } } as any]);
  });
  test('several pasted readings each keep their place', () => {
    const r = raw(before), s = parseLog(''), rows = fillRows(r, parseReadings('7.6 m\n5.6 m').readings, rankTargets(r, s));
    const m = fillEntries(s, rows).filter((e) => e.k === 'measure');
    expect(m.map((e: any) => !!e.place)).toEqual([true, true]);
  });
  test('what the editor shows stays on the same wall', () => {
    const t = buildTargets(raw(before)).find((x) => x.id === 'g.walls[1]')!;
    expect(followTarget(raw(now), t, false)!.id).toBe('g.walls[2]');
    expect(followTarget(raw(house(RECT.toSpliced(1, 1))), t, false)).toBeUndefined();
    expect(followTarget(raw(house(RECT.with(1, 'from: [8, 0], to: [8, 5.5]'))), t, true)!.id).toBe('g.walls[1]');
  });
});

test('CLI without stamping: a reading follows its wall; one whose wall is gone is held back with exit 3', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'places-')), 'house.yaml');
  writeFileSync(file, house(RECT));
  const run = async (...a: string[]) => {
    const out: string[] = [], was = console.log;
    console.log = (...x) => { out.push(x.join(' ')); };
    try { return { code: await runMeasure([file, ...a]), out: out.join('\n') }; } finally { console.log = was; }
  };
  await run('start', '--no-stamp');
  await run('record', 'g.walls[1]', '5.6m');
  expect(readFileSync(file, 'utf8')).toBe(house(RECT));
  writeFileSync(file, house(RECT.toSpliced(1, 1)));
  const held = await run('apply');
  expect([held.code, held.out]).toEqual([3, expect.stringContaining('held back g.walls[1]:wall.length')]);
  expect(readFileSync(file, 'utf8')).toBe(house(RECT.toSpliced(1, 1)));
  writeFileSync(file, house([SHED, ...RECT]));
  expect((await run('status')).out).toContain('measured g.walls[2]:wall.length');
  expect((await run('apply')).code).toBe(0);
  expect(wallLines(raw(readFileSync(file, 'utf8')), 0)[2]!.b).toEqual([8, 5.9]);
  expect((await run('apply')).out).toContain('nothing to apply');
});

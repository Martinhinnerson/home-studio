// #935: a planned part says what it replaces, so one file holds today's house and the planned one: the two states, the
// ops, the build, the drawings, the checks (each judges one state at a time) and the figures.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from '../src/build.ts';
import { stageCommands } from '../src/app/commands.ts';
import { planScene } from '../src/app/plan-pick.ts';
import { solidWalls } from '../src/app/wall-clash.ts';
import { ObjectStates } from '../src/app/object-states.ts';
import { reportOf } from '../src/cli/health.ts';
import { checkWidenDoor } from '../src/core/feasibility.ts';
import { HouseDocument } from '../src/core/document.ts';
import { houseToBatch } from '../src/core/house-batch.ts';
import { wallAt } from '../src/core/file-places.ts';
import { builtOnly, forOthers, partsOf } from '../src/core/house-parts.ts';
import { loadHouse } from '../src/core/index.ts';
import { inspectHouse } from '../src/core/inspect/index.ts';
import { houseWith, plannedHouse, statesOf } from '../src/core/part-states.ts';
import { quantities } from '../src/core/quantities.ts';
import { checkRules } from '../src/core/rule-check.ts';
import { openingsSchedule, roomsSchedule } from '../src/core/schedules.ts';
import type { House } from '../src/core/spec.ts';
import { validate } from '../src/core/validate.ts';
import { drawingSvg } from '../src/export/drawing.ts';
import { areaTotals } from '../src/geom/area-totals.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { PLANNED_HOUSE } from './fixtures/planned-house.ts';

const NOW = new Date(0);
const none = async (p: string): Promise<Uint8Array> => { throw new Error(`no file ${p}`); };
const load = (text = PLANNED_HOUSE) => HouseDocument.parse(text).house();
const stage = (cmds: unknown[], text = PLANNED_HOUSE) => stageCommands(text, cmds as any).document;
const swap = (a: string, b: string) => { expect(PLANNED_HOUSE).toContain(a); return PLANNED_HOUSE.replace(a, b); };
/** What stands in a house, by the names of the file. */
const things = (h: House) => ({
  walls: h.floors[0]!.walls.map((w) => w.src.replace('ground.', '')), openings: h.floors[0]!.walls.map((w) => w.ops.length).reduce((a, b) => a + b, 0),
  rooms: h.floors[0]!.rooms.map((r) => r.key), furniture: h.floors[0]!.furniture.map((f) => f.uid), garden: h.site.outdoor.map((o) => o.uid),
});
const TODAY = { walls: [0, 1, 2, 3, 4].map((i) => `walls[${i}]`), openings: 4, rooms: ['kitchen', 'living'], furniture: ['sofa', 'old_cupboard'], garden: ['old_shed'] };
const AS_PLANNED = { walls: [0, 1, 2, 3, 5, 6, 7].map((i) => `walls[${i}]`), openings: 4, rooms: ['open', 'garden'], furniture: ['sofa', 'island'], garden: [] as string[] };
const uids = (nodes: SceneNode[]): string[] => nodes.flatMap((n) => [...(n.extras?.uid ? [String(n.extras.uid)] : []), ...uids(n.children ?? [])]);

describe('one file, two houses', () => {
  test('the format is valid and the file keeps everything', () => {
    const doc = HouseDocument.parse(PLANNED_HOUSE);
    expect(validate(doc.raw())).toEqual([]);
    expect(doc.toString()).toBe(PLANNED_HOUSE);
    expect(doc.house().floors[0]!.walls).toHaveLength(8);
  });

  test('planned: today\'s house has what it replaces, the planned one its members; never both', () => {
    const h = load();
    expect(things(builtOnly(h))).toEqual(TODAY);
    expect(things(forOthers(h, true))).toEqual(AS_PLANNED);
    expect(things(plannedHouse(h))).toEqual(AS_PLANNED);
    expect(statesOf(h).map((s) => things(s).rooms)).toEqual([['open', 'garden'], ['kitchen', 'living']]);
    // the window and the doorway lie on each other: each state has one of them, with its place in the file
    const east = (s: House) => { const f = s.floors[0]!; return f.walls[wallAt(f, 'ground.walls[1]')]!.ops.map((o) => [o.kind, o.src]); };
    expect(east(builtOnly(h))).toEqual([['window', 'ground.walls[1].openings[0]']]);
    expect(east(plannedHouse(h))).toEqual([['door', 'ground.walls[1].openings[1]']]);
    // a state is one house: a second pass changes nothing
    expect(builtOnly(builtOnly(h))).toEqual(builtOnly(h));
    const p = plannedHouse(h);
    expect(plannedHouse(p)).toBe(p);
  });

  test('built: the members are in and what they replaced is out, everywhere', () => {
    const doc = stage([{ op: 'part.set', id: 'garden-room', built: true }]), h = doc.house();
    expect(doc.toString()).toContain('replaces:');
    expect(things(builtOnly(h))).toEqual(AS_PLANNED);
    expect(things(forOthers(h, true))).toEqual(AS_PLANNED);
    expect(statesOf(h)).toHaveLength(1);
    expect(doc.raw().site.outdoor).toHaveLength(1);      // nothing is deleted by it
  });

  test('a house without `replaces` is the same object in every state it had', () => {
    const h = load(PLANNED_HOUSE.replace(/\n {4}replaces:.*/, '').replace('    built: false\n', ''));
    expect(plannedHouse(h)).toBe(h);
    expect(builtOnly(h)).toBe(h);
    expect(statesOf(h)).toEqual([h]);
  });

  test('outer walls that go take their footprint with them, when the file gives none', () => {
    const text = PLANNED_HOUSE.replace('  footprint: [0, 0, 8, 5]\n', '').replace('members: [w-x1, w-x2, w-x3,', 'members: [').replace('replaces: [', 'replaces: [w-x1, w-x2, w-x3, ');
    const h = load(text), box = (s: House) => s.site.footprint;
    expect(box(plannedHouse(h))![2]).toBeLessThan(8.5);
    expect(box(builtOnly(h))![2]).toBeGreaterThan(11.5);
  });
});

test('a saved dimension between things that are not there goes with them', () => {
  const text = swap('    height: 2.5\n', `    height: 2.5
    dimensions:
      linked:
        - {id: d1, a: {room: living, side: w}, b: {room: living, side: e}, offset: 0.5}
        - {id: d2, a: {wall: w-x1, face: n}, b: {wall: w-x3, face: s}, offset: 0.5}
        - {id: d3, a: {opening: o-old, edge: start}, b: {wall: w-east, end: start}, offset: 0.5}
        - {id: d4, a: {wall: w-south, face: n}, b: {wall: w-north, face: s}, offset: 0.5}
`), ids = (h: House) => h.floors[0]!.dimensions!.linked!.map((d) => d.id);
  expect(ids(builtOnly(load(text)))).toEqual(['d1', 'd3', 'd4']);
  expect(ids(plannedHouse(load(text)))).toEqual(['d2', 'd4']);
});

describe('names', () => {
  const rule = (text: string) => checkRules(load(text)).list.filter((v) => v.rule === 'part-member');

  test('a thing two parts replace is out as soon as one of them is in', () => {
    const text = `${PLANNED_HOUSE}  - {id: tidy, name: Tidy garden, members: [], replaces: [old_shed]}\n`;
    expect(things(builtOnly(load(text))).garden).toEqual([]);
    expect(things(builtOnly(load(text))).rooms).toEqual(TODAY.rooms);
    expect(things(plannedHouse(load(text))).garden).toEqual([]);
    expect(rule(text)).toEqual([]);
  });

  test('a member of one part that another replaces: replaced wins where both are in', () => {
    const text = `${PLANNED_HOUSE}  - {id: later, name: Later, built: false, members: [], replaces: [island]}\n`, h = load(text);
    expect(things(houseWith(h, (p) => p.id === 'garden-room')).furniture).toEqual(['sofa', 'island']);
    expect(things(plannedHouse(h)).furniture).toEqual(['sofa']);
  });

  test('both a member and replaced in one part: it counts as a member, and the check says so', () => {
    const text = swap('replaces: [o-old,', 'replaces: [island, o-old,');
    expect(things(plannedHouse(load(text)))).toEqual(AS_PLANNED);
    expect(rule(text)).toHaveLength(1);
    expect(rule(text)[0]!.ids).toEqual(['island']);
  });

  test('a name that points at nothing is told of, with the list it stands in', () => {
    const text = swap('replaces: [o-old,', 'replaces: [no-such-thing, o-old,');
    const [v] = rule(text);
    expect(v!.ids).toEqual(['no-such-thing']);
    expect(v!.text).toContain('replaces');
    expect(things(plannedHouse(load(text)))).toEqual(AS_PLANNED);
  });
});

describe('the ops', () => {
  const bare = PLANNED_HOUSE.replace(/\n {4}replaces:.*/, '');

  test('part.add and part.set take replaces, and put things in and take them out', () => {
    const made = stage([{ op: 'part.add', name: 'Tidy', built: false, replaces: ['old_shed', 'ground.walls[4]'] }], bare);
    expect(partsOf(made.raw())[1]).toMatchObject({ id: 'tidy', members: [], replaces: ['old_shed', 'w-inner'], built: false });
    const more = stage([{ op: 'part.set', id: 'tidy', add_replaces: ['o-old'], remove_replaces: ['ground.walls[4]'] }], made.toString());
    expect(partsOf(more.raw())[1]!.replaces).toEqual(['old_shed', 'o-old']);
    const cleared = stage([{ op: 'part.set', id: 'tidy', replaces: [] }], more.toString());
    expect(partsOf(cleared.raw())[1]!.replaces).toBeUndefined();
    expect(cleared.toString()).not.toContain('replaces');
  });

  test('refused: a name of nothing, and a thing that would be in both lists', () => {
    expect(() => stage([{ op: 'part.set', id: 'garden-room', add_replaces: ['nothing-here'] }])).toThrow(/names nothing/);
    expect(() => stage([{ op: 'part.set', id: 'garden-room', add_replaces: ['island'] }])).toThrow(/both/);
    expect(() => stage([{ op: 'part.set', id: 'garden-room', add: ['old_shed'] }])).toThrow(/both/);
  });

  test('a doorway goes where the window it replaces is; two openings that are no such pair are refused', () => {
    // the window is replaced: a door over it is accepted, in the planned part or before it is put there
    const text = PLANNED_HOUSE.replace(', {id: o-new, type: door, offset: 1.6, width: 1, name: Garden room door}', '').replace('o-new, ', '');
    const door = { op: 'opening.add', wall: 'w-east', kind: 'door', from_start: 1.6, width: 1 };
    expect(stage([door], text).raw().floors[0].walls[1].openings).toHaveLength(2);
    // without `replaces`, the same door is refused, as always
    expect(() => stage([door], text.replace('[o-old, ', '['))).toThrow(/overlap/i);
    // a pair moves and grows freely; another opening is still in the way
    expect(() => stage([{ op: 'opening.set', opening: 'o-new', width: 1.3 }])).not.toThrow();
    expect(() => stage([{ op: 'opening.add', wall: 'w-east', kind: 'window', from_start: 3, width: 0.7 }, { op: 'opening.move', opening: 'o-new', from_start: 2.5 }])).toThrow(/overlap/i);
    expect(() => stage([{ op: 'opening.add', wall: 'w-east', kind: 'window', from_start: 3, width: 0.7 }, { op: 'opening.move', opening: 'o-old', from_start: 2.0 }])).toThrow(/overlap/i);
  });

  test('a renamed or moved wall list keeps the names', () => {
    const doc = stage([{ op: 'wall.delete', wall: 'ground.walls[7]' }]);
    expect(things(plannedHouse(doc.house())).walls).not.toContain('walls[4]');
  });
});

describe('what is made of the house', () => {
  test('the builds: today\'s house for the viewer, the planned one in the editor', async () => {
    const h = load();
    const today = await build(h, { readFile: none, lenient: true, now: NOW }), planned = await build(h, { readFile: none, lenient: true, now: NOW, planned: true });
    expect(uids(today.nodes)).toEqual(expect.arrayContaining(['old_cupboard', 'old_shed']));
    expect(uids(today.nodes)).not.toContain('island');
    expect(uids(planned.nodes)).toContain('island');
    expect(uids(planned.nodes)).not.toContain('old_cupboard');
    expect(uids(planned.nodes)).not.toContain('old_shed');
    expect(JSON.stringify(today.twin)).not.toContain('Garden room');
  });

  test('today\'s build is the build of a file without the planned things, and the planned one of a file with only them', async () => {
    const opts = { readFile: none, lenient: true, now: NOW };
    const drop = (ids: string[], text: string) => stageCommands(text, ids.map((id) => ({ op: /^w-/.test(id) ? 'wall.delete' : /^o-/.test(id) ? 'opening.delete' : /^r-/.test(id) ? 'room.delete' : 'item.delete',
      ...(/^w-/.test(id) ? { wall: id } : /^o-/.test(id) ? { opening: id } : /^r-/.test(id) ? { room: id } : { id }) })) as any).document;
    const free = PLANNED_HOUSE.slice(0, PLANNED_HOUSE.indexOf('house_parts:'));
    const size = async (h: House, planned = false) => { const s = (await build(h, { ...opts, planned })).stats; return [s.objects, s.triangles]; };
    const [p] = partsOf(HouseDocument.parse(PLANNED_HOUSE).raw());
    // the two rooms of one place and the pair of openings are only allowed together while the part says so: delete in that order
    expect(await size(load())).toEqual(await size(drop(p!.members, free).house()));
    expect(await size(forOthers(load(), true))).toEqual(await size(drop(p!.replaces!, free).house()));
  });

  test('the drawings, by default and with planned parts', () => {
    const h = load(), svg = (planned: boolean) => drawingSvg(h, { planned }).svg;
    expect(svg(false)).toContain('Living room');
    expect(svg(false)).not.toContain('Open kitchen');
    expect(svg(true)).toContain('Open kitchen');
    expect(svg(true)).not.toContain('Living room');
  });

  test('figures count one state', () => {
    const h = load(), raw = HouseDocument.parse(PLANNED_HOUSE).raw();
    const rooms = (s: House) => areaTotals(s).flatMap((t) => t.rooms.map((r) => r.key ?? r.name));
    expect(rooms(plannedHouse(h))).toHaveLength(2);
    expect(rooms(builtOnly(h))).toHaveLength(2);
    expect(quantities(raw, plannedHouse(h)).rooms.map((r: any) => r.label ?? r.room)).not.toContain('Living room');
    // a schedule's rows and marks follow the file, not the shorter lists of the state
    const s = JSON.stringify(roomsSchedule(raw, plannedHouse(h)).rows);
    expect(s).toContain('Garden room');
    expect(s).not.toContain('Living room');
    const doors = JSON.stringify(openingsSchedule(raw, plannedHouse(h)).rows);
    expect(doors).toContain('o-new');
    expect(doors).not.toContain('o-inner');
    expect(JSON.stringify(openingsSchedule(raw, builtOnly(h)).rows)).toContain('o-inner');
  });
});

describe('each check judges one state at a time', () => {
  const report = async (text: string) => reportOf(loadHouse(text, { lenient: true }), mkdtempSync(join(tmpdir(), 'hs-935-')), '');
  const codes = async (text: string) => (await report(text)).issues.filter((i) => /overlap|same|cross|duplicate|room/i.test(i.code)).map((i) => i.code);

  test('rules, health and the tour have nothing to say of the two states', async () => {
    const over = (text: string) => checkRules(load(text)).list.map((v) => v.rule).filter((r) => /overlap|room|part/.test(r));
    expect(over(PLANNED_HOUSE)).toEqual([]);
    expect(await codes(PLANNED_HOUSE)).toEqual([]);
    const tour = inspectHouse(load());
    expect(tour.findings.filter((f) => f.ids.includes('old_cupboard') && f.ids.includes('island'))).toEqual([]);
    // the same house without `replaces`: the two states are on top of each other, and it is told of
    const both = PLANNED_HOUSE.replace(/\n {4}replaces:.*/, '');
    expect(over(both)).toEqual(expect.arrayContaining(['opening-overlap', 'room-overlap']));
    expect((await codes(both)).length).toBeGreaterThan(0);
  });

  test('two openings that are not such a pair are still told of, in either state', () => {
    const rules = (text: string) => checkRules(load(text)).list.filter((v) => v.rule === 'opening-overlap').length;
    const west = '{id: o-west, type: window, offset: 1}';
    expect(rules(swap(west, `${west}, {id: o-w2, type: window, offset: 1.4}`))).toBe(1);       // in both: said once
    const x = '{id: o-x, type: window, offset: 1}';
    expect(rules(swap(x, `${x}, {id: o-x2, type: window, offset: 1.4}`))).toBe(1);             // in the planned house only
    const inner = '{id: o-inner, type: door, offset: 2, name: Inner door}';
    expect(rules(swap(inner, `${inner}, {id: o-i2, type: window, offset: 2.4}`))).toBe(1);     // in today's only
  });

  test('a door is widened among what is in the house with it', () => {
    const r = checkWidenDoor(PLANNED_HOUSE, { opening: 'o-new', width: 1.2 });
    expect(r.feasible).toBe(true);
    expect(r.verified).toBe(true);
    expect(checkWidenDoor(PLANNED_HOUSE, { opening: 'o-old', width: 1.6 }).feasible).toBe(true);
  });
});

describe('the editor shows one of the two', () => {
  const doc = HouseDocument.parse(PLANNED_HOUSE), raw = doc.raw(), h = doc.house();
  const shown = () => { const s = new ObjectStates(); s.clear(raw); return s; };

  test('the planned house first; not shown, today\'s; built, no choice', () => {
    const s = shown();
    expect(s.switching).toEqual(['garden-room']);
    expect(things(s.shown(h))).toEqual(AS_PLANNED);
    expect(s.hidden).toBe(0);
    const v = s.version;
    expect(s.showPart('garden-room', false)).toBe(true);
    expect(s.version).toBeGreaterThan(v);
    expect(things(s.shown(h))).toEqual(TODAY);
    expect(s.off).toEqual(['garden-room']);
    s.sync(stage([{ op: 'part.set', id: 'garden-room', built: true }]).raw(), raw);
    expect(s.switching).toEqual([]);
    expect(s.off).toEqual([]);
    expect(s.out('ground.walls[4]')).toBe(true);
  });

  test('what is out is not there to pick, by its place, its uid, or with its wall; and it says why', () => {
    const s = shown();
    for (const r of ['ground.walls[1].openings[0]', 'ground.walls[4]', 'ground.walls[4].openings[0]', 'old_shed']) expect(s.hides(r)).toBe(true);
    for (const r of ['ground.walls[1]', 'ground.walls[1].openings[1]', 'sofa', 'island']) expect(s.hides(r)).toBe(false);
    expect(s.outBy('old_shed')).toMatchObject({ replaced: true, part: { id: 'garden-room' } });
    s.showPart('garden-room', false);
    expect(s.hides('old_shed')).toBe(false);
    expect(s.outBy('island')).toMatchObject({ replaced: false, part: { id: 'garden-room' } });
    expect(s.refs).toEqual([]);                       // not hidden things: a picture is made of today's house by itself
  });

  test('the plan offers only the walls and openings that are in, and only those stand in the way', () => {
    const s = shown(), scene = () => planScene(raw, null, 0, (src) => s.out(src));
    const seen = () => [scene().walls.map((w) => w.index), scene().openings.filter((o) => o.wall === 'ground.walls[1]').map((o) => o.index)];
    expect(seen()).toEqual([[0, 1, 2, 3, 5, 6, 7], [1]]);
    const pieces = solidWalls(raw, 0, (src) => s.out(src)).length;
    s.showPart('garden-room', false);
    expect(seen()).toEqual([[0, 1, 2, 3, 4], [0]]);
    expect(solidWalls(raw, 0, (src) => s.out(src)).length).toBeLessThan(pieces);
  });

  test('hidden things and an isolated house come on top, and showing all leaves the state alone', () => {
    const s = shown();
    s.hidePaths(raw, [['floors', 0, 'furniture', 0]]);
    s.showPart('garden-room', false);
    expect(things(s.shown(h)).furniture).toEqual(['old_cupboard']);
    s.showAll();
    expect(things(s.shown(h))).toEqual(TODAY);
  });

  test('a house whose parts replace nothing is shown as it is', () => {
    const d = HouseDocument.parse(PLANNED_HOUSE.replace(/\n {4}replaces:.*/, '')), s = new ObjectStates(), house = d.house();
    s.clear(d.raw());
    expect(s.switching).toEqual([]);
    expect(s.shown(house)).toBe(house);
    expect(s.showPart('garden-room', false) && s.shown(house)).toBe(house);
  });
});

test('the command line: drawing and drawing --planned are the two houses', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hs-935-')), file = join(dir, 'house.yaml');
  writeFileSync(file, PLANNED_HOUSE);
  const draw = (out: string, ...a: string[]) => {
    expect(Bun.spawnSync([process.execPath, join(import.meta.dir, '../src/cli/main.ts'), 'drawing', file, '--out', join(dir, out), '--date', '2026-01-01', ...a]).exitCode).toBe(0);
    return readFileSync(join(dir, out), 'utf8');
  };
  const [today, planned] = [draw('a.svg'), draw('b.svg', '--planned')];
  expect([today.includes('Living room'), today.includes('Garden room')]).toEqual([true, false]);
  expect([planned.includes('Living room'), planned.includes('Garden room')]).toEqual([false, true]);
});

test('a merge and a whole-house change carry what a part replaces', () => {
  const without = PLANNED_HOUSE.replace(/\n {4}replaces:.*/, '');
  for (const [from, to] of [[without, PLANNED_HOUSE], [PLANNED_HOUSE, without]] as const) {
    const batch = houseToBatch(from, to);
    expect(batch.uncovered).toEqual([]);
    expect(partsOf(stage(batch.batches.flat(), from).raw())[0]!.replaces ?? []).toEqual(partsOf(HouseDocument.parse(to).raw())[0]!.replaces ?? []);
  }
});

test('the agent guide\'s batch: replace the old window, then draw the doorway over it', () => {
  const bare = PLANNED_HOUSE.slice(0, PLANNED_HOUSE.indexOf('house_parts:')).replace(', {id: o-new, type: door, offset: 1.6, width: 1, name: Garden room door}', '');
  const door = { op: 'opening.add', wall: 'w-east', kind: 'door', from_start: 1.6, width: 1 };
  expect(() => stage([door], bare)).toThrow(/overlap/i);
  const doc = stage([{ op: 'part.add', id: 'extension', name: 'Extension', built: false, members: ['w-x1', 'w-x2', 'w-x3', 'r-garden'], replaces: ['o-old'] }, door,
    { op: 'part.set', id: 'extension', add: ['ground.walls[1].openings[1]'] }], bare), h = doc.house();
  const kinds = (x: House) => x.floors[0]!.walls.find((w) => w.src === 'ground.walls[1]')!.ops.map((o) => o.kind);
  expect([kinds(builtOnly(h)), kinds(plannedHouse(h))]).toEqual([['window'], ['door']]);
  expect(checkRules(h).list.filter((v) => v.rule === 'opening-overlap')).toEqual([]);
});

test('too little wall between a new doorway and the window it replaces is not told of; between two that stand at the same time it is (#938)', () => {
  const close = swap('o-new, type: door, offset: 1.6, width: 1,', 'o-new, type: door, offset: 2.95, width: 1,');
  const told = (text: string) => { const doc = HouseDocument.parse(text); return checkRules(doc.house(), [], doc).list.filter((v) => v.rule === 'opening-clearance' && v.floor === 'ground').map((v) => v.text); };
  expect(told(close)).toEqual([]);
  expect(told(close.replace('replaces: [o-old, ', 'replaces: ['))).toHaveLength(1);
});

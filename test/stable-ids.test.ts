// D5 (#206): durable ids for walls, openings and rooms. Edits stamp them; a legacy file builds the same
// until edited; reorder, split, undo and reopening resolve to the same target or report ambiguity.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stageCommands } from '../src/app/commands.ts';
import { History } from '../src/app/history.ts';
import { Editor } from '../src/app/editor.ts';
import type { Viewport } from '../src/app/viewport.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize, loadHouse } from '../src/core/index.ts';
import { editorTargets, resolveRef } from '../src/core/references.ts';
import { ensureStableId, findStable, positionalRef, resolvePositional, stableIds } from '../src/core/stable-ids.ts';
import { build, writeHouseGlb } from '../src/build.ts';
import { modelFromHouse } from '../src/core/home-graph-model.ts';
import { buildGraph } from '../src/core/home-graph.ts';

const fixture = join(import.meta.dir, 'fixtures/editor/house.yaml');
const source = readFileSync(fixture, 'utf8');
const GEN = /^[wor]-[0-9a-z]{6}$/;
const raw = (t: string) => HouseDocument.parse(t).raw();
const stage = (cmds: unknown[], text = source) => stageCommands(text, cmds as any);
const text = (cmds: unknown[], t = source) => stage(cmds, t).document.toString();

const house = `house: Ids
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], openings: [{type: window, offset: 1, width: 1}, {type: door, offset: 5, width: 0.9, door: {entity: binary_sensor.back}}]}
      - {from: [8, 0], to: [8, 5]}
      - {from: [8, 5], to: [0, 5], openings: [{type: window, offset: 2, width: 1.2}]}
      - {from: [0, 5], to: [0, 0]}
    rooms:
      - {key: hall, rects: [[0, 0, 8, 5]], area: hall}
`;

const hash = async (t: string) => {
  const r = await build(normalize(raw(t)), { readFile: async () => { throw new Error('no files'); }, now: new Date(0), lenient: true });
  return createHash('sha1').update(writeHouseGlb(r)).update(JSON.stringify(r.twin)).digest('hex');
};

test('ids are never part of the build: a stamped house builds byte-identically to the legacy one', async () => {
  const d = HouseDocument.parse(house);
  ensureStableId(d, 'wall', ['floors', 0, 'walls', 0]);
  ensureStableId(d, 'wall', ['floors', 0, 'walls', 2]);
  ensureStableId(d, 'opening', ['floors', 0, 'walls', 0, 'openings', 1]);
  ensureStableId(d, 'room', ['floors', 0, 'rooms', 0]);
  expect(d.toString()).not.toBe(house);
  expect(normalize(d.raw())).toEqual(normalize(raw(house)));
  expect(await hash(d.toString())).toBe(await hash(house));
});

test('reopening a legacy house: nothing gets an id until it is edited, then only the edited target', () => {
  expect(stableIds(raw(source)).size).toBe(0);
  const out = stage([{ op: 'wall.set', wall: 'main.walls[1]', material: 'brick' }]);
  const ws = out.document.raw().floors[0].walls;
  expect(ws.map((w: any) => w.id !== undefined)).toEqual([false, true, false, false]);
  expect(ws[1].id).toMatch(GEN);
  expect(out.changes[0]).toMatchObject({ op: 'wall.set', id: 'main.walls[1]', stable: ws[1].id });
  // the rest of the file is the bytes it was
  expect(out.document.toString().replace(/, material: brick, id: w-[0-9a-z]{6}/, '')).toBe(source);
  // a short-form wall stays short and gets none
  const short = source.replace('- {from: [6, 0], to: [6, 4]}', '- [6, 0, 6, 4]');
  expect(stage([{ op: 'wall.move', wall: 'main.walls[1]', by: [0.1, 0] }], short).document.raw().floors[0].walls[1]).toEqual([6.1, 0, 6.1, 4]);
});

test('ops stamp what they create and change; ids resolve without --expect', () => {
  const t = text([
    { op: 'opening.add', wall: 'main.walls[0]', kind: 'window', centre: 2, as: 'win' },
    { op: 'room.set', room: 'studio', name: 'Shop' },
  ]);
  const r = raw(t);
  const oid = r.floors[0].walls[0].openings[0].id, rid = r.floors[0].rooms[0].id;
  expect([oid, rid].every((x) => GEN.test(x))).toBe(true);
  // explicit (CLI) mode refuses derived positions but takes durable ids
  const strict = (cmds: unknown[]) => stageCommands(t, cmds as any, true);
  expect(() => strict([{ op: 'opening.move', opening: 'main.walls[0].openings[0]', centre: 3 }])).toThrow('--expect');
  expect(strict([{ op: 'opening.move', opening: oid, centre: 3 }]).document.raw().floors[0].walls[0].openings[0].offset).toBe(2.4);
  expect(strict([{ op: 'room.rename', room: rid, name: 'Garage' }]).document.raw().floors[0].rooms[0].name).toBe('Garage');
});

test('reorder: durable ids keep their targets; a legacy positional ref follows its content or reports ambiguity', () => {
  const t = text([{ op: 'wall.set', wall: 'main.walls[2]', material: 'brick' }, { op: 'opening.set', opening: 'main.walls[0].openings[0]', width: 1.1 }], house);
  const r0 = raw(t), wid = r0.floors[0].walls[2].id, oid = r0.floors[0].walls[0].openings[0].id;
  const legacy = positionalRef(r0, 'wall', ['floors', 0, 'walls', 1]);      // walls[1] has no id
  // someone reverses the walls in a text editor
  const d = HouseDocument.parse(t);
  d.set(['floors', 0, 'walls'], [...d.raw().floors[0].walls].reverse());
  const r1 = d.raw();
  expect(findStable(r1, wid)?.path).toEqual(['floors', 0, 'walls', 1]);
  expect(findStable(r1, oid)?.path).toEqual(['floors', 0, 'walls', 3, 'openings', 0]);
  expect(resolvePositional(r1, legacy)).toEqual(['floors', 0, 'walls', 2]);
  // commands land on the same wall, not on what took its slot
  const moved = stageCommands(d.toString(), [{ op: 'wall.set', wall: wid, thickness: 0.2 }] as any).document.raw().floors[0].walls;
  expect(moved[1]).toMatchObject({ id: wid, material: 'brick', thickness: 0.2 });
  // EditorRef: by id, by fingerprint after the revision changed, never by a reused slot
  const target = editorTargets(HouseDocument.parse(t), 'r0').find((x) => x.ref.kind === 'wall' && x.ref.index === 2)!;
  expect(resolveRef(d, target.ref, 'r1')).toEqual(['floors', 0, 'walls', 1]);
  expect(resolveRef(d, { kind: 'wall', floor: 'main', index: 1, revision: 'r0', fp: legacy.fp }, 'r1')).toEqual(['floors', 0, 'walls', 2]);
  expect(() => resolveRef(d, { kind: 'wall', floor: 'main', index: 1, revision: 'r0' }, 'r1')).toThrow('stale');
  // two walls that look the same: ambiguous, not the first
  const twin = HouseDocument.parse(house.replace('- {from: [0, 5], to: [0, 0]}', '- {from: [8, 0], to: [8, 5]}'));
  const ref = positionalRef(twin.raw(), 'wall', ['floors', 0, 'walls', 1]);
  twin.remove(['floors', 0, 'walls', 0]);
  expect(() => resolvePositional(twin.raw(), ref)).toThrow('ambiguous');
  // a changed target is gone, not retargeted
  const gone = HouseDocument.parse(house);
  const g = positionalRef(gone.raw(), 'wall', ['floors', 0, 'walls', 3]);
  gone.set(['floors', 0, 'walls', 3, 'to'], [0, 1]);
  expect(() => resolvePositional(gone.raw(), g)).toThrow('changed or is gone');
});

test('a copy-pasted id is ambiguous everywhere: commands, refs, selection', () => {
  const t = text([{ op: 'wall.set', wall: 'main.walls[1]', material: 'brick' }, { op: 'room.set', room: 'hall', name: 'Hall' }], house);
  const r = raw(t), wid = r.floors[0].walls[1].id, rid = r.floors[0].rooms[0].id;
  const dup = t.replace('- {from: [0, 5], to: [0, 0]}', `- {from: [0, 5], to: [0, 0], id: ${wid}}`);
  expect(() => stage([{ op: 'wall.set', wall: wid, thickness: 0.3 }], dup)).toThrow('more than one wall');
  expect(() => resolveRef(HouseDocument.parse(dup), { kind: 'wall', floor: 'main', index: 1, revision: 'x', id: wid }, 'y')).toThrow('ambiguous');
  // a room key that is another room's id
  const keyClash = t.replace("rooms:\n", `rooms:\n      - {key: ${rid}, rects: [[9, 0, 10, 1]]}\n`);
  expect(() => stage([{ op: 'room.rename', room: rid, name: 'X' }], keyClash)).toThrow('ambiguous');
  // two openings with one id
  const o = text([{ op: 'opening.set', opening: 'main.walls[0].openings[0]', width: 1.1 }], house);
  const oid = raw(o).floors[0].walls[0].openings[0].id;
  const dupO = o.replace('{type: window, offset: 2, width: 1.2}', `{type: window, offset: 2, width: 1.2, id: ${oid}}`);
  expect(() => stage([{ op: 'opening.move', opening: oid, centre: 3 }], dupO)).toThrow('ambiguous');
});

test('wall.split: the wall keeps its id and place, the new wall is appended, openings keep their ids', () => {
  const out = stage([{ op: 'wall.split', wall: 'main.walls[0]', at: 3, as: 'rest' }, { op: 'wall.set', wall: '@rest', material: 'brick' }], house);
  const ws = out.document.raw().floors[0].walls;
  expect(ws).toHaveLength(5);
  expect(ws[0]).toMatchObject({ from: [0, 0], to: [3, 0] });
  expect(ws[0].openings).toHaveLength(1);
  expect(ws[4]).toMatchObject({ from: [3, 0], to: [8, 0], material: 'brick' });
  expect(ws[4].openings[0]).toMatchObject({ type: 'door', offset: 2 });
  const c = out.changes[0] as any;
  expect(c).toMatchObject({ op: 'wall.split', id: 'main.walls[0]', stable: ws[0].id, new: 'main.walls[4]', new_stable: ws[4].id, moved: [ws[4].openings[0].id] });
  // the moved door kept its generated name: its HA contact goes by it
  expect(ws[4].openings[0].door.name).toBe('Door main 1.2');
  expect(out.changes[1]).toMatchObject({ op: 'door.pin', id: 'main.walls[4].openings[0]', name: 'Door main 1.2' });
  // the other walls did not move: legacy positions on them still hold
  expect(ws.slice(1, 4)).toEqual(raw(house).floors[0].walls.slice(1, 4));
  // an opening id taken before the split resolves to the moved door
  const before = raw(text([{ op: 'opening.set', opening: 'main.walls[0].openings[1]', door: { swing: 90 } }], house)).floors[0].walls[0].openings[1].id;
  const after = stage([{ op: 'opening.set', opening: 'main.walls[0].openings[1]', door: { swing: 90 } }, { op: 'wall.split', wall: 'main.walls[0]', at: 3 }], house).document.raw();
  expect(findStable(after, before)?.path).toEqual(['floors', 0, 'walls', 4, 'openings', 0]);
  // across an opening, or out of the wall: refused
  expect(() => stage([{ op: 'wall.split', wall: 'main.walls[0]', at: 1.5 }], house)).toThrow('is in the way');
  expect(() => stage([{ op: 'wall.split', wall: 'main.walls[0]', at: 8 }], house)).toThrow('5 cm');
  expect(stage([{ op: 'wall.split', wall: 'main.walls[1]', point: [8.1, 2] }], house).document.raw().floors[0].walls[1].to).toEqual([8, 2]);
});

function editor(t: string) {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
  try {
    const ed = new Editor({ el: { appendChild() {} }, clearModel() {}, reframe() {} } as unknown as Viewport);
    ed.drawSelection = ed.rebuild = () => {};
    ed.load(t, null);
    return ed;
  } finally {
    if (prev) Object.defineProperty(globalThis, 'document', prev);
    else Reflect.deleteProperty(globalThis, 'document');
  }
}

test('undo and redo: a selected wall or opening with an id follows it; without one a reused slot is never selected', () => {
  const t = text([{ op: 'wall.set', wall: 'main.walls[0]', material: 'brick' }, { op: 'opening.set', opening: 'main.walls[2].openings[0]', width: 1 }], house);
  const ed = editor(t);
  ed.select(ed.selectionFrom({ src: 'main.walls[0]' }));
  const wid = raw(t).floors[0].walls[0].id;
  ed.edit((d) => d.set(['floors', 0, 'walls'], [...d.raw().floors[0].walls].reverse()));
  expect(ed.selection).toMatchObject({ kind: 'wall', path: ['floors', 0, 'walls', 3], src: 'main.walls[3]' });
  ed.undo();
  expect(ed.selection).toMatchObject({ path: ['floors', 0, 'walls', 0], src: 'main.walls[0]' });
  ed.redo();
  expect(ed.doc!.get([...ed.selection!.path, 'id'])).toBe(wid);
  // an opening: delete the wall before its wall, undo
  ed.select(ed.openingSel('main.walls[1]', 0));                         // reversed: walls[2] is now walls[1]
  ed.edit((d) => d.remove(['floors', 0, 'walls', 0]));
  expect(ed.selection).toMatchObject({ kind: 'opening', wall: 'main.walls[0]', index: 0 });
  ed.undo();
  expect(ed.selection).toMatchObject({ wall: 'main.walls[1]', index: 0 });
  // deleting it ends the selection
  ed.edit((d) => d.remove(['floors', 0, 'walls', 1, 'openings']));
  expect(ed.selection).toBeNull();
  // History as text: undo restores the bytes, and the ids with them
  const h = new History();
  const edited = text([{ op: 'wall.split', wall: wid, at: 2 }], t);
  h.push(t);
  expect(h.undo(edited)).toBe(t);
});

let dir: string, env: Record<string, string | undefined>;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'ids-')); env = { ...process.env, HOME_STUDIO_CACHE: join(dir, 'cache') }; });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const hs = (args: string[], stdin?: string) => {
  const p = Bun.spawnSync([process.execPath, join(import.meta.dir, '../src/cli/main.ts'), ...args], { env, stdin: stdin ? Buffer.from(stdin) : undefined });
  return JSON.parse(p.stdout.toString() || '{}');
};

test('inspect --since: deleting a wall renames the later walls instead of changing them; ids key the rows', () => {
  const file = join(dir, 'house.yaml');
  writeFileSync(file, house);
  const base = hs(['inspect', file]).revision;
  const del = hs(['edit', file, '--write', '--expect', base], JSON.stringify([{ op: 'wall.delete', wall: 'main.walls[1]' }]));
  const d = hs(['inspect', file, '--since', base]).result;
  // two walls and an opening moved up one place; the hall changed, as its floor now reaches where the wall stood (#712)
  expect(d.counts).toEqual({ added: 0, changed: 1, removed: 1, renamed: 3 });
  expect(d.removed[0]).toMatchObject({ kind: 'wall', id: 'main.walls[1]' });
  expect(d.renamed.map((r: any) => [r.from, r.id])).toContainEqual(['main.walls[2]', 'main.walls[1]']);
  // an edit that stamps an id is a rename of that wall, plus its real change
  const set = hs(['edit', file, '--write', '--expect', del.revision], JSON.stringify([{ op: 'wall.set', wall: 'main.walls[1]', material: 'brick' }]));
  const wid = raw(readFileSync(file, 'utf8')).floors[0].walls[1].id;
  const s = hs(['inspect', file, '--since', del.revision]).result;
  expect(s.counts).toMatchObject({ added: 1, removed: 1, changed: 0 });
  expect(s.added[0]).toMatchObject({ id: wid, kind: 'wall' });
  expect(s.renamed.map((r: any) => r.id)).toEqual([`${wid}.openings[0]`]);
  // rows list the durable id and keep the position as src; --id takes either
  const rows = hs(['inspect', file, '--kind', 'wall', '--fields', 'id,src']).result;
  expect(rows[1]).toEqual({ id: wid, src: 'main.walls[1]' });
  expect(hs(['inspect', file, '--id', 'main.walls[1]', '--fields', 'id']).result).toEqual([{ id: wid }]);
  // after the stamp, reordering the walls is a pure rename
  const d2 = HouseDocument.parse(readFileSync(file, 'utf8'));
  d2.set(['floors', 0, 'walls'], [...d2.raw().floors[0].walls].reverse());
  writeFileSync(file, d2.toString());
  const r = hs(['inspect', file, '--since', set.revision]).result;
  expect(r.counts).toMatchObject({ added: 0, changed: 0, removed: 0 });
  expect(r.renamed.find((x: any) => x.id === wid)).toBeUndefined();               // the wall with an id did not move as far as refs go
  expect(r.rooms).toEqual([]);
});

test('home graph: opening ids survive a wall reorder; a link to an old position is reported, never moved', () => {
  const t = text([{ op: 'opening.set', opening: 'main.walls[0].openings[1]', door: { swing: 90 } }], house);
  const oid = raw(t).floors[0].walls[0].openings[1].id;
  const ids = (s: string) => { const l = loadHouse(s, { lenient: true }); return modelFromHouse(l.house, l.document.raw(), 'r').nodes.filter((n) => n.kind === 'opening'); };
  const before = ids(t);
  expect(before.find((n) => n.id === `main.${oid}`)).toMatchObject({ src: 'main.walls[0].openings[1]', entities: [{ entity: 'binary_sensor.back' }] });
  const d = HouseDocument.parse(t);
  d.set(['floors', 0, 'walls'], [...d.raw().floors[0].walls].reverse());
  const after = ids(d.toString());
  expect(after.find((n) => n.id === `main.${oid}`)).toMatchObject({ src: 'main.walls[3].openings[1]' });
  // legacy positional opening ids are unchanged for a house without ids
  expect(ids(house).map((n) => n.id)).toEqual(['main.walls[0].openings[0]', 'main.walls[0].openings[1]', 'main.walls[2].openings[0]']);
  const l = loadHouse(d.toString(), { lenient: true });
  const g = buildGraph(modelFromHouse(l.house, l.document.raw(), 'r'), [], { links: [{ from: 'main.walls[3].openings[1]', entity: 'binary_sensor.x' }] as any });
  expect(g.warnings.join('\n')).toContain(`not applied: that position is now main.${oid}`);
});

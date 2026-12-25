// #641: a building placed from another house file keeps a link to it (buildings: [{name, source}]), and
// building.refresh brings that file's later changes in.
import { describe, expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { loadHouse } from '../src/core/index.ts';
import { HouseDocument } from '../src/core/document.ts';
import { makeHouse } from '../src/core/templates.ts';
import { textHash } from '../src/core/ops/building-import.ts';
import { stripAnyLinks, stripLinks } from '../src/io/project-format.ts';

const HOST = makeHouse('villa');
const SRC = makeHouse('cottage');
const stage = (text: string, cmds: unknown[]) => stageCommands(text, cmds as any);
const place = (more: Record<string, unknown> = {}) => stage(HOST, [{ op: 'building.import', text: SRC, file: 'parts/cottage.yaml', name: 'Guest', at: [40, 0], ...more }]);
const floorOf = (raw: any) => raw.floors.find((f: any) => f.building === 'Guest');
const entryOf = (raw: any) => raw.buildings.find((e: any) => e.name === 'Guest');
const wallById = (raw: any, id: string) => floorOf(raw).walls.find((w: any) => w.id === id);
/** the cottage with its bedroom split: a new wall and a new room, Nook */
const EDITED = SRC
  .replace('{key: bedroom, name: Bedroom, rects: [[0, 4.3, 2.5, 7.2]], floor: wood_floor}', '{key: bedroom, name: Bedroom, rects: [[1.5, 4.3, 2.5, 7.2]], floor: wood_floor}\n      - {key: nook, name: Nook, rects: [[0, 4.3, 1.5, 7.2]]}')
  .replace('- {id: g-div-n1, from: [2.5, 4.3], to: [2.5, 7.2]}', '- {id: g-div-n1, from: [2.5, 4.3], to: [2.5, 7.2]}\n      - {id: g-div-n0, from: [1.5, 4.3], to: [1.5, 7.2]}');

describe('a building placed from a file keeps a link to it (#641)', () => {
  test('building.import with file records the relative path, the hash and every id', () => {
    const r = place();
    const raw = r.document.raw();
    const s = entryOf(raw).source;
    expect(s.file).toBe('parts/cottage.yaml');
    expect(s.hash).toBe(textHash(SRC));
    expect(s.building).toBeUndefined();
    // all imported ids, kept ones too: the floor, walls, openings, rooms
    const fl = floorOf(raw);
    expect(s.ids.ground).toBe(fl.id);
    for (const id of ['g-s', 'g-s-door1', 'living']) expect(typeof s.ids[id]).toBe('string');
    expect(fl.walls.map((w: any) => w.id)).toContain(s.ids['g-s']);
    expect((r.changes[0] as any).source.file).toBe('parts/cottage.yaml');
    // a template or a text without file has no link
    expect(stage(HOST, [{ op: 'building.import', text: SRC, name: 'Guest', at: [40, 0] }]).document.raw().buildings).toBeUndefined();
  });

  test('absolute and home paths are refused', () => {
    for (const file of ['/Users/x/cottage.yaml', '~/cottage.yaml', 'C:\\houses\\cottage.yaml', '//server/share/c.yaml'])
      expect(() => place({ file })).toThrow(/absolute|home folder/);
    expect(() => stage(HOST, [{ op: 'building.import', file: 'c.yaml', name: 'Guest' }])).toThrow(/reads no files/);
  });

  test('refresh after the file changed brings the new room in, and keeps the place and the ids', () => {
    const placed = place();
    // moved since it was placed: the refresh keeps it where it is now
    const moved = stage(placed.document.toString(), [{ op: 'building.move', building: 'Guest', by: [2, 1] }]).document;
    const before = moved.raw();
    const r = stage(moved.toString(), [{ op: 'building.refresh', building: 'Guest', text: EDITED }]);
    const c = r.changes[0] as any, raw = r.document.raw();
    expect(c.added.some((k: string) => k.endsWith('/rooms/nook'))).toBe(true);
    expect(c.added.some((k: string) => k.endsWith('/walls/g-div-n0'))).toBe(true);
    const ids = entryOf(before).source.ids;
    expect(c.changed.some((k: string) => k.endsWith(`/rooms/${ids.bedroom}`))).toBe(true);
    expect(c.removed).toEqual([]);
    expect(c.conflicts).toEqual([]);
    expect(c.unchanged_file).toBe(false);
    expect(c.untouched).toBe(true);        // only moved here: nothing to warn about
    expect(c.warning).toBeUndefined();
    // the same walls in the same place, with the same ids
    expect(wallById(raw, ids['g-s'])).toEqual(wallById(before, ids['g-s']));
    expect(floorOf(raw).id).toBe(floorOf(before).id);
    expect(floorOf(raw).z).toBe(floorOf(before).z);
    // the new wall is moved the same way as the others: 1.5 m from the west wall
    const w = floorOf(raw).walls.find((x: any) => x.id === 'g-div-n0'), west = wallById(raw, ids['g-w']);
    expect(w.from[0] - west.from[0]).toBeCloseTo(1.5, 6);
    expect(w.from[1]).toBeCloseTo(west.to[1] + 4.3, 6);
    // the link is up to date: the new hash, the new ids
    expect(entryOf(raw).source.hash).toBe(textHash(EDITED));
    expect(entryOf(raw).source.ids.nook).toBe('nook');
    expect(entryOf(raw).source.file).toBe('parts/cottage.yaml');
    loadHouse(r.document.toString());
    // one step: refreshing again with the same text changes nothing
    const again = stage(r.document.toString(), [{ op: 'building.refresh', building: 'Guest', text: EDITED }]).changes[0] as any;
    expect([again.added, again.removed, again.changed, again.overwritten]).toEqual([[], [], [], []]);
    expect(again.unchanged_file).toBe(true);
  });

  test('a building turned by its place or by a quarter turn stays turned', () => {
    for (const [more, turn] of [[{ rot: 30 }, null], [{}, 90]] as const) {
      let text = place(more).document.toString();
      if (turn) text = stage(text, [{ op: 'building.turn', building: 'Guest', deg: turn }]).document.toString();
      const before = HouseDocument.parse(text).raw();
      const r = stage(text, [{ op: 'building.refresh', building: 'Guest', text: EDITED }]);
      const raw = r.document.raw(), ids = entryOf(before).source.ids;
      for (const id of ['g-s', 'g-e', 'g-n', 'g-w']) expect(wallById(raw, ids[id])).toEqual(wallById(before, ids[id]));
      expect(entryOf(raw).rot).toBe(entryOf(before).rot);
      expect((r.changes[0] as any).added.some((k: string) => k.endsWith('/rooms/nook'))).toBe(true);
    }
  });

  test('a removed element goes; an edit made here is listed as overwritten when the file did not change', () => {
    const placed = place().document;
    const ids = entryOf(placed.raw()).source.ids;
    const local = stage(placed.toString(), [{ op: 'room.set', floor: floorOf(placed.raw()).id, room: ids.kitchen, name: 'Pantry' }]).document;
    const r = stage(local.toString(), [{ op: 'building.refresh', building: 'Guest', text: SRC }]).changes[0] as any;
    expect(r.overwritten.some((k: string) => k.endsWith(`/rooms/${ids.kitchen}`))).toBe(true);
    expect(r.warning).toBeUndefined();
    const fewer = SRC.replace(/\n {6}- \{key: bath, [^\n]*/, '');
    const gone = stage(placed.toString(), [{ op: 'building.refresh', building: 'Guest', text: fewer }]).changes[0] as any;
    expect(gone.removed.some((k: string) => k.endsWith(`/rooms/${ids.bath}`))).toBe(true);
  });

  test('a confirmed measurement here is kept and reported as a conflict', () => {
    const placed = place().document;
    const ids = entryOf(placed.raw()).source.ids, id = ids['g-div-n2'];
    const confirmed = stage(placed.toString(), [{ op: 'confirm', id, quantities: ['length'] }]).document;
    const shorter = SRC.replace('{id: g-div-n2, from: [5, 4.3], to: [5, 7.2]}', '{id: g-div-n2, from: [5, 4.3], to: [5, 6.5]}');
    const r = stage(confirmed.toString(), [{ op: 'building.refresh', building: 'Guest', text: shorter }]);
    const c = r.changes[0] as any;
    expect(c.conflicts).toEqual([expect.objectContaining({ id, quantity: 'length' })]);
    expect(wallById(r.document.raw(), id)).toEqual(wallById(confirmed.raw(), id));
    // and one the file no longer has stays too
    const without = SRC.replace(/\n {6}- \{id: g-div-n2, [^\n]*/, '');
    const k = stage(confirmed.toString(), [{ op: 'building.refresh', building: 'Guest', text: without }]);
    expect((k.changes[0] as any).conflicts).toEqual([expect.objectContaining({ id, removed_in_file: true })]);
    expect(wallById(k.document.raw(), id)).toEqual(wallById(confirmed.raw(), id));
  });

  test('Home Assistant bindings made here stay, and are never overwritten', () => {
    const doc = place().document;
    const raw = doc.raw(), fi = raw.floors.indexOf(floorOf(raw)), ids = entryOf(raw).source.ids;
    const ri = floorOf(raw).rooms.findIndex((r: any) => r.key === ids.kitchen);
    const si = floorOf(raw).furniture.findIndex((x: any) => x.name === 'Sofa');
    doc.set(['floors', fi, 'rooms', ri, 'area'], 'guest_kitchen');
    doc.set(['floors', fi, 'furniture', si, 'entity'], 'media_player.guest_sofa');
    for (const text of [SRC, EDITED]) {
      const r = stage(doc.toString(), [{ op: 'building.refresh', building: 'Guest', text }]);
      const c = r.changes[0] as any, now = floorOf(r.document.raw());
      expect(now.rooms.find((x: any) => x.key === ids.kitchen).area).toBe('guest_kitchen');
      expect(now.furniture.find((x: any) => x.name === 'Sofa').entity).toBe('media_player.guest_sofa');
      expect(c.overwritten).toEqual([]);
      expect(c.warning).toBeUndefined();   // bindings are not edits: the copy is untouched
      expect(c.changed.some((k: string) => k.endsWith(`/rooms/${ids.kitchen}`))).toBe(false);
    }
  });

  test('copy_hash: a copy only moved or turned is untouched, so a changed file gives no warning', () => {
    const placed = place().document.toString();
    expect(typeof entryOf(HouseDocument.parse(placed).raw()).source.copy_hash).toBe('string');
    for (const step of [{ op: 'building.move', building: 'Guest', by: [2, 1] }, { op: 'building.turn', building: 'Guest', deg: 90 }, { op: 'building.place', building: 'Guest', rot: 25 }]) {
      const moved = stage(placed, [step]).document.toString();
      const c = stage(moved, [{ op: 'building.refresh', building: 'Guest', text: EDITED }]).changes[0] as any;
      expect({ step: step.op, untouched: c.untouched, warning: c.warning, overwritten: c.overwritten }).toEqual({ step: step.op, untouched: true, warning: undefined, overwritten: [] });
    }
    // an edit here: the warning, as the file changed too
    const ids = entryOf(HouseDocument.parse(placed).raw()).source.ids;
    const edited = stage(placed, [{ op: 'room.set', floor: floorOf(HouseDocument.parse(placed).raw()).id, room: ids.kitchen, name: 'Pantry' }]).document.toString();
    const w = stage(edited, [{ op: 'building.refresh', building: 'Guest', text: EDITED }]);
    expect((w.changes[0] as any).untouched).toBe(false);
    expect((w.changes[0] as any).warning).toMatch(/replaced/);
    // after a refresh the copy is untouched again
    const again = stage(w.document.toString(), [{ op: 'building.refresh', building: 'Guest', text: SRC }]).changes[0] as any;
    expect(again.untouched).toBe(true);
  });

  test('refusals: no link, no such building', () => {
    expect(() => stage(HOST, [{ op: 'building.refresh', building: 'Nope', text: SRC }])).toThrow(/no detached building/);
    const plain = stage(HOST, [{ op: 'building.import', text: SRC, name: 'Guest', at: [40, 0] }]).document.toString();
    expect(() => stage(plain, [{ op: 'building.refresh', building: 'Guest', text: SRC }])).toThrow(/not placed from a file/);
  });

  test('the link stays out of shares and archives for others, and out of the loaded house', () => {
    const text = place().document.toString();
    expect(text).toContain('parts/cottage.yaml');
    const s = stripLinks(text);
    expect(s.text).not.toContain('parts/cottage.yaml');
    expect(s.links).toEqual(['parts/cottage.yaml']);
    expect(stripAnyLinks(text).links).toEqual(['parts/cottage.yaml']);
    loadHouse(s.text);
    // what the viewer, the twin and the share page are made from never has it
    expect(JSON.stringify(loadHouse(text).house)).not.toContain('cottage.yaml');
  });
});

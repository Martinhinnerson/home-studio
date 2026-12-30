import { beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { build } from '../src/build.ts';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { Editor, type Selection } from '../src/app/editor.ts';
import { ObjectStates } from '../src/app/object-states.ts';
import { copyToFloor, deleteSelection, moveSelection, selectObjects, toggle, toggleLock } from '../src/app/selection-actions.ts';
import { Tool } from '../src/app/tool-base.ts';
import { floorObjects, inBox, inRoom, refOf, roomUnder } from '../src/app/selection-set.ts';
import type { Viewport } from '../src/app/viewport.ts';
import { HouseDocument } from '../src/core/document.ts';

const HOUSE = `house: Test # kept
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], openings: [{type: window, offset: 1, width: 1}]}
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms:
      - {key: a, name: A, rects: [[0, 0, 3, 4]]}
      - {key: b, name: B, rects: [[3, 0, 6, 4]]}
    furniture:
      - {type: chair, name: Seat, at: [1, 1]}
      - {type: chair, name: Seat, at: [2, 1]}
      - {type: table, id: oak, at: [4.5, 2], size: [1, 1, 0.7]}
    lamps:
      - {kind: ceiling, at: [1.5, 2], entity: light.a}
  - {id: upper, z: 3, walls: [], rooms: []}
`;
let ed: Editor;
const place = (src: string) => ed.selectionFrom(/^\w+\.\w+\[/.test(src) ? { src } : { uid: src })!;
const pick = (...refs: string[]) => { const s = refs.map(place); ed.select(s[0], s.slice(1)); };
const refs = () => ed.selected.map(refOf);
const floor = () => ed.raw.floors[0];
const cmd = (...c: EditCommand[]) => ed.edit((d) => { applyCommands(d, c); });

beforeEach(() => {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
  try { ed = new Editor({ el: { appendChild() {} }, clearModel() {}, reframe() {} } as unknown as Viewport); } finally {
    if (prev) Object.defineProperty(globalThis, 'document', prev); else Reflect.deleteProperty(globalThis, 'document');
  }
  ed.drawSelection = ed.rebuild = () => {};
  ed.load(HOUSE, null);
});
const objects = () => floorObjects(ed.raw, ed.doc!.house().floors[0], 0);

describe('finding things', () => {
  test('a box to the right takes what is inside, to the left what it touches, never a room half in it', () => {
    const got = (touch: boolean, a: [number, number], b: [number, number]) => inBox(objects(), a, b, touch).map((o) => o.ref);
    expect(got(false, [0.5, 0.5], [4.5, 3])).toEqual(['main:chair:seat', 'main:chair:seat-2', 'main:lamp:a']);
    expect(got(true, [0.5, 0.5], [4.5, 3])).toEqual(['main:chair:seat', 'main:chair:seat-2', 'oak', 'main:lamp:a']);
    // a window alone when its wall is not taken; with the wall, the wall carries it
    expect(got(false, [0.8, -0.3], [2.2, 0.3])).toEqual(['main.walls[0].openings[0]']);
    expect(got(true, [0.8, -0.3], [2.2, 0.3])).toEqual(['main.walls[0]']);
    expect(got(false, [-1, -1], [7, 5])).toHaveLength(objects().length - 1);
  });
  test('in this room: its contents, not the room or walls', () => {
    const all = objects(), room = roomUnder(all, 'main:lamp:a')!;
    expect(room.ref).toBe('main.rooms[0]');
    expect(inRoom(all, room).map((o) => o.ref)).toEqual(['main:chair:seat', 'main:chair:seat-2', 'main:lamp:a']);
    expect(roomUnder(all, 'main.walls[0]')).toBeNull();
  });
});

describe('a selection of several things', () => {
  test('toggles, and follows edits, dropping only what is gone', () => {
    pick('oak', 'main.walls[1]');
    toggle(ed, place('main.rooms[1]'));
    expect(refs()).toEqual(['oak', 'main.walls[1]', 'main.rooms[1]']);
    toggle(ed, place('oak'));
    expect(refs()).toEqual(['main.walls[1]', 'main.rooms[1]']);
    toggle(ed, place('oak'));
    cmd({ op: 'item.delete', id: 'main:chair:seat' });
    expect(refs()).toEqual(['main.walls[1]', 'main.rooms[1]', 'oak']);
    cmd({ op: 'item.delete', id: 'oak' });
    expect(refs()).toEqual(['main.walls[1]', 'main.rooms[1]']);
  });
  test('moves as one undo step and stays selected', () => {
    pick('main.walls[0]', 'main.walls[1]', 'main.walls[2]', 'main.walls[3]', 'main.rooms[0]', 'main.rooms[1]', 'oak', 'main:lamp:a');
    const before = ed.doc!.toString();
    expect(moveSelection(ed, [1, 0.5])).toBe(true);
    expect(floor().walls[0].from).toEqual([1, 0.5]);
    expect(floor().furniture.map((f: any) => f.at)).toEqual([[1, 1], [2, 1], [5.5, 2.5]]);
    expect(ed.selected).toHaveLength(8);
    ed.undo();
    expect(ed.doc!.toString()).toBe(before);
  });
  test('copies to another floor without the light, one step', () => {
    pick('oak', 'main:lamp:a', 'main.walls[0]');
    expect(copyToFloor(ed, 'upper')).toHaveLength(3);
    expect(ed.raw.floors[1].lamps).toEqual([{ kind: 'ceiling', at: [1.5, 2] }]);
    ed.undo();
    expect(ed.doc!.toString()).toBe(HOUSE);
  });
});

describe('locks', () => {
  test('no edit of any kind changes a locked thing; others go on', () => {
    pick('oak', 'main.walls[1]');
    toggleLock(ed);
    expect(ed.states.locked).toBe(2);
    const before = ed.doc!.toString();
    for (const c of [{ op: 'move', id: 'oak', at: [1, 1] }, { op: 'turn', id: 'oak', deg: 90 }, { op: 'item.delete', id: 'oak' }, { op: 'item.set', id: 'oak', name: 'New' },
      { op: 'wall.set', wall: 'main.walls[1]', thickness: 0.3 }, { op: 'wall.delete', wall: 'main.walls[1]' }, { op: 'opening.add', wall: 'main.walls[1]', kind: 'window', centre: 2 },
      { op: 'wall.move', wall: 'main.walls[0]', by: [0, -1] }] as EditCommand[]) {
      expect(cmd(c)).toBe(false);
      expect(ed.refusal).toMatch(/locked/);
      expect(ed.doc!.toString()).toBe(before);
    }
    expect(ed.edit((d) => d.remove(['floors', 0, 'furniture']))).toBe(false);
    expect(cmd({ op: 'move', id: 'main:chair:seat', at: [2, 2] })).toBe(true);
    expect(ed.doc!.toString()).not.toContain('lock');
  });
  test('a lock follows its thing when neighbours are deleted, and through undo', () => {
    pick('main:chair:seat-2');
    toggleLock(ed);
    expect(cmd({ op: 'item.delete', id: 'main:chair:seat' })).toBe(true);
    expect(cmd({ op: 'move', id: 'main:chair:seat', at: [3, 3] })).toBe(false);     // the locked one has that uid now
    ed.undo();
    expect(cmd({ op: 'move', id: 'main:chair:seat', at: [3, 3] })).toBe(true);
    expect(cmd({ op: 'move', id: 'main:chair:seat-2', at: [3, 2] })).toBe(false);
  });
  test('a locked window holds its wall', () => {
    pick('main.walls[0].openings[0]');
    ed.select(ed.openingSel('main.walls[0]', 0));
    toggleLock(ed);
    expect(cmd({ op: 'wall.move', wall: 'main.walls[0]', by: [0, 1] })).toBe(false);
    expect(ed.states.isLocked(place('main.walls[0]').path)).toBe(true);
  });
  test('group move, copy and delete leave locked things in place', () => {
    pick('oak', 'main.walls[1]');
    toggleLock(ed);
    pick('oak', 'main.walls[0]', 'main:chair:seat');
    expect(moveSelection(ed, [0, -1])).toBe(true);
    expect(floor().furniture.map((f: any) => f.at)).toEqual([[1, 0], [2, 1], [4.5, 2]]);
    expect(floor().walls[0].from).toEqual([0, -1]);
    expect(floor().walls[1].from).toEqual([6, 0]);      // locked: it does not stretch
    deleteSelection(ed);
    expect(floor().furniture).toHaveLength(2);
    expect(refs()).toEqual(['oak']);
    ed.undo(2);
    expect(ed.doc!.toString()).toBe(HOUSE);
    expect(cmd({ op: 'item.delete', id: 'oak' })).toBe(false);
    ed.states.unlockAll();
    expect(cmd({ op: 'item.delete', id: 'oak' })).toBe(true);
  });
});

describe('hidden', () => {
  test('hides from the drawn house only, follows edits, and comes back', () => {
    const before = ed.doc!.toString();
    pick('main:chair:seat-2', 'main.walls[0]');
    expect(ed.states.hide(ed.raw, ed.selected)).toBe(2);
    expect(ed.doc!.toString()).toBe(before);
    const shown = () => ed.states.shown(ed.doc!.house()).floors[0];
    expect(shown().walls.map((w) => w.src)).toEqual(['main.walls[1]', 'main.walls[2]', 'main.walls[3]']);
    expect(shown().furniture.map((f) => f.at)).toEqual([[1, 1], [4.5, 2]]);
    expect(ed.states.hides('main.walls[0].openings[0]')).toBe(true);
    cmd({ op: 'item.delete', id: 'main:chair:seat' });
    expect(shown().furniture.map((f) => f.at)).toEqual([[4.5, 2]]);
    ed.states.showAll();
    expect(shown().furniture).toHaveLength(2);
  });
  test('hidden things are no snap or grab targets until shown again (#375)', () => {
    class Probe extends Tool {
      readonly name = 'probe';
      readonly hint = '';
      lines() { return this.walls.map((w) => w.src); }
      at(x: number, y: number, alt = false) { this.p = [x, y]; const s = this.snap({ altKey: alt } as PointerEvent, undefined, undefined, false)!; return [s.kind, ...s.p]; }
      private p: [number, number] = [0, 0];
      protected pointerPoint() { return this.p; }
    }
    ed.gridStep = 0.5;
    Object.assign(ed.vp, { mode: 'plan', floor: 0, metresPerPixel: () => 0.01 });
    const probe = new Probe(ed);
    expect(probe.at(6.02, 0.03)).toEqual(['end', 6, 0]);
    pick('main.walls[0]', 'main.walls[1]', 'main.rooms[0]', 'main.rooms[1]');
    ed.states.hide(ed.raw, ed.selected);
    expect(probe.lines()).toEqual(['main.walls[2]', 'main.walls[3]']);
    expect(probe.at(6.02, 0.03)).toEqual(['grid', 6, 0]);
    expect(probe.at(6.02, 0.03, true)).toEqual(['none', 6.02, 0.03]);
    // a hidden wall still stretches with the one it is joined to
    cmd({ op: 'wall.move', wall: 'main.walls[2]', by: [0, 1] });
    expect(floor().walls[1].to).toEqual([6, 5]);
    ed.states.showAll();
    expect(probe.at(6.02, 0.03)).toEqual(['end', 6, 0]);
    // isolating hides too
    selectObjects(ed, [{ ref: 'oak' }]);
    ed.states.isolate(ed.raw, ed.selected);
    expect(probe.lines()).toEqual([]);
    expect(probe.at(6.02, 0.03)[0]).toBe('grid');
  });
  test('a window is not hidden alone', () => {
    ed.select(ed.openingSel('main.walls[0]', 0));
    expect(ed.states.hide(ed.raw, ed.selected)).toBe(0);
  });
  test('isolating: what is drawn afterwards shows', () => {
    selectObjects(ed, [{ ref: 'oak' }]);
    ed.states.isolate(ed.raw, ed.selected);
    cmd({ op: 'item.add', floor: 'main', type: 'chair', id: 'fresh', at: [1, 3] });
    const f = ed.states.shown(ed.doc!.house()).floors[0];
    expect([f.walls.length, f.rooms.length, f.lamps.length]).toEqual([0, 0, 0]);
    expect(f.furniture.map((x) => x.uid)).toEqual(['oak', 'fresh']);
  });
  test('the examples build with any one object isolated', async () => {
    for (const name of ['small-villa', 'hillside-house', 'bungalow', 'city-apartment']) {
      const doc = HouseDocument.parse(readFileSync(new URL(`../examples/${name}/house.yaml`, import.meta.url), 'utf8')), raw = doc.raw();
      for (const path of [['floors', 0, 'walls', 0], ['floors', 0, 'rooms', 0], ['floors', 0, 'furniture', 0], ['site', 'features', 0], ['site', 'outdoor', 0]]) {
        if (doc.get(path) === undefined) continue;
        const states = new ObjectStates();
        states.isolate(raw, [{ kind: 'entry', path, label: '' } as Selection]);
        const r = await build(states.shown(doc.house()), { readFile: async (p) => new Uint8Array(readFileSync(new URL('../library/' + p.replace(/^library:/, ''), import.meta.url))), lenient: true }).catch((e) => e as Error);
        expect(`${name} ${path.join('.')} ${r instanceof Error ? r.message : 'built'}`).toBe(`${name} ${path.join('.')} built`);
      }
    }
  }, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)
});

describe('what is selected stays selected when it is the thing edited (#943)', () => {
  // a house written by hand has no ids: the first edit of a wall, a door or a room gives it one, and undo takes it away
  test('a room renamed, a wall moved, a window moved: still selected after the edit, undo and redo', () => {
    const cases: [string, EditCommand][] = [
      ['main.rooms[1]', { op: 'room.rename', room: 'b', floor: 'main', name: 'Bee' }],
      ['main.walls[1]', { op: 'wall.move', wall: 'main.walls[1]', by: [0.5, 0] }],
      ['main.walls[0].openings[0]', { op: 'opening.move', opening: 'main.walls[0].openings[0]', by: 0.3 }],
    ];
    for (const [ref, c] of cases) {
      ed.load(HOUSE, null);
      pick(ref);
      expect(ed.doc!.get([...ed.selection!.path, 'id'])).toBeUndefined();
      expect(cmd(c)).toBe(true);
      expect(typeof ed.doc!.get([...ed.selection!.path, 'id']), ref).toBe('string');     // it has its id now, and is still the one selected
      expect(refs(), ref).toEqual([ref]);
      ed.undo();
      expect(ed.doc!.toString()).toBe(HOUSE);
      expect(refs(), `${ref} after undo`).toEqual([ref]);
      ed.redo();
      expect(refs(), `${ref} after redo`).toEqual([ref]);
    }
  });

  test('never a neighbour: when the list is another length the selection is let go', () => {
    pick('main.walls[1]');
    cmd({ op: 'wall.move', wall: 'main.walls[1]', by: [0.5, 0] });
    const id = ed.doc!.get([...ed.selection!.path, 'id']);
    cmd({ op: 'wall.delete', wall: 'main.walls[0]', drop_refs: true } as EditCommand);
    expect(ed.doc!.get([...ed.selection!.path, 'id'])).toBe(id);          // followed by its id to its new place
    expect(refs()).toEqual(['main.walls[0]']);
    ed.undo(2);                                                            // back before it had an id, in a list of another length
    expect(ed.doc!.toString()).toBe(HOUSE);
    expect(refs()).toEqual([]);
  });

  test('without an id it is followed to its new place while it reads as it did, and no two read alike', () => {
    for (const [ref, list, gone] of [['main.rooms[1]', 'rooms', 0], ['main.walls[2]', 'walls', 0]] as const) {
      ed.load(HOUSE, null);
      pick(ref);
      const same = JSON.stringify(ed.doc!.get(ed.selection!.path)), path = ['floors', 0, list];
      ed.edit((d) => { d.remove([...path, gone]); });
      expect(refs(), ref).toEqual([ref.replace(/\d/, (n) => String(+n - 1))]);
      expect(JSON.stringify(ed.doc!.get(ed.selection!.path))).toBe(same);
      ed.undo();
      expect(refs(), `${ref} after undo`).toEqual([ref]);
      ed.redo();
      expect(JSON.stringify(ed.doc!.get(ed.selection!.path))).toBe(same);
    }
    ed.load(HOUSE, null);                                                  // the window goes with its wall
    pick('main.walls[0].openings[0]');
    const window = JSON.stringify(ed.doc!.get(ed.selection!.path));
    ed.edit((d) => { d.insert(['floors', 0, 'walls'], 0, { from: [20, 0], to: [22, 0] }); });
    expect(refs()).toEqual(['main.walls[1].openings[0]']);
    expect(JSON.stringify(ed.doc!.get(ed.selection!.path))).toBe(window);
    pick('main.walls[2]');                                                 // a twin of it comes: which one it was is not known
    ed.edit((d) => { d.insert(['floors', 0, 'walls'], 0, structuredClone(d.get(['floors', 0, 'walls', 2])) as any); });
    expect(refs()).toEqual([]);
    pick('main.walls[3]');                                                 // itself gone: nothing, not the one that takes its place
    ed.edit((d) => { d.remove(['floors', 0, 'walls', 3]); });
    expect(refs()).toEqual([]);
  });
});

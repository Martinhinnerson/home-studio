import { expect, test } from 'bun:test';
import { Editor } from '../src/app/editor.ts';
import type { Viewport } from '../src/app/viewport.ts';

const initial = `floors:
  - id: ground
    walls:
      - {from: [0,0], to: [6,0], openings: [{offset: 1}, {offset: 4}]}
      - {from: [6,0], to: [6,5]}
    furniture:
      - {type: chair, name: Seat, at: [1,1]}
      - {type: chair, name: Seat, at: [2,1]}
      - {type: table, id: oak, at: [4,1]}
    rooms: [{key: hall, name: Hall}]
`;

function editor() {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
  try {
    const ed = new Editor({ el: { appendChild() {} }, clearModel() {}, reframe() {} } as unknown as Viewport);
    ed.drawSelection = ed.rebuild = () => {};
    ed.load(initial, null);
    return ed;
  } finally {
    if (prev) Object.defineProperty(globalThis, 'document', prev);
    else Reflect.deleteProperty(globalThis, 'document');
  }
}

test('wall reorder cannot leave selection on a reused slot', () => {
  const ed = editor();
  ed.select(ed.selectionFrom({src:'ground.walls[0]'}));
  expect(ed.selection?.kind).toBe('wall');
  ed.edit(d => d.set(['floors',0,'walls'], d.raw().floors[0].walls.reverse()));
  expect(ed.selection).toBeNull();
});

test('opening property edits survive, and deleting a sibling keeps the same opening selected at its new place (#943)', () => {
  const ed = editor();
  ed.select(ed.openingSel('ground.walls[0]', 1));
  const path = ['floors', 0, 'walls', 0, 'openings'];
  ed.edit(d => d.set([...path, 1, 'offset'], 3));
  ed.undo();
  ed.redo();
  expect(ed.selection?.index).toBe(1);
  ed.edit(d => d.remove([...path, 0]));
  expect(ed.selection?.index).toBe(0);
  expect(ed.selection?.path).toEqual([...path, 0]);
  expect(ed.doc!.get([...ed.selection!.path, 'offset'])).toBe(3);      // the one picked, not its neighbour
  ed.edit(d => d.remove([...path, 0]));                                // itself gone: nothing
  expect(ed.selection).toBeNull();
});

test('explicit item follows its identity across removal, undo and redo', () => {
  const ed = editor();
  ed.select(ed.selectionFrom({uid:'oak'}));
  ed.edit(d => d.remove(['floors',0,'furniture',0]));
  expect(ed.selection?.path.at(-1)).toBe(1);
  ed.undo();
  expect(ed.selection?.path.at(-1)).toBe(2);
  ed.redo();
  expect(ed.selection?.path.at(-1)).toBe(1);
});

test('duplicate derived UID does not select the next chair', () => {
  const ed = editor();
  ed.select(ed.selectionFrom({uid:'ground:chair:seat'}));
  expect(ed.selection?.path.at(-1)).toBe(0);
  ed.edit(d => d.remove(['floors',0,'furniture',0]));
  expect(ed.selection).toBeNull();
});

test('room label follows display name changes', () => {
  const ed = editor();
  ed.select(ed.selectionFrom({src:'ground.rooms[0]'}));
  ed.edit(d => d.set(['floors',0,'rooms',0,'name'], 'Lobby'));
  expect(ed.selection?.label).toBe('Room Lobby');
});

// The railings on a deck go along with it (src/geom/railing-follow.ts): the geometry by itself, and in the editor one
// step of undo and the lock. The commands are in garden-commands.test.ts.
import { describe, expect, test } from 'bun:test';
import { applyCommands } from '../src/app/commands.ts';
import { Editor } from '../src/app/editor.ts';
import type { Viewport } from '../src/app/viewport.ts';
import { followOutline } from '../src/geom/railing-follow.ts';

const deck = [[0, 0], [4, 0], [4, 3], [0, 3]];
describe('the points', () => {
  test('nothing moved: no railing changes', () => expect(followOutline(deck, deck, [[[0, 0], [4, 0]]])).toEqual([null]));
  test('made larger from the middle: every edge keeps its direction, so corners follow corners', () => {
    expect(followOutline(deck, [[-1, -1], [5, -1], [5, 4], [-1, 4]], [[[0, 0], [4, 0], [4, 3]]])).toEqual([[[-1, -1], [5, -1], [5, 4]]]);
  });
  test('two railings on one shortened side keep their order', () => {
    const next = [[0, 0], [4, 0], [4, 1], [0, 1]];
    expect(followOutline(deck, next, [[[4, 0], [4, 0.9]], [[4, 1.2], [4, 3]]])).toEqual([[[4, 0], [4, 0.3]], [[4, 0.4], [4, 1]]]);
  });
  test('a turned deck is another outline here: feature.rotate turns its railings itself', () => {
    expect(followOutline(deck, [[1, 0], [4, 1], [3, 4], [0, 3.2]], [[[0, 0], [4, 0]]])).toEqual([null]);
  });
});

const HOUSE = `house: Box
site:
  features:
    - {type: deck, id: deck, points: [[0, -4], [4, -4], [4, -1], [0, -1]], height: 0.4}
    - {type: railing, id: rail, points: [[0, -4], [4, -4]], on: deck}  # along the front
floors:
  - {id: ground, z: 0, height: 2.5, walls: [{from: [0, 0], to: [8, 0], outer: true}]}
`;
function editor(): Editor {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
  try {
    const ed = new Editor({ el: { appendChild() {} }, clearModel() {}, reframe() {}, setFloors() {} } as unknown as Viewport);
    ed.drawSelection = ed.rebuild = () => {};
    (ed as any).runBuild = async () => {};
    ed.toast = () => {};
    ed.load(HOUSE, null);
    return ed;
  } finally { if (prev) Object.defineProperty(globalThis, 'document', prev); else Reflect.deleteProperty(globalThis, 'document'); }
}
const moves: Record<string, object> = {
  'dragged whole': { op: 'feature.set', feature: 'deck', points: [[1, -4], [5, -4], [5, -1], [1, -1]] },
  'an edge pushed': { op: 'feature.push', feature: 'deck', edge: 's', by: 1 },
  'moved with others': { op: 'group.move', refs: ['deck'], by: [1, 0] },
};
describe('in the editor', () => {
  for (const [name, cmd] of Object.entries(moves)) {
    test(`${name}: deck and railing are one step of undo`, () => {
      const ed = editor(), before = ed.doc!.toString();
      expect(ed.edit((d) => { applyCommands(d, [cmd] as any); })).toBe(true);
      expect(ed.raw.site.features[1].points[0]).not.toEqual([0, -4]);
      expect(ed.doc!.toString()).toContain('# along the front');
      ed.undo();
      expect(ed.doc!.toString()).toBe(before);
    });
    test(`${name}: a locked railing refuses it, and nothing moves`, () => {
      const ed = editor(), before = ed.doc!.toString();
      ed.states.lock(ed.raw, [ed.selectionFrom({ uid: 'rail' })!]);
      expect(ed.edit((d) => { applyCommands(d, [cmd] as any); })).toBe(false);
      expect(ed.refusal).toMatch(/locked/);
      expect(ed.doc!.toString()).toBe(before);
    });
  }
});

// The handle on a selected low wall's top in 3D (#908): where it stands, when it shows, what it snaps to and what a
// drag writes. The house is made up; the view is a flat one, 100 pixels a metre, up is up.
import { afterAll, describe, expect, test } from 'bun:test';
import { ObjectStates } from '../src/app/object-states.ts';
import { WallTopHandle } from '../src/app/tool-wall-top.ts';
import { draggedTop, lowWall, pulledUp, topDrawn, topLines, topSpot } from '../src/app/wall-top-drag.ts';
import { HouseDocument } from '../src/core/document.ts';

const text = (low = ', height: 1.1', more = '') => `house: Tops # kept
site: {ground: false}
floors:
  - id: main
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [6, 0], outer: true}
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
      - {id: low, from: [5, 2], to: [1, 2]${low}} # the low one
      - {from: [3, 2], to: [3, 4], height: 0.87}
      - {from: [4, 2], to: [4, 4], openings: [{type: door, offset: 0.5, width: 0.8}]}
${more}    rooms: []
`;
const LOW = 'main.walls[4]';

function editor(t: string, over: Record<string, unknown> = {}) {
  const doc = HouseDocument.parse(t), states = new ObjectStates(), lowered = new Map<string, number>();
  const el = { append() {}, style: {} as Record<string, string>, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const ed: any = {
    doc, states, selected: [] as any[], gridStep: 0.05, lives: [] as any[], commits: 0, ready: true, alternative: null, refusal: '',
    get selection() { return this.selected[0] ?? null; },
    get house() { return doc.house(); },
    get shownHouse() { return states.shown(doc.house()); },
    get raw() { return doc.raw(); },
    select(s: any) { this.selected = s ? [s] : []; },
    selectionFrom: ({ src }: { src: string }) => ({ kind: 'wall', src, path: doc.pathOf(src), label: 'Wall' }),
    edit(fn: (d: HouseDocument) => void) { fn(doc); this.commits++; return true; },
    toast() {}, live(c: unknown) { this.lives.push(c); }, emit() {}, on() {},
    vp: { el, mode: 'floor', roof: false, site: false, floor: 0, wholeWalls: true, autoHalfWalls: true, hiddenLayers: new Set(), floorZ: () => 0, requestRender() {},
      cutaway: { progress: (f: string, i: number) => lowered.get(`${f}:${i}`) ?? 0 }, toScreen: ([x, , z]: number[]) => [x! * 100, -z! * 100], ...over },
  };
  ed.lowered = lowered;
  ed.select(ed.selectionFrom({ src: LOW }));
  return ed;
}
class Handle extends WallTopHandle {
  said: Record<string, string | null> = {};
  protected override get ov(): any {
    const said = (this.said ??= {});
    return new Proxy({}, { get: (_, k) => (k === 'note' ? (m: string) => { said.note = m; } : k === 'clearNote' ? () => { said.note = null; } : k === 'tag' ? (_n: string, m: string | null) => { if (m) said.tag = m; } : () => {}) });
  }
}
const had = (globalThis as any).document;
afterAll(() => { if (had === undefined) delete (globalThis as any).document; });      // other files ask whether there is one
function handle(ed: any): Handle {
  (globalThis as any).document ??= { createElement: () => ({ append() {}, appendChild: (x: unknown) => x, style: {}, dataset: {} }) };
  return new Handle(ed, () => true);
}
const at = (x: number, z: number, more = {}) => ({ clientX: x * 100, clientY: -z * 100, shiftKey: false, altKey: false, pointerType: 'mouse', ...more }) as PointerEvent;
const height = (ed: any) => ed.raw.floors[0].walls[4].height;

describe('what a drag comes to', () => {
  const floor = HouseDocument.parse(text()).house().floors[0]!;
  test('the grid step, the other low wall, a door head and the ceiling', () => {
    const lines = topLines(floor, LOW), o = { step: 0.05, reach: 0.03 }, door = floor.door_height;
    expect(lines.map((l) => l.kind).sort()).toEqual(['ceiling', 'door', 'wall']);
    expect(draggedTop(1.33, lines, 2.5, o)).toEqual({ height: 1.35, on: null });
    expect(draggedTop(0.885, lines, 2.5, o)).toEqual({ height: 0.87, on: 'wall' });
    expect(draggedTop(door + 0.02, lines, 2.5, o)).toEqual({ height: door, on: 'door' });
    expect(draggedTop(2.48, lines, 2.5, o)).toEqual({ height: 2.5, on: 'ceiling' });
    expect(draggedTop(9, [], 2.5, { step: 0, reach: 0 })).toEqual({ height: 2.5, on: 'ceiling' });
    expect(draggedTop(-1, lines, 2.5, o)).toEqual({ height: 0.1, on: null });
    expect(draggedTop(0.884, [], 2.5, { step: 0, reach: 0 })).toEqual({ height: 0.88, on: null });      // Alt
  });
  test('it stands clear of a passage, which goes through the top', () => {
    expect(topSpot({ ops: [] }, 1, 5)).toBe(3);
    expect(topSpot({ ops: [{ a: 2, b: 3, kind: 'open' }] }, 1, 5)).toBe(4);
    expect(topSpot({ ops: [{ a: 2, b: 3, kind: 'window' }] }, 1, 5)).toBe(3);
    expect(topSpot({ ops: [{ a: 1, b: 5, kind: 'open' }] }, 1, 5)).toBeNull();
  });
  test('half walls and lowered walls stop at the cut', () => {
    expect(topDrawn(1.1, 1.25, { whole: false, lowered: true })).toBe(true);
    expect(topDrawn(1.8, 1.25, { whole: true, lowered: false })).toBe(true);
    expect(topDrawn(1.8, 1.25, { whole: false, lowered: false })).toBe(false);
    expect(topDrawn(1.8, 1.25, { whole: true, lowered: true })).toBe(false);
  });
  test('seen from right above there is no up', () => {
    expect(pulledUp(([x, y]) => [x * 100, -y * 100], [1, 1, 1], 5, 5)).toBeNull();
    expect(pulledUp(([x, , z]) => [x * 100, -z * 100], [1, 1, 1], 100, -150)).toBeCloseTo(0.5, 6);
  });
  test('only an inner wall below the ceiling is a low one', () => {
    const h = HouseDocument.parse(text()).house();
    expect(lowWall(h, 0, LOW)?.index).toBe(4);
    expect(lowWall(h, 0, 'main.walls[0]')).toBeNull();
    expect(lowWall(h, 0, 'main.walls[6]')).toBeNull();
  });
});

describe('the handle', () => {
  test('a drag sets the height: shown while dragged, one edit at the release, the rest of the file as it was', () => {
    const ed = editor(text()), h = handle(ed), file = ed.doc.toString();
    expect(h.hovering(at(3, 1.1))).toBe(true);
    expect(h.down(at(3, 1.12))).toBe(true);
    h.drag(at(3, 1.3));
    h.drag(at(3, 1.42));
    expect(h.said.tag).toBe('1.40 m');
    expect(ed.lives.at(-1)).toEqual([{ op: 'wall.set', wall: LOW, height: 1.4 }]);
    expect(ed.doc.toString()).toBe(file);
    h.up(at(3, 1.42), true);
    expect(ed.commits).toBe(1);
    expect(ed.doc.toString()).toBe(file.replace('height: 1.1', 'height: 1.4'));
    expect(ed.selection.src).toBe(LOW);
    expect(h.down(at(3, 1.4))).toBe(true);          // its handle went along
  });
  test('Escape, and a drag back to where it was, write nothing', () => {
    const ed = editor(text()), h = handle(ed);
    h.down(at(3, 1.1)); h.drag(at(3, 1.6)); h.cancel();
    expect(h.dragging).toBe(false);
    h.down(at(3, 1.1)); h.drag(at(3, 1.6)); h.drag(at(3, 1.1)); h.up(at(3, 1.1), true);
    expect(ed.commits).toBe(0);
    expect(ed.lives.at(-1)).toEqual([]);
  });
  test('at the ceiling the wall has no height of its own, says so, and loses its handle', () => {
    const ed = editor(text()), h = handle(ed);
    h.down(at(3, 1.1)); h.drag(at(3, 3));
    expect(h.said.tag).toBe('2.50 m · Full height');
    h.up(at(3, 3), true);
    expect(height(ed)).toBeUndefined();
    expect(h.said.note).toContain('goes up to the ceiling');
    expect(h.down(at(3, 2.5))).toBe(false);
  });
  test('a confirmed height is refused in plain words', () => {
    const ed = editor(text(', height: 1.1, confirmed: [height]')), h = handle(ed);
    h.down(at(3, 1.1)); h.drag(at(3, 1.6));
    expect(h.said.note).toBe('This would change a measurement marked confirmed (✓). It stays locked.');
    h.up(at(3, 1.6), true);
    expect(ed.commits).toBe(0);
    expect(height(ed)).toBe(1.1);
  });
  test('it stops above a window, with the reason Properties gives', () => {
    const ed = editor(text(', height: 1.6, openings: [{type: window, offset: 0.5, width: 0.9, sill: 0.5, head: 1.4}]')), h = handle(ed);
    h.down(at(3, 1.6)); h.drag(at(3, 1.45)); h.drag(at(3, 1.2));
    expect(h.said.note).toContain("up past the wall's top");
    h.up(at(3, 1.2), true);
    expect(height(ed)).toBe(1.45);
  });
  test('beside a passage, for a wall drawn either way', () => {
    const ed = editor(text(', height: 1.1, openings: [{type: open, offset: 0.5, width: 1.5}]')), h = handle(ed);
    expect(h.down(at(3, 1.1))).toBe(false);
    expect(h.down(at(2, 1.1))).toBe(true);           // from x 5 the passage is 4.5 to 3
  });
  test('it shows only where the top is drawn at its own height', () => {
    const ed = editor(text(', height: 1.8')), h = handle(ed);
    expect(h.hovering(at(3, 1.8))).toBe(true);
    ed.lowered.set('main:4', 0.5);
    expect(h.hovering(at(3, 1.8))).toBe(false);
    // a hidden wall before it: the view numbers the walls it draws
    ed.states.hide(ed.raw, [ed.selectionFrom({ src: 'main.walls[0]' })]);
    expect(h.hovering(at(3, 1.8))).toBe(true);
    ed.vp.wholeWalls = false;
    expect(h.hovering(at(3, 1.8))).toBe(false);
    const low = editor(text(), { wholeWalls: false }), g = handle(low);
    expect(g.hovering(at(3, 1.1))).toBe(true);
    g.down(at(3, 1.1)); g.drag(at(3, 1.6)); g.up(at(3, 1.6), true);
    expect(height(low)).toBe(1.6);
    expect(g.said.note).toContain('drawn lower than it is');
  });
  test('none for a full wall, a locked or hidden one, several, in the plan, on the site or roof, or in an alternative', () => {
    expect(handle(editor(text(''))).hovering(at(3, 2.5))).toBe(false);
    for (const over of [{ mode: 'plan' }, { site: true }, { roof: true }, { floor: 1 }]) expect(handle(editor(text(), over)).hovering(at(3, 1.1))).toBe(false);
    const ed = editor(text()), h = handle(ed);
    ed.alternative = 'Other';
    expect(h.hovering(at(3, 1.1))).toBe(false);
    ed.alternative = null;
    ed.selected.push(ed.selectionFrom({ src: 'main.walls[5]' }));
    expect(h.hovering(at(3, 1.1))).toBe(false);
    ed.selected.pop();
    expect(h.hovering(at(3, 1.1))).toBe(true);
    ed.states.lock(ed.raw, [ed.selection]);
    expect(h.hovering(at(3, 1.1))).toBe(false);
  });
  test('a finger reaches further, Shift is left to the selection, Alt is free', () => {
    const ed = editor(text()), h = handle(ed);
    expect(h.down(at(3.2, 1.1))).toBe(false);
    expect(h.down(at(3.2, 1.1, { pointerType: 'touch' }))).toBe(true);
    h.cancel();
    expect(h.down(at(3, 1.1, { shiftKey: true }))).toBe(false);
    h.down(at(3, 1.1)); h.drag(at(3, 1.33, { altKey: true })); h.up(at(3, 1.33), true);
    expect(height(ed)).toBe(1.33);
  });
});

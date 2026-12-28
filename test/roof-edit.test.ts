// A selected roof is edited the same way wherever it is written (#872): its handles, move, turn, duplicate, delete,
// for every type, on the roof level and in an older file's site.roofs, with several buildings.
import { describe, expect, test } from 'bun:test';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { menuEntries } from '../src/app/context-entries.ts';
import { ObjectStates } from '../src/app/object-states.ts';
import { roofPick } from '../src/app/plan-roof.ts';
import { partDeletion } from '../src/app/removal.ts';
import { duplicateRoof, nudgeRoof, selectedRoof, turnRoof } from '../src/app/roof-actions.ts';
import { gripCommand, roofGrips, type Pull, type RoofGrip } from '../src/app/roof-grips.ts';
import { RoofHandles } from '../src/app/tool-roof-handles.ts';
import { HouseDocument } from '../src/core/document.ts';
import { roofInfo } from '../src/core/ops/roof.ts';
import { rawRoofs, roofAt } from '../src/core/roof-level.ts';

const box = (id: string, x: number, more = '') => `  - id: ${id}
    z: 0${more}
    walls:
      - {from: [${x}, 0], to: [${x + 8}, 0], outer: true, thickness: 0.2}
      - {from: [${x + 8}, 0], to: [${x + 8}, 6], outer: true, thickness: 0.2}
      - {from: [${x + 8}, 6], to: [${x}, 6], outer: true, thickness: 0.2}
      - {from: [${x}, 6], to: [${x}, 0], outer: true, thickness: 0.2}
`;
const list = (pad: string) => [
  '# the big one', '- name: Main   # keep me', '  type: gable', '  pitch: 42   # as built',
  '  dormers: [{side: s, at: 3, width: 1.4}]', '  windows: [{side: n, at: 5, up: 1, width: 0.8, height: 1, entity: binary_sensor.top}]',
  '- {name: Hip, floor: ground, type: hip, rect: [10, 0, 16, 4], pitch: 25}',
  '- {name: Flat, floor: ground, type: flat, rect: [10, 6, 14, 9]}',
  '- {name: Lean, floor: ground, type: shed, rect: [2, 6, 6, 8], low: n, pitch: 10, eave: 2.2} # lean',
  '- {name: Wing, floor: ground, type: gable, rect: [8, 1, 10, 4], ridge: x, pitch: 20, joins: Main}',
  '- {name: Annex, floor: annex, type: gable, pitch: 30}',
].map((l) => pad + l).join('\n') + '\n';
const floors = box('ground', 0) + box('annex', 30, '\n    building: Annex');
const forms: Record<string, string> = {
  'site.roofs': `house: A\nsite:\n  roofs:\n${list('    ').replace('- name: Main', '- floor: ground\n      name: Main')}floors:\n${floors}`,
  'top.roofs': `house: B\nfloors:\n${floors}  - id: top\n    kind: roof\n    roofs:\n${list('      ').replace('- name: Main', '- floor: ground\n        name: Main')}`,
};
const pull = (by: [number, number], o: Partial<Pull> = {}): Pull => ({ by, up: 0, step: 0.1, reach: 0, ...o });

/** As much of an editor as the roof's actions and handles use, in the plan at the roof level. */
function editor(text: string, over: Record<string, unknown> = {}) {
  const doc = HouseDocument.parse(text), states = new ObjectStates();
  const el = { append() {}, style: {} as Record<string, string>, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const ed: any = {
    doc, states, selected: [] as any[], gridStep: 0.1, said: [] as string[], trialHouse: null, lives: [] as unknown[],
    get selection() { return this.selected[0] ?? null; },
    get house() { return doc.house(); },
    get raw() { return doc.raw(); },
    select(s: any) { this.selected = s ? [s] : []; },
    selectionFrom: ({ src }: { src: string }) => ({ kind: 'roof', src, path: doc.pathOf(src), label: 'Roof' }),
    edit(fn: (d: HouseDocument) => void) { fn(doc); return true; },
    toast(s: string) { this.said.push(s); }, live(c: unknown) { this.lives.push(c); }, emit() {}, on() {},
    pickSelection(ev: any) { const src = roofPick(doc.house(), [ev.clientX / 100, -ev.clientY / 100]); return src ? this.selectionFrom({ src }) : null; },
    // 100 pixels a metre, y up
    vp: { el, mode: 'plan', roof: true, site: false, floor: 0, floorZ: () => 0, otherRoof: () => false, requestRender() {}, metresPerPixel: () => 0.01,
      toScreen: ([x, y]: number[]) => [x! * 100, -y! * 100], floorPoint: (ev: any) => [ev.clientX / 100, -ev.clientY / 100], groundAxes: () => ({ right: [1, 0], up: [0, 1] }), ...over },
  };
  return ed;
}
const quiet = new Proxy({}, { get: () => () => {} });
class Handles extends RoofHandles { protected override get ov(): any { return quiet; } }
function handles(ed: any): Handles {
  (globalThis as any).document ??= { createElement: () => ({ append() {}, appendChild: (x: unknown) => x, style: {}, dataset: {} }) };
  return new Handles(ed, () => true, true);
}
const at = (x: number, y: number) => ({ clientX: x * 100, clientY: -y * 100, shiftKey: false, altKey: false, pointerType: 'mouse' }) as PointerEvent;

for (const [prefix, text] of Object.entries(forms)) describe(prefix, () => {
  const roofs = (d: HouseDocument) => rawRoofs(d.raw());

  test('every roof has handles for its size and its eaves, and what each comes to is taken', () => {
    const doc = HouseDocument.parse(text), house = doc.house();
    house.site.roofs.forEach((roof, i) => {
      const grips = roofGrips(house, i, true), kinds = grips.map((g) => g.kind);
      expect(kinds.filter((k) => k === 'size')).toHaveLength(4);
      expect(kinds).toContain('overhang');
      expect(kinds).toContain('move');
      expect(kinds.includes('pitch')).toBe(roof.type !== 'flat');
      const n = grips.find((g) => g.kind === 'size' && g.side === 'n')!, was = roofInfo(house, i)!.rect, d = doc.clone();
      applyCommands(d, [gripCommand(house, doc.raw(), i, n, pull([5, 0.31]))!]);
      const rect = roofInfo(d.house(), i)!.rect;
      expect([rect[0], rect[1], rect[2]]).toEqual([was[0], was[1], was[2]]);     // the other sides stay
      expect(rect[3] - rect[1]).toBeCloseTo(was[3] - was[1] + 0.3, 1);
    });
  });

  test('a drag on the selected roof moves it, one on a side sizes it, another roof is left alone', () => {
    const ed = editor(text), h = handles(ed);
    expect(h.down(at(4, 7.5))).toBe(false);                         // nothing selected: the view moves
    ed.select(ed.selectionFrom({ src: `${prefix}[3]` }));
    expect(h.down(at(12, 7))).toBe(false);                          // the flat roof is not the selected one
    expect(h.down(at(3, 7.2))).toBe(true);
    h.drag(at(3.52, 7.2));
    expect(ed.lives.at(-1)).toEqual([{ op: 'roof.move', roof: `${prefix}[3]`, by: [0.5, 0] }]);
    h.up(at(3.52, 7.2), true);
    expect(roofs(ed.doc)[3].rect).toEqual([2.5, 6, 6.5, 8]);
    expect(ed.selection.src).toBe(`${prefix}[3]`);
    const north = roofGrips(ed.house, 3).find((g) => g.kind === 'size' && g.side === 'n')!;
    expect(h.down(at(north.at[0], north.at[1]))).toBe(true);
    h.drag(at(north.at[0], north.at[1] + 0.4));
    h.cancel();                                                     // Escape: as it was
    expect(roofs(ed.doc)[3].rect).toEqual([2.5, 6, 6.5, 8]);
    h.down(at(north.at[0], north.at[1]));
    h.drag(at(north.at[0], north.at[1] + 0.4));
    h.up(at(north.at[0], north.at[1] + 0.4), true);
    expect(roofs(ed.doc)[3].rect).toEqual([2.5, 6, 6.5, 8.4]);
    expect(ed.doc.toString()).toContain('# lean');
    ed.states.lock(ed.raw, [ed.selection]);
    expect(h.down(at(4, 7.2))).toBe(false);
  });

  test('a roof over the outer walls moves with what is on it; comments, names and place stay', () => {
    const doc = HouseDocument.parse(text);
    applyCommands(doc, [{ op: 'roof.move', roof: `${prefix}[0]`, by: [1, 0.5] }]);
    expect(roofs(doc)[0]).toMatchObject({ name: 'Main', rect: [0.9, 0.4, 9.1, 6.6], dormers: [{ side: 's', at: 4 }], windows: [{ side: 'n', at: 6, up: 1 }] });
    for (const c of ['# the big one', '# keep me', '# as built', '# lean']) expect(doc.toString()).toContain(c);
    applyCommands(doc, [{ op: 'roof.set', roof: 'Main', rect: null }]);       // back over the walls
    expect(roofs(doc)[0].rect).toBeUndefined();
    applyCommands(doc, [{ op: 'roof.set', roof: 'Main', rect: [0, 0, 8.5, 6] }]);
    expect(doc.toString()).toContain('# keep me');                              // a new key does not rewrite the entry
  });

  test('turning takes the ridge, the low side and the dormers along; four turns are none', () => {
    const doc = HouseDocument.parse(text);
    expect(() => applyCommands(doc.clone(), [{ op: 'roof.turn', roof: 'Main', deg: 90 }])).toThrow(/neither end of it lies under/);   // the wing would hang in the air
    applyCommands(doc, [{ op: 'roof.set', roof: 'Wing', joins: null }]);
    const before = doc.house().site.roofs.map((r, i) => ({ r: r.dormers, info: roofInfo(doc.house(), i) }));
    applyCommands(doc, [0, 1, 2, 3, 5].map((i): EditCommand => ({ op: 'roof.turn', roof: `${prefix}[${i}]`, deg: 90 })));
    const house = doc.house();
    expect(house.site.roofs[3]!.low).toBe('w');
    expect(roofInfo(house, 3)!.rect).toEqual([3, 5, 5, 9]);
    expect(roofInfo(house, 0)!.axis).toBe('y');
    expect(house.site.roofs[0]!.dormers![0]).toMatchObject({ side: 'e', at: 2 });
    for (let k = 0; k < 3; k++) applyCommands(doc, [0, 1, 2, 3, 5].map((i): EditCommand => ({ op: 'roof.turn', roof: `${prefix}[${i}]`, deg: 90 })));
    expect(doc.house().site.roofs.map((r, i) => ({ r: r.dormers, info: roofInfo(doc.house(), i) }))).toEqual(before);
    expect(() => applyCommands(doc, [{ op: 'roof.turn', roof: 'Main', deg: 45 }])).toThrow(/90 degrees/);
  });

  test('the keys and the menu: turn, duplicate, a step with the arrows, delete', () => {
    const ed = editor(text);
    expect(turnRoof(ed, 90)).toBe(false);
    ed.select(ed.selectionFrom({ src: `${prefix}[0]` }));
    expect(duplicateRoof(ed)).toBe(true);
    expect(ed.selection.src).toBe(`${prefix}[6]`);
    expect(roofs(ed.doc)[6]).toMatchObject({ name: 'Main 2', type: 'gable', dormers: [{ at: 3.5 }] });
    expect(roofs(ed.doc)[6].windows[0].entity).toBeUndefined();       // a link to Home Assistant is not copied
    expect(nudgeRoof(ed, { key: 'ArrowRight', shiftKey: false, altKey: false } as KeyboardEvent)).toBe(true);
    expect(roofs(ed.doc)[6].rect[0]).toBe(0.5);
    // the wing runs into Main: it stands by itself when Main goes
    ed.select(ed.selectionFrom({ src: `${prefix}[0]` }));
    applyCommands(ed.doc, partDeletion(ed, ed.selection)!);
    expect(roofs(ed.doc).map((r) => r.name)).toEqual(['Hip', 'Flat', 'Lean', 'Wing', 'Annex', 'Main 2']);
    expect(roofs(ed.doc)[3].joins).toBeUndefined();
    ed.select(ed.selectionFrom({ src: `${prefix}[5].dormers[0]` }));
    expect(selectedRoof(ed)).toBeNull();
    applyCommands(ed.doc, partDeletion(ed, ed.selection)!);
    expect(roofs(ed.doc)[5].dormers).toBeUndefined();
  });

  test('another building\'s roof has no handles until that building is on screen', () => {
    const ed = editor(text, { otherRoof: (i: number) => i !== 5 }), h = handles(ed);
    ed.select(ed.selectionFrom({ src: `${prefix}[3]` }));
    expect(h.down(at(3, 7.2))).toBe(false);
    ed.select(ed.selectionFrom({ src: `${prefix}[5]` }));
    expect(h.down(at(32, 1.5))).toBe(true);
  });

  test('a click takes the roof under it also when one before it is hidden', () => {
    const doc = HouseDocument.parse(text), states = new ObjectStates();
    states.hide(doc.raw(), [{ kind: 'roof', path: doc.pathOf(`${prefix}[1]`), src: `${prefix}[1]`, label: 'Roof' }]);
    expect(roofPick(states.shown(doc.house()), [3, 7.5])).toBe(`${prefix}[3]`);
  });
});

test('an old single site.roof: its dormers are parts of it', () => {
  expect(roofAt(['site', 'roof', 'dormers', 1])).toEqual({ i: 0, k: 1 });
  expect(roofAt(['site', 'roof'])).toEqual({ i: 0 });
});

test('a side snaps to a wall face, and Alt lets go', () => {
  const doc = HouseDocument.parse(forms['top.roofs']!), house = doc.house();
  const e: RoofGrip = roofGrips(house, 3).find((g) => g.kind === 'size' && g.side === 'e')!;
  expect(gripCommand(house, doc.raw(), 3, e, pull([2.04, 0], { reach: 0.1 }))).toMatchObject({ rect: [2, 6, 8, 8] });
  expect(gripCommand(house, doc.raw(), 3, e, pull([2.04, 0], { step: 0 }))).toMatchObject({ rect: [2, 6, 8.04, 8] });
});

test('away from the roof level the menu goes there', () => {
  const c = { on: 'selection' as const, kinds: ['roof'], duplicable: true, turnable: true, locked: 'none' as const, hidden: 0, isolated: false, canPaste: false, atPoint: true };
  expect(menuEntries({ ...c, level: 'site' }).map((e) => e.id)).toContain('edit-roof');
  expect(menuEntries({ ...c, level: 'roof' }).map((e) => e.id)).toEqual(['turn', 'turn-back', 'duplicate', 'delete', 'lock', 'frame', 'properties']);
});

test('a gambrel roof has the same handles, and turns with its ridge (#871)', () => {
  const doc = HouseDocument.parse(forms['top.roofs']!.replace('name: Flat, floor: ground, type: flat, rect: [10, 6, 14, 9]', 'name: Mansion, floor: ground, type: gambrel, rect: [10, 6, 14, 9], pitch: 30, lower_pitch: 65, overhang: {eaves: 0.3, gables: 0.1}'));
  const house = doc.house(), i = house.site.roofs.findIndex((r) => r.type === 'gambrel'), grips = roofGrips(house, i), info = roofInfo(house, i)!;
  expect(grips.map((g) => g.kind)).toEqual(['pitch', 'overhang', 'size', 'size', 'size', 'size']);
  expect(grips[1]!.at[2]).toBeCloseTo(info.eave - 0.3 * Math.tan((65 * Math.PI) / 180), 3);
  expect(grips.find((g) => g.kind === 'size' && g.side === 'e')!.at[0]).toBeCloseTo(14.1, 3);
  expect(gripCommand(house, doc.raw(), i, grips[0]!, pull([0, 0], { up: 4000 }))).toMatchObject({ pitch: 64 });
  applyCommands(doc, [{ op: 'roof.turn', roof: 'Mansion', deg: 90 } as EditCommand]);
  expect(roofInfo(doc.house(), i)!.axis).toBe(info.axis === 'x' ? 'y' : 'x');
});

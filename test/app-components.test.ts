// Components and opening styles in the editor (#547): which components fit a thing, its inherited and overridden
// keys (component-logic.ts and core/inherit.ts), use counts, the house's styles in the style picker, making a
// component from a selection, and component.use's per-key reset. A small fictional house.

import { describe, expect, test } from 'bun:test';
import { HouseDocument } from '../src/core/index.ts';
import { inherited } from '../src/core/inherit.ts';
import { stageCommands } from '../src/app/commands.ts';
import {
  componentChoices, componentFields, componentId, componentUseCounts, isHolderPath, makeComponentCommands, mergedThing, parseValue, sharedKeys,
  styleChoices, styleUseCounts, uidAt,
} from '../src/app/component-logic.ts';

const HOUSE = `house: Component test
components:
  oak_box: {type: box, material: oak, size: [1, 0.5, null]}
  any: {material: white}
  shelf: {like: oak_box, z: 1.2}
opening_styles:
  front: {like: flush, handle: false}
floors:
  - id: main
    name: Main
    z: 0
    rooms: []
    walls:
      - {from: [0, 0], to: [6, 0], outer: true, openings: [{type: door, offset: 1, style: front}, {type: window, offset: 3}]}
    furniture:
      - {type: box, name: Crate, at: [1, 1], component: oak_box, material: "#ff0000"}
      - {type: box, name: Crate two, at: [2, 1], component: oak_box}
      - {type: sofa, name: Sofa, at: [3, 2], material: grey, size: [2, 0.9, 0.8]}
      - {type: sofa, name: Sofa two, at: [4, 2], material: grey, size: [2, 0.9, 0.8]}
`;
const doc = () => HouseDocument.parse(HOUSE);
const raw = () => doc().raw();
const crate = ['floors', 0, 'furniture', 0];

describe('component logic', () => {
  test('holders, uids and the components that fit', () => {
    expect(isHolderPath(crate)).toBe(true);
    expect(isHolderPath(['floors', 0, 'walls', 0])).toBe(false);
    expect(isHolderPath(['site', 'features', 2])).toBe(true);
    expect(uidAt(raw(), crate)).toBeString();
    expect(componentChoices(raw(), 'box').map((c) => c.id)).toEqual(['oak_box', 'any', 'shelf']);
    expect(componentChoices(raw(), 'sofa').map((c) => c.id)).toEqual(['any']);
  });

  test('a thing shows merged values; own keys are overrides', () => {
    const r = raw(), item = r.floors[0].furniture[0];
    expect(mergedThing(r, item)).toMatchObject({ material: '#ff0000', size: [1, 0.5, null] });
    expect(componentFields(r, item)).toEqual([{ key: 'material', value: '#ff0000', own: true }, { key: 'size', value: [1, 0.5, null], own: false }]);
    expect(componentFields(r, r.floors[0].furniture[2])).toEqual([]);
  });

  test('the inspector fields say a value comes from the component, or is set over it', () => {
    const r = raw();
    expect(inherited(r, crate, 'material')).toMatchObject({ set: true, value: '#ff0000', back: { from: 'component', key: 'oak_box', value: 'oak' } });
    expect(inherited(r, ['floors', 0, 'furniture', 1], 'material')).toMatchObject({ set: false, value: 'oak', from: 'component' });
    expect(inherited(r, ['floors', 0, 'furniture', 2], 'material')?.from).not.toBe('component');
  });

  test('use counts and styles', () => {
    expect(componentUseCounts(raw()).get('oak_box')).toEqual({ uses: 2, likes: 1 });
    expect(componentUseCounts(raw()).get('any')).toEqual({ uses: 0, likes: 0 });
    expect(styleUseCounts(raw()).get('front')).toEqual({ uses: 1, likes: 0 });
    const doors = styleChoices(raw(), 'door');
    expect(doors[0]).toMatchObject({ id: 'front', house: true });
    expect(doors.some((d) => d.id === 'flush' && !d.house)).toBe(true);
    expect(styleChoices(raw(), 'window').some((d) => d.id === 'front')).toBe(false);
  });

  test('ids and values', () => {
    expect(componentId('Grey Sofa', [])).toBe('grey_sofa');
    expect(componentId('Grey sofa', ['grey_sofa'])).toBe('grey_sofa_2');
    expect(componentId('Åsa bänk', [])).toBe('asa_bank');
    expect(componentId('!!', [])).toBe('component');
    expect([parseValue(''), parseValue('0.5'), parseValue('true'), parseValue('[1, 2]'), parseValue('oak')]).toEqual([null, 0.5, true, [1, 2], 'oak']);
  });

  test('make a component from a selection: shared keys go in, the things follow it', () => {
    const r = raw(), paths = [['floors', 0, 'furniture', 2], ['floors', 0, 'furniture', 3]];
    expect(sharedKeys(r, paths.map((p) => r.floors[0].furniture[p[3] as number]))).toEqual({ material: 'grey', size: [2, 0.9, 0.8] });
    const cmds = makeComponentCommands(r, paths, 'grey_sofa')!;
    expect(cmds[0]).toMatchObject({ op: 'component.add', id: 'grey_sofa', type: 'sofa', keys: { material: 'grey' } });
    const out = stageCommands(HOUSE, cmds).document.raw();
    expect(out.components.grey_sofa).toEqual({ type: 'sofa', material: 'grey', size: [2, 0.9, 0.8] });
    expect(out.floors[0].furniture[2]).toEqual({ type: 'sofa', name: 'Sofa', at: [3, 2], component: 'grey_sofa' });
    expect(makeComponentCommands(r, [['floors', 0, 'walls', 0]], 'x')).toBeNull();
  });

  test('component.use resets just the keys it is given', () => {
    const r = stageCommands(HOUSE, [{ op: 'item.set', id: uidAt(raw(), crate)!, size: [2, 0.5, 0.3] },
      { op: 'component.use', id: 'oak_box', items: [uidAt(raw(), crate)!], reset: ['material'] }] as any);
    expect(r.document.raw().floors[0].furniture[0]).toMatchObject({ component: 'oak_box', size: [2, 0.5, 0.3] });
    expect(r.document.raw().floors[0].furniture[0].material).toBeUndefined();
    expect((r.changes as any[]).at(-1).items[0].overrides).toEqual(['size']);
    const r2 = stageCommands(r.document.toString(), [{ op: 'component.use', id: 'oak_box', items: [uidAt(raw(), crate)!], reset: ['size'] }] as any);
    expect(r2.document.raw().floors[0].furniture[0].size).toBeUndefined();
  });
});

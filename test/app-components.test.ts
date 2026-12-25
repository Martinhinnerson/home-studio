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

// #549 and #222 slice 3 in the editor: lamps, devices, stairs and railing slots as holders, typed key controls, and
// the writes the inspector makes. The public slice-3 fixture.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  colourHex, detachRailingCommands, hexColour, holderFields, holderOf, keyControl, makeableKind, overrideKey, railingSlotOf,
  setKeyCommands, unitRows, unitsValue,
} from '../src/app/component-logic.ts';
import { menuEntries } from '../src/app/context-entries.ts';

const S3 = readFileSync(join(import.meta.dir, 'fixtures/components/slice3.yaml'), 'utf8');
const s3 = () => HouseDocument.parse(S3).raw();
const stage3 = (cmds: unknown[]) => stageCommands(S3, cmds as any);

describe('lamps, devices, stairs and railings in the editor (#549)', () => {
  test('holders by kind, with the railing slot and owner', () => {
    expect(holderOf(['floors', 0, 'lamps', 1])).toEqual({ kind: 'lamp' });
    expect(holderOf(['floors', 0, 'devices', 0])).toEqual({ kind: 'thing' });
    expect(holderOf(['floors', 0, 'stairs', 0])).toEqual({ kind: 'stair' });
    expect(holderOf(['floors', 1, 'balconies', 0, 'railing'])).toEqual({ kind: 'railing', slot: 'balcony', owner: ['floors', 1, 'balconies', 0] });
    expect(holderOf(['floors', 1, 'voids', 0, 'guard'])?.slot).toBe('void');
    expect(holderOf(['floors', 0, 'stairs', 0, 'railing'])?.slot).toBe('stair');
    expect(holderOf(['site', 'features', 0, 'railing'])?.slot).toBe('deck');
    expect(holderOf(['floors', 1, 'balconies', 0])).toBeNull();
    expect(isHolderPath(['floors', 0, 'lamps', 0])).toBe(true);
    const r = s3();
    expect(railingSlotOf(r, ['site', 'features', 0])).toEqual(['site', 'features', 0, 'railing']);
    expect(railingSlotOf(r, ['floors', 1, 'voids', 0])).toEqual(['floors', 1, 'voids', 0, 'guard']);
    expect(railingSlotOf(r, ['floors', 0, 'furniture', 0])).toBeNull();
    expect(uidAt(r, ['floors', 0, 'stairs', 0])).toBe('ground.stairs[0]');
    expect(uidAt(r, ['floors', 1, 'balconies', 0, 'railing'])).toBe('upper.balconies[0]');
    expect(uidAt(r, ['site', 'features', 0, 'railing'])).toBe(uidAt(r, ['site', 'features', 0]));
    expect(uidAt(r, ['floors', 0, 'lamps', 1])).toBe('ground:lamp:sofa');
  });

  test('choices by kind; merged values and fields for a lamp and a railing', () => {
    const r = s3();
    expect(componentChoices(r, undefined, 'lamp').map((c) => c.id)).toEqual(['pendant']);
    expect(componentChoices(r, undefined, 'stair').map((c) => c.id)).toEqual(['oak_stair']);
    expect(componentChoices(r, undefined, 'railing').map((c) => c.id)).toEqual(['steel_rail']);
    expect(componentChoices(r, 'speaker').map((c) => c.id)).toEqual(['speaker']);
    expect(mergedThing(r, r.floors[0].lamps[1], 'lamp')).toMatchObject({ kind: 'pendant', z: 2.1, watts: 6 });
    expect(holderFields(r, ['floors', 0, 'lamps', 1]).find((f) => f.key === 'z')).toEqual({ key: 'z', value: 2.1, own: true });
    expect(holderFields(r, ['floors', 1, 'balconies', 0, 'railing']).find((f) => f.key === 'height')).toEqual({ key: 'height', value: 1.1, own: true });
    expect(holderFields(r, ['floors', 1, 'voids', 0, 'guard']).map((f) => [f.key, f.own])).toEqual([['style', false], ['height', false], ['material', false]]);
  });

  test('a key written on a lamp, a stair, a device and each railing slot, through the ops', () => {
    const r = s3();
    const cmds = [
      ...setKeyCommands(r, ['floors', 0, 'lamps', 0], 'watts', 9),
      ...setKeyCommands(r, ['floors', 0, 'stairs', 0], 'material', 'walnut'),
      ...setKeyCommands(r, ['floors', 0, 'devices', 0], 'material', 'white'),
      ...setKeyCommands(r, ['floors', 1, 'balconies', 0, 'railing'], 'height', null),
      ...setKeyCommands(r, ['floors', 1, 'voids', 0, 'guard'], 'height', 1.2),
      ...setKeyCommands(r, ['site', 'features', 0, 'railing'], 'material', 'white'),
    ];
    expect(cmds.map((c: any) => c.op)).toEqual(['lamp.set', 'stair.set', 'device.set', 'balcony.set', 'void.set', 'feature.set']);
    const out = stage3(cmds).document.raw();
    expect(out.floors[0].lamps[0].watts).toBe(9);
    expect(out.floors[0].stairs[0]).toMatchObject({ component: 'oak_stair', material: 'walnut' });
    expect(out.floors[0].devices[0]).toMatchObject({ component: 'speaker', material: 'white' });
    expect(out.floors[1].balconies[0].railing).toEqual({ component: 'steel_rail' });
    expect(out.floors[1].voids[0].guard).toEqual({ component: 'steel_rail', height: 1.2 });
    expect(out.site.features[0].railing).toEqual({ component: 'steel_rail', material: 'white' });
    expect(() => stage3(cmds).document.house()).not.toThrow();
  });

  test('a stair railing\'s material is the stair\'s own railing_material; a railing detaches keeping its look', () => {
    const withOwn = stageCommands(S3, [{ op: 'stair.set', stair: 'ground.stairs[0]', component: null, railing: { component: 'steel_rail', side: 'left' }, railing_material: 'walnut' }] as any).document;
    const r = withOwn.raw(), slot = ['floors', 0, 'stairs', 0, 'railing'];
    expect(holderFields(r, slot).find((f) => f.key === 'material')).toEqual({ key: 'material', value: 'walnut', own: true });
    expect(overrideKey(r, slot, 'material')).toBe('railing_material');
    expect(setKeyCommands(r, slot, 'material', 'oak')).toEqual([{ op: 'stair.set', stair: 'ground.stairs[0]', railing_material: 'oak' } as any]);
    const before = HouseDocument.parse(S3).house();
    const off = stage3([...detachRailingCommands(s3(), ['site', 'features', 0, 'railing']), ...detachRailingCommands(s3(), ['floors', 1, 'voids', 0, 'guard'])]).document;
    expect(off.raw().site.features[0].railing).toEqual({ style: 'bars', height: 1.0, material: '#2b2f33' });
    expect(off.raw().floors[1].voids[0].guard).toEqual({ height: 1.0, material: '#2b2f33' });
    expect(off.house().site.features![0].railing).toEqual(before.site.features![0].railing);
  });

  test('a component from two lamps is a lamp component; only one kind at a time', () => {
    const r = s3(), lamps = [['floors', 0, 'lamps', 0], ['floors', 0, 'lamps', 1]];
    expect(makeableKind(lamps)).toBe('lamp');
    expect(makeableKind([lamps[0]!, ['floors', 0, 'furniture', 0]])).toBeNull();
    expect(makeableKind([['floors', 1, 'balconies', 0, 'railing']])).toBeNull();
    const cmds = makeComponentCommands(r, lamps, 'my_pendant')!;
    expect(cmds[0]).toMatchObject({ op: 'component.add', type: 'lamp', keys: { kind: 'pendant', watts: 6 } });
    expect((cmds[0] as any).keys.entity).toBeUndefined();
    const out = stage3(cmds).document.raw();
    expect(out.floors[0].lamps.map((l: any) => l.component)).toEqual(['my_pendant', 'my_pendant']);
  });

  test('typed controls by key, value and where it is', () => {
    const c = (key: string, value: unknown, type?: string) => keyControl(key, value, { lib: 'component', type }).kind;
    const st = (key: string, value: unknown) => keyControl(key, value, { lib: 'opening_style', kind: 'door' });
    expect([c('height', 1), c('plinth', 0.12), c('z', undefined), c('watts', 6), c('doors', 3)]).toEqual(['length', 'length', 'length', 'number', 'number']);
    expect([c('material', 'oak'), c('worktop', 'oak'), c('frame', 'steel'), c('under_material', undefined)]).toEqual(['material', 'material', 'material', 'material']);
    expect([c('sink', true), c('upper', undefined), c('size', [1, 0.5, null]), c('units', [0.6, { w: 0.6, kind: 'tall' }]), c('color', [1, 0.85, 0.6])]).toEqual(['bool', 'bool', 'size', 'units', 'colour']);
    expect(keyControl('style', 'bars', { lib: 'component', type: 'railing' })).toEqual({ kind: 'enum', options: ['picket', 'board', 'panel', 'mesh', 'glass', 'bars'] });
    expect((keyControl('style', undefined, { lib: 'component', type: 'fence' }) as any).options).not.toContain('bars');
    expect((keyControl('handle', 'bar', { lib: 'component', type: 'kitchen' }) as any).options).toEqual(['bar', 'knob', 'none']);
    expect((keyControl('kind', 'pendant', { lib: 'component', type: 'lamp' }) as any).options).toContain('chandelier');
    expect((keyControl('kind', 'speaker', { lib: 'component', type: 'speaker' }) as any).options).toContain('screen');
    expect([c('railing', { component: 'steel_rail' }), c('model', 'library:x'), c('under', 'solid')]).toEqual(['json', 'text', 'text']);
    expect(st('kind', 'door')).toEqual({ kind: 'enum', options: ['door', 'window'] });
    expect([st('handle', false).kind, st('frame', 0.05).kind, st('stile', 0.1).kind, st('cols', 2).kind]).toEqual(['bool', 'length', 'length', 'number']);
    expect(st('casing', { width: 0.07 })).toEqual({ kind: 'group', keys: ['width', 'inside', 'outside', 'material'], off: true });
    expect(st('threshold', undefined)).toMatchObject({ kind: 'group', off: false });
    expect(st('bands', [{ fill: 'glass', share: 1 }]).kind).toBe('json');
  });

  test('kitchen units and light colours round-trip', () => {
    const units = [{ w: 0.8, kind: 'corner' }, 0.6, { w: 0.4, kind: 'drawers', drawers: 4 }];
    expect(unitRows(units)).toEqual([{ w: 0.8, kind: 'corner' }, { w: 0.6, kind: 'door' }, { w: 0.4, kind: 'drawers', drawers: 4 }]);
    expect(unitsValue(unitRows(units))).toEqual(units);
    expect(colourHex([1, 0.85, 0.6])).toBe('#ffd999');
    expect(hexColour('#ffd999')).toEqual([1, 0.851, 0.6]);
  });

  test('the canvas menu offers Make a component when the selection can become one', () => {
    const base = { on: 'selection' as const, kinds: ['item'], duplicable: true, turnable: false, locked: 'none' as const, level: 'floor' as const, hidden: 0, isolated: false, canPaste: false, atPoint: true };
    expect(menuEntries({ ...base, componentable: true }).some((e) => e.id === 'make-component')).toBe(true);
    expect(menuEntries(base).some((e) => e.id === 'make-component')).toBe(false);
    expect(menuEntries({ ...base, componentable: true, locked: 'all' }).find((e) => e.id === 'make-component')?.held).toBe(true);
  });
});

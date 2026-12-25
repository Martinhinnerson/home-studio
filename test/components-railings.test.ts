// Components, slice 3 (#222): railing components on decks, balconies, stairs and voids; stair components (their
// look, never their geometry); lamp and device components (never entity, name or position); the ops and `query uses`
// over them. Public fixture only (test/fixtures/components).

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HouseDocument, normalize } from '../src/core/index.ts';
import { validate } from '../src/core/validate.ts';
import { unrecognized } from '../src/core/unrecognized.ts';
import { componentHolders, expandComponents } from '../src/core/components.ts';
import { definitionUses } from '../src/core/ops/component.ts';
import { build, writeHouseGlb } from '../src/build.ts';
import { stageCommands } from '../src/app/commands.ts';

const text = readFileSync(join(import.meta.dir, 'fixtures/components/slice3.yaml'), 'utf8');
const raw0 = () => HouseDocument.parse(text).raw();
const fail = (m: string): never => { throw new Error(m); };
const house = (edit?: (raw: any) => void) => { const raw = raw0(); edit?.(raw); return normalize(raw); };
const problem = (edit: (raw: any) => void) => { try { house(edit); } catch (e) { return (e as Error).message; } return ''; };
const lib = (p: string) => new Uint8Array(readFileSync(join(import.meta.dir, '../library', p.replace(/^library:/, ''))));
const glb = async (raw: any) => {
  const r = await build(normalize(raw), { readFile: async (p: string) => lib(p), now: new Date(0) });
  return Buffer.from(writeHouseGlb(r)).toString('latin1').replace(/"id":"[0-9a-f]{12}"/, '"id":"-"');
};
const stage = (cmds: unknown[], src = text) => stageCommands(src, cmds as any);
const err = (cmds: unknown[]) => { try { stage(cmds); } catch (e) { return (e as Error).message; } return ''; };

describe('railing, stair, lamp and device components', () => {
  test('the fixture is valid and strict-clean', () => {
    expect(validate(raw0())).toEqual([]);
    expect(unrecognized(raw0())).toEqual([]);
  });

  test('one railing component on a deck, a balcony (with an override), a stair and a void', () => {
    const h = house();
    expect(h.site.features![0].railing).toMatchObject({ style: 'bars', height: 1.0, material: '#2b2f33' });
    expect(h.floors[1].balconies![0].railing).toMatchObject({ style: 'bars', height: 1.1, material: '#2b2f33' });
    const st = h.floors[0].stairs[0] as any;
    expect(st).toMatchObject({ material: 'oak', under: 'solid', under_material: 'white', railing: 'right', railing_material: '#2b2f33', component: 'oak_stair' });
    expect(h.floors[1].voids![0]).toMatchObject({ guard: true, guard_height: 1.0, guard_material: '#2b2f33' });
    const well = h.floors[1].wells!.find((w) => w.src === 'upper.voids[0]')!;
    expect(well).toMatchObject({ height: 1.0, material: '#2b2f33' });
  });

  test('change the railing component once and every railing follows', () => {
    const h = house((r) => { r.components.steel_rail.material = 'white'; r.components.steel_rail.height = 0.95; });
    expect((h.site.features![0].railing as any).material).toBe('white');
    expect((h.floors[1].balconies![0].railing as any)).toMatchObject({ material: 'white', height: 1.1 });   // its own height stays
    expect((h.floors[0].stairs[0] as any).railing_material).toBe('white');
    expect(h.floors[1].voids![0]).toMatchObject({ guard_height: 0.95, guard_material: 'white' });
  });

  test('lamps and devices take their look; entity, name and position stay their own', () => {
    const h = house();
    const [a, b] = h.floors[0].lamps as any[];
    expect(a).toMatchObject({ kind: 'pendant', z: 1.9, watts: 6, entity: 'light.dining', at: [5.2, 2.5], component: 'pendant' });
    expect(b).toMatchObject({ kind: 'pendant', z: 2.1, entity: 'light.sofa' });
    expect(a.uid).toBe('ground:lamp:dining');
    const sp = h.floors[0].devices as any[];
    expect(sp.map((d) => [d.kind, d.material, d.entity, d.uid])).toEqual([['speaker', 'black', 'media_player.left', 'ground:speaker:speaker-left'], ['speaker', 'black', 'media_player.right', 'ground:speaker:speaker-right']]);
  });

  test('every problem names its place; a component never holds geometry, position or a binding', () => {
    expect(problem((r) => { r.components.oak_stair.steps = 12; })).toContain("components.oak_stair.steps: 'steps' is one stair's own");
    expect(problem((r) => { r.components.pendant.out = 'n'; })).toContain("components.pendant.out: 'out' is one lamp's own");
    expect(problem((r) => { r.components.steel_rail.sides = ['n']; })).toContain("components.steel_rail.sides: 'sides' is one railing's own");
    expect(problem((r) => { r.components.speaker.remaining = 'sensor.left_time'; })).toContain('binds one thing to Home Assistant');
    expect(problem((r) => { r.floors[0].stairs[0].component = 'run'; })).toContain("floors[0].stairs[0].component: 'run' is a kitchen component, not for a stair");
    expect(problem((r) => { r.floors[0].furniture[0].component = 'steel_rail'; })).toContain("'steel_rail' is a railing component; it goes on a railing");
    expect(problem((r) => { r.floors[1].balconies[0].railing.component = 'pendant'; })).toContain("floors[1].balconies[0].railing.component: 'pendant' is a lamp component, not for a railing");
    expect(problem((r) => { r.floors[0].lamps[0].component = 'nope'; })).toContain("floors[0].lamps[0].component: no component 'nope'");
    // a stair component without type: geometry keys are refused where it is used
    expect(problem((r) => { r.components.loose = { material: 'oak', rise: 2 }; r.floors[0].stairs[0].component = 'loose'; })).toContain("floors[0].stairs[0].component: component 'loose': 'rise' is one stair's own");
  });

  test('the house built with components is byte for byte the house with their keys written out', async () => {
    const flat = expandComponents(raw0(), fail);
    delete flat.components;
    for (const f of flat.floors) for (const l of ['stairs', 'lamps', 'devices', 'furniture']) for (const e of f[l] ?? []) delete e.component;
    expect(await glb(raw0())).toBe(await glb(flat));
  });

  test('every user is a holder (the editor counts them)', () => {
    const uses = componentHolders(raw0()).filter((h) => h.item.component).map((h) => `${h.kind}:${h.path.join('.')}`);
    expect(uses).toEqual([
      'thing:floors.0.furniture.0', 'thing:floors.0.devices.0', 'thing:floors.0.devices.1', 'lamp:floors.0.lamps.0', 'lamp:floors.0.lamps.1', 'stair:floors.0.stairs.0',
      'railing:floors.1.balconies.0.railing', 'railing:floors.1.voids.0.guard', 'railing:site.features.0.railing', 'railing:components.oak_stair.railing',
    ]);
  });
});

describe('ops over railings, stairs, lamps and devices', () => {
  test('query uses lists them, with their overrides', () => {
    const u = definitionUses(raw0(), 'steel_rail')!;
    expect(u.uses.map((x) => [x.ref, x.type, x.path, x.overrides])).toEqual([
      ['upper.balconies[0]', 'railing of a balcony', 'upper.balconies[0].railing', ['height']],
      ['upper.voids[0]', 'railing of a void', 'upper.voids[0].guard', []],
      ['site:deck:deck', 'railing of a deck', 'site.features[0].railing', []],
      ['components.oak_stair.railing', 'railing of a component', 'components.oak_stair.railing', []],
    ]);
    expect(definitionUses(raw0(), 'oak_stair')!.uses).toEqual([{ ref: 'ground.stairs[0]', type: 'stair', path: 'ground.stairs[0]', overrides: [] }]);
    expect(definitionUses(raw0(), 'pendant')!.uses.map((x) => [x.ref, x.overrides])).toEqual([['ground:lamp:dining', []], ['ground:lamp:sofa', ['z']]]);
  });

  test('rename follows nested railing uses; delete with detach keeps the build byte for byte', async () => {
    const r = stage([{ op: 'component.rename', id: 'steel_rail', to: 'dark_bars' }]);
    const raw = r.document.raw();
    expect(raw.components.oak_stair.railing.component).toBe('dark_bars');
    expect(raw.floors[1].voids[0].guard.component).toBe('dark_bars');
    expect(raw.site.features[0].railing.component).toBe('dark_bars');
    expect(err([{ op: 'component.delete', id: 'steel_rail' }])).toContain('used in 4 places');
    const d = stage([
      { op: 'component.delete', id: 'oak_stair', detach: true },
      { op: 'component.delete', id: 'steel_rail', detach: true },
      { op: 'component.delete', id: 'pendant', detach: true },
      { op: 'component.delete', id: 'speaker', detach: true },
      { op: 'component.delete', id: 'run', detach: true },
    ]).document.raw();
    expect(d.components).toBeUndefined();
    expect(d.floors[0].stairs[0]).toMatchObject({ material: 'oak', under: 'solid', railing: 'right', railing_material: '#2b2f33' });
    expect(d.floors[1].voids[0].guard).toEqual({ height: 1.0, material: '#2b2f33' });
    expect(d.floors[1].balconies[0].railing).toEqual({ style: 'bars', height: 1.1, material: '#2b2f33' });
    expect(d.floors[0].lamps[1]).toMatchObject({ kind: 'pendant', z: 2.1, watts: 6 });
    expect(await glb(d)).toBe(await glb(raw0()));
  });

  test('component.use puts a railing component into a railing, a stair component on a stair, a lamp component on a lamp', () => {
    const plain = text.replace('railing: {component: steel_rail, height: 1.1}}', 'railing: true}').replace(', component: oak_stair}', ', railing: left, railing_material: walnut}')
      .replace('guard: {component: steel_rail}}', 'guard: false}').replace('{entity: light.sofa, component: pendant, at: [3.0, 2.5], z: 2.1}', '{entity: light.sofa, kind: ceiling, at: [3.0, 2.5]}');
    const r = stage([
      { op: 'component.use', id: 'steel_rail', items: ['upper.balconies[0]', 'ground.stairs[0]', 'upper.voids[0]'] },
      { op: 'component.use', id: 'pendant', items: ['ground:lamp:sofa'] },
    ], plain);
    const raw = r.document.raw();
    expect(raw.floors[1].balconies[0].railing).toEqual({ component: 'steel_rail' });
    expect(raw.floors[0].stairs[0].railing).toEqual({ component: 'steel_rail', side: 'left' });   // keeps its side
    expect((r.changes as any[])[0].items.map((x: any) => x.overrides)).toEqual([[], ['railing_material'], []]);
    expect(raw.floors[1].voids[0].guard).toEqual({ component: 'steel_rail' });
    expect((r.changes as any[])[1].items[0].overrides).toEqual(['kind']);
    const h = r.document.house();
    expect((h.floors[0].stairs[0] as any)).toMatchObject({ railing: 'left', railing_material: 'walnut' });
    expect(h.floors[0].lamps[1]).toMatchObject({ kind: 'ceiling', z: 1.9 });
    const back = stage([{ op: 'component.use', id: 'pendant', items: ['ground:lamp:sofa'], reset: true }, { op: 'component.use', id: 'steel_rail', items: ['ground.stairs[0]'], reset: true }], r.document.toString());
    expect(back.document.house().floors[0].lamps[1]).toMatchObject({ kind: 'pendant' });
    expect((back.document.house().floors[0].stairs[0] as any).railing_material).toBe('#2b2f33');
    const s = stage([{ op: 'component.add', id: 'concrete', type: 'stair', keys: { material: 'concrete', under: 'solid' } }, { op: 'component.use', id: 'concrete', items: ['ground.stairs[0]'] }]);
    expect(s.document.raw().floors[0].stairs[0].component).toBe('concrete');
    expect(err([{ op: 'component.use', id: 'pendant', items: ['ground.stairs[0]'] }])).toContain('is for a lamp');
    expect(err([{ op: 'component.use', id: 'steel_rail', items: ['ground:lamp:dining'] }])).toContain('has no railing');
    // null: a railing detaches into what its place takes
    const n = stage([{ op: 'component.use', id: null, items: ['site:deck:deck', 'ground.stairs[0]', 'ground:lamp:dining'] }]).document.raw();
    expect(n.site.features[0].railing).toEqual({ style: 'bars', height: 1.0, material: '#2b2f33' });
    expect(n.floors[0].stairs[0].component).toBeUndefined();
    expect(n.floors[0].stairs[0]).toMatchObject({ material: 'oak', railing: { component: 'steel_rail', side: 'right' } });
    expect(n.floors[0].lamps[0]).toMatchObject({ kind: 'pendant', z: 1.9, entity: 'light.dining' });
  });

  test('stair.set, balcony.set, void.set, lamp.set and device.set take components', () => {
    const r = stage([
      { op: 'stair.set', stair: 'ground.stairs[0]', component: null, material: 'walnut', railing: { component: 'steel_rail', side: 'both' } },
      { op: 'balcony.set', balcony: 'upper.balconies[0]', railing: { component: 'steel_rail' } },
      { op: 'void.set', void: 'gallery', guard: { height: 1.05 } },
      { op: 'lamp.set', id: 'ground:lamp:sofa', component: null, kind: 'ceiling' },
      { op: 'lamp.add', floor: 'ground', kind: 'pendant', component: 'pendant', at: [6.5, 2.5], entity: 'light.third' },
      { op: 'device.set', id: 'ground:speaker:speaker-right', component: null },
    ]);
    const raw = r.document.raw();
    expect(raw.floors[0].stairs[0]).toMatchObject({ material: 'walnut', railing: { component: 'steel_rail', side: 'both' } });
    expect(raw.floors[0].stairs[0].component).toBeUndefined();
    expect(raw.floors[1].voids[0].guard).toEqual({ height: 1.05 });
    expect(raw.floors[0].lamps.at(-1)).toEqual({ entity: 'light.third', component: 'pendant', at: [6.5, 2.5] });
    expect(raw.floors[0].devices[1].component).toBeUndefined();
    expect(r.document.house().floors[0].lamps.at(-1)).toMatchObject({ kind: 'pendant', z: 1.9 });
    expect(err([{ op: 'stair.set', stair: 'ground.stairs[0]', component: 'pendant' }])).toContain('is for a lamp, not a stair');
    expect(err([{ op: 'balcony.set', balcony: 'upper.balconies[0]', railing: { component: 'pendant' } }])).toContain('is for a lamp, not a railing');
    expect(err([{ op: 'lamp.set', id: 'ground:lamp:sofa', component: 'oak_stair' }])).toContain('is for a stair, not a lamp');
  });
});

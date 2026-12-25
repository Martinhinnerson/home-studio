// Reusable components (#222): `components:` definitions that furniture, garden things and site features use with
// `component:`; overrides, `like`, the place of every problem, HA bindings staying per thing, the ops
// (component.* and opening_style.*), the kitchen run's new keys, and byte identity for files that use none.
// Public fixture only (test/fixtures/components).

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HouseDocument, normalize } from '../src/core/index.ts';
import { validate } from '../src/core/validate.ts';
import { unrecognized } from '../src/core/unrecognized.ts';
import { expandComponents, resolveComponents } from '../src/core/components.ts';
import { kitchenFronts, kitchenProblem } from '../src/geom/furniture-built-in.ts';
import { build, writeHouseGlb } from '../src/build.ts';
import { stageCommands } from '../src/app/commands.ts';

const text = readFileSync(join(import.meta.dir, 'fixtures/components/house.yaml'), 'utf8');
const raw0 = () => HouseDocument.parse(text).raw();
const fail = (m: string): never => { throw new Error(m); };
const house = (edit?: (raw: any) => void) => { const raw = raw0(); edit?.(raw); return normalize(raw); };
const thing = (h: ReturnType<typeof normalize>, name: string) => h.floors[0].furniture.find((f) => f.name === name)! as any;
const problem = (edit: (raw: any) => void) => { try { house(edit); } catch (e) { return (e as Error).message; } return ''; };
const lib = (p: string) => new Uint8Array(readFileSync(join(import.meta.dir, '../library', p.replace(/^library:/, ''))));
const glb = async (raw: any) => {
  const r = await build(normalize(raw), { readFile: async (p: string) => lib(p), now: new Date(0) });
  return Buffer.from(writeHouseGlb(r)).toString('latin1').replace(/"id":"[0-9a-f]{12}"/, '"id":"-"');
};

describe('components in the file', () => {
  test('the fixture is valid and strict-clean', () => {
    expect(validate(raw0())).toEqual([]);
    expect(unrecognized(raw0())).toEqual([]);
  });

  test('things take their component\'s keys under their own; like chains; size merges place by place', () => {
    const h = house();
    const run = thing(h, 'Kitchen run'), island = thing(h, 'Island');
    expect(run).toMatchObject({ material: '#3d5a4a', worktop: 'oak', handle: 'bar', plinth: 0.12, upper: false, units: [0.6, 0.4, 0.8, 0.6], component: 'run' });
    expect(run.size).toEqual([2.8, 0.62]);              // the run's length, the component's depth
    expect(island).toMatchObject({ material: '#3d5a4a', worktop: 'oak', hob: true });
    expect(island.plinth).toBeUndefined();               // `fronts` has no plinth; only `run` adds one
    expect(thing(h, 'Wall cabinet west')).toMatchObject({ model: 'kitchenCabinetUpperDouble', z: 1.45, size: [1.2, 0.34, 0.7] });
  });

  test('change one definition and every thing follows, except where a thing overrides it', () => {
    const h = house((r) => { r.components.fronts.material = 'white'; r.components.picket_fence.height = 1.2; r.floors[0].furniture[1].material = 'walnut'; });
    expect(thing(h, 'Kitchen run').material).toBe('white');
    expect(thing(h, 'Island').material).toBe('walnut');
    const fences = h.site.features!;
    expect(fences.map((f: any) => f.height)).toEqual([1.2, 1.4]);   // the east fence keeps its own height
    expect(fences.every((f: any) => f.style === 'picket' && !('component' in f))).toBe(true);
  });

  test('null on a thing drops the component\'s key there (the builder default)', () => {
    const h = house((r) => { r.floors[0].furniture[0].handle = null; });
    expect('handle' in thing(h, 'Kitchen run')).toBe(false);
  });

  test('HA bindings, names and ids stay per thing', () => {
    const h = house();
    expect(thing(h, 'Wall cabinet east').entity).toBe('binary_sensor.cabinet_door');
    expect(thing(h, 'Wall cabinet west').entity).toBeUndefined();
    expect(h.floors[0].furniture.map((f) => f.uid)).toEqual(['ground:kitchen:kitchen-run', 'ground:island:island', 'ground:box:wall-cabinet-west', 'ground:box:wall-cabinet-east']);
  });

  test('every problem names its place', () => {
    expect(problem((r) => { r.floors[0].furniture[0].component = 'nope'; })).toContain("floors[0].furniture[0].component: no component 'nope'");
    expect(problem((r) => { r.components.fronts.like = 'run'; })).toMatch(/components\.(fronts|run)\.like: a cycle/);
    expect(problem((r) => { r.components.fronts.entity = 'light.x'; })).toContain("components.fronts.entity: 'entity' belongs to each thing");
    expect(problem((r) => { r.components.fronts.at = [1, 1]; })).toContain('components.fronts.at:');
    expect(problem((r) => { r.components.run.like = 'gone'; })).toContain("components.run.like: no component 'gone'");
    expect(problem((r) => { r.floors[0].furniture[1].component = 'run'; })).toContain("floors[0].furniture[1].component: 'run' is a kitchen component, not for a island");
    expect(problem((r) => { r.site.features[0].component = 'run'; })).toContain('site.features[0].component');
    expect(problem((r) => { r.components.run.units = [0.6, 0.6, 0.6, 0.6, 0.6]; })).toMatch(/ground\.furniture\[0\]: units: the fronts add up to 3 m, more than the run's 2.8 m \(with component 'run'\)/);
    expect(problem((r) => { r.components['Bad id'] = { material: 'oak' }; })).toContain('components.Bad id:');
    expect(problem((r) => { r.components.wall_cabinet.material = 'no_such_paint'; })).toBe('');   // unknown materials are check's business
  });

  test('a file without components is the same object (nothing copied)', () => {
    const raw = { house: 'x', floors: [{ id: 'g', furniture: [{ type: 'box', at: [0, 0] }] }] };
    expect(expandComponents(raw, fail)).toBe(raw);
    expect(resolveComponents(undefined)).toEqual({ defs: {}, problems: [] });
  });

  test('a house built with components is byte for byte the house with their keys written out', async () => {
    const withComp = raw0();
    const flat = expandComponents(raw0(), fail);
    for (const f of flat.floors[0].furniture) delete f.component;
    delete flat.components;
    expect(await glb(withComp)).toBe(await glb(flat));
  });
});

describe('kitchen run keys', () => {
  test('units as widths from the left seen from the front, with a filler panel for what is left', () => {
    const fronts = kitchenFronts(2.8, [0.6, 0.4, 0.8, 0.6]);
    expect(fronts.length).toBe(5);
    expect(fronts[0][2]).toBe(false);                    // the filler at the -x end (the right seen from the front)
    expect(fronts[0][1]).toBeCloseTo(0.4, 9);
    expect(fronts.at(-1)![1]).toBeCloseTo(0.6, 9);       // the first width is at the +x end
    expect(fronts.at(-1)![0]).toBeCloseTo(1.1, 9);
    expect(kitchenFronts(2.4, 4).map((f) => f[1])).toEqual([0.6, 0.6, 0.6, 0.6]);
  });
  test('bad keys are refused', () => {
    expect(kitchenProblem({ size: [2], units: [1.5, 1] })).toContain('more than');
    expect(kitchenProblem({ plinth: 0.5 })).toContain('plinth');
    expect(kitchenProblem({ counter: 2 })).toContain('counter');
    expect(kitchenProblem({ handle: 'hook' })).toContain('bar, knob or none');
    expect(kitchenProblem({ units: 7, handle: 'knob', plinth: 0, counter: 0.95 })).toBeNull();
  });
  test('counter and plinth move the worktop and the toe kick; handles follow', async () => {
    const zs = async (keys: Record<string, unknown>) => {
      const raw = { house: 'k', floors: [{ id: 'g', walls: [[-2, -2, 2, -2], [2, -2, 2, 2], [2, 2, -2, 2], [-2, 2, -2, -2]], furniture: [{ type: 'kitchen', at: [0, 0], size: [1.2, 0.6, 0.9], upper: false, sink: false, hob: false, handle: 'bar', ...keys }] }] };
      const r = await build(normalize(raw), { readFile: async () => { throw new Error('no'); }, now: new Date(0) });
      let top = -Infinity;
      const walk = (n: any) => {
        if (n.extras?.src === 'g.furniture[0]' && n.mesh) for (const g of n.mesh.groups.values()) for (let i = 2; i < g.pos.length; i += 3) top = Math.max(top, g.pos[i]);
        (n.children ?? []).forEach(walk);
      };
      r.nodes.forEach(walk);
      return top;
    };
    expect(await zs({})).toBeCloseTo(0.91, 3);
    expect(await zs({ counter: 0.95 })).toBeCloseTo(0.95, 3);
  });
});

describe('component ops', () => {
  const stage = (cmds: unknown[]) => stageCommands(text, cmds as any);
  const err = (cmds: unknown[]) => { try { stage(cmds); } catch (e) { return (e as Error).message; } return ''; };

  test('component.set changes every user; the result counts them', () => {
    const r = stage([{ op: 'component.set', id: 'fronts', keys: { material: 'white', handle: null } }]);
    expect(r.document.raw().components.fronts).toEqual({ material: 'white', worktop: 'oak' });
    expect((r.changes as any[]).at(-1)).toMatchObject({ uses: 1 });
    const h = r.document.house();
    expect(thing(h, 'Island').material).toBe('white');
    expect('handle' in thing(h, 'Island')).toBe(false);
  });

  test('component.add checks the definition with its place; keys never hold placement or bindings', () => {
    expect(err([{ op: 'component.add', id: 'x', keys: { entity: 'light.a' } }])).toContain("'entity' belongs to each thing");
    expect(err([{ op: 'component.add', id: 'x', like: 'nope' }])).toContain("no component 'nope'");
    expect(err([{ op: 'component.add', id: 'fronts' }])).toContain('exists already');
    const r = stage([{ op: 'component.add', id: 'oak_wardrobe', type: 'wardrobe', keys: { material: 'oak', size: [null, 0.6, 2.1] } }]);
    expect(r.document.raw().components.oak_wardrobe).toEqual({ type: 'wardrobe', material: 'oak', size: [null, 0.6, 2.1] });
  });

  test('component.rename follows every use and like', () => {
    const r = stage([{ op: 'component.rename', id: 'fronts', to: 'green_fronts' }]);
    const raw = r.document.raw();
    expect(raw.components.run.like).toBe('green_fronts');
    expect(raw.floors[0].furniture[1].component).toBe('green_fronts');
    expect(raw.components.fronts).toBeUndefined();
  });

  test('component.delete is refused while used; detach keeps the build byte for byte', async () => {
    expect(err([{ op: 'component.delete', id: 'wall_cabinet' }])).toContain('used in 2 places');
    const r = stage([{ op: 'component.delete', id: 'wall_cabinet', detach: true }, { op: 'component.delete', id: 'fronts', detach: true }]);
    const raw = r.document.raw();
    expect(raw.components.wall_cabinet).toBeUndefined();
    expect(raw.floors[0].furniture[2]).toMatchObject({ model: 'kitchenCabinetUpperDouble', z: 1.45, size: [1.2, 0.34, 0.7] });
    expect(raw.floors[0].furniture[2].component).toBeUndefined();
    expect(raw.components.run.like).toBeUndefined();
    expect(raw.components.run).toMatchObject({ material: '#3d5a4a', worktop: 'oak', handle: 'bar', type: 'kitchen' });
    expect(await glb(raw)).toBe(await glb(raw0()));
  });

  test('component.use: things follow it, overrides are listed, reset drops them; null detaches', async () => {
    const r = stage([
      { op: 'component.add', id: 'plain', type: 'island', keys: { material: 'white', worktop: 'walnut' } },
      { op: 'item.set', id: 'ground:island:island', material: 'oak' },
      { op: 'component.use', id: 'plain', items: ['ground:island:island'] },
    ]);
    expect((r.changes as any[]).at(-1).items[0].overrides).toEqual(['material']);
    expect(thing(r.document.house(), 'Island')).toMatchObject({ material: 'oak', worktop: 'walnut', component: 'plain' });   // its own key wins
    const r2 = stageCommands(r.document.toString(), [{ op: 'component.use', id: 'plain', items: ['ground:island:island'], reset: true }] as any);
    expect(thing(r2.document.house(), 'Island').material).toBe('white');
    expect(err([{ op: 'component.use', id: 'run', items: ['ground:island:island'] }])).toContain('is for a kitchen');
    const r3 = stage([{ op: 'component.use', id: null, items: ['ground:box:wall-cabinet-west'] }]);
    expect(r3.document.raw().floors[0].furniture[2]).toMatchObject({ model: 'kitchenCabinetUpperDouble', z: 1.45 });
    expect(await glb(r3.document.raw())).toBe(await glb(raw0()));
  });

  test('item.add takes a component and its type; item.set checks it', () => {
    const r = stage([{ op: 'item.add', floor: 'ground', component: 'wall_cabinet', at: [1.5, 4.68], rot: 180, name: 'Third cabinet' }]);
    expect(r.document.raw().floors[0].furniture.at(-1)).toMatchObject({ type: 'box', component: 'wall_cabinet' });
    expect(err([{ op: 'item.set', id: 'ground:island:island', component: 'wall_cabinet' }])).toContain("is for a box, not a island");
  });
});

describe('opening_style ops', () => {
  const doorlib = readFileSync(join(import.meta.dir, 'fixtures/doorlib/house.yaml'), 'utf8');
  const stage = (cmds: unknown[]) => stageCommands(doorlib, cmds as any);
  const err = (cmds: unknown[]) => { try { stage(cmds); } catch (e) { return (e as Error).message; } return ''; };
  const styles = (raw: any) => raw.floors.flatMap((f: any) => f.walls.flatMap((w: any) => (w.openings ?? []).map((o: any) => o.style))).filter(Boolean);

  test('add, set and the place of a problem', () => {
    const r = stage([{ op: 'opening_style.add', id: 'back', like: 'half-glass', rail: 0.15 }, { op: 'opening_style.set', id: 'front', bottom: 0.3, label: null }]);
    expect(r.document.raw().opening_styles.back).toEqual({ like: 'half-glass', rail: 0.15 });
    expect(r.document.raw().opening_styles.front.bottom).toBe(0.3);
    expect(r.document.raw().opening_styles.front.label).toBeUndefined();
    expect(err([{ op: 'opening_style.set', id: 'front', cols: 2 }])).toContain('opening_styles.front.cols');
    expect(err([{ op: 'opening_style.set', id: 'front', like: 'garage-lites' }])).toContain('opening_styles.front');
  });

  test('rename follows every opening', () => {
    const r = stage([{ op: 'opening_style.rename', id: 'front', to: 'entrance' }]);
    expect(styles(r.document.raw())).toContain('entrance');
    expect(styles(r.document.raw())).not.toContain('front');
  });

  test('delete: refused while used; detach falls back to the style it was like', () => {
    expect(err([{ op: 'opening_style.delete', id: 'front' }])).toContain('used in 1 place');
    const r = stage([{ op: 'opening_style.delete', id: 'front', detach: true }]);
    expect(r.document.raw().opening_styles.front).toBeUndefined();
    expect(r.document.raw().floors[0].walls[1].openings[1].style).toBe('glass-strip');
  });
});

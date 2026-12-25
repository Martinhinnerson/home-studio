// Door and window trims as style keys and styles of an opening's own (#222, slice 2): frame material, casings per
// side, sill boards and thresholds; `style: {like, ...keys}` on one opening with problems naming its place;
// opening_style.use and the ops following own styles; `query uses`; defaults that build byte for byte as before.
// Public fixture only (test/fixtures/opening-trim).

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HouseDocument, normalize } from '../src/core/index.ts';
import { validate } from '../src/core/validate.ts';
import { unrecognized } from '../src/core/unrecognized.ts';
import { build, writeHouseGlb } from '../src/build.ts';
import { OPENING_STYLES, resolveStyles, windowBoxes, type WindowStyle } from '../src/geom/opening-styles.ts';
import { wallParts } from '../src/geom/plan-walls.ts';
import { definitionUses } from '../src/core/ops/component.ts';
import { stageCommands } from '../src/app/commands.ts';
import { query } from '../src/cli/query.ts';

const file = join(import.meta.dir, 'fixtures/opening-trim/house.yaml');
const text = readFileSync(file, 'utf8');
const raw0 = () => HouseDocument.parse(text).raw();
const house = (edit?: (raw: any) => void) => { const raw = raw0(); edit?.(raw); return normalize(raw); };
const problem = (edit: (raw: any) => void) => { try { house(edit); } catch (e) { return (e as Error).message; } return ''; };
const ops = (raw: any) => raw.floors[0].walls[0].openings;
const glb = async (raw: any) => {
  const r = await build(normalize(raw), { readFile: async () => { throw new Error('no models'); }, now: new Date(0) });
  return Buffer.from(writeHouseGlb(r)).toString('latin1').replace(/"id":"[0-9a-f]{12}"/, '"id":"-"');
};
const stage = (cmds: unknown[]) => stageCommands(text, cmds as any);
const err = (cmds: unknown[]) => { try { stage(cmds); } catch (e) { return (e as Error).message; } return ''; };

describe('the fixture', () => {
  test('is valid and strict-clean', () => {
    expect(validate(raw0())).toEqual([]);
    expect(unrecognized(raw0())).toEqual([]);
  });
});

describe('trim keys', () => {
  test('resolve over their base one key at a time; null puts the default back', () => {
    const { styles, problems } = resolveStyles({
      a: { like: 'casement', casing: { width: 0.1, material: 'oak' }, sill_board: { depth: 0.5 } },
      b: { like: 'a', casing: { outside: false }, sill_board: null },
      c: { like: 'panel', threshold: { height: 0.03 }, frame: 0.05, depth: 0.12, frame_material: 'oak' },
      d: { like: 'c', threshold: null, casing: false },
    });
    expect(problems).toEqual([]);
    expect((styles.b as any).casing).toEqual({ width: 0.1, material: 'oak', outside: false });
    expect((styles.b as any).sill_board).toBeUndefined();
    expect(styles.c).toMatchObject({ frame: 0.05, depth: 0.12, frame_material: 'oak', threshold: { height: 0.03 } });
    expect((styles.d as any).threshold).toBeUndefined();
    expect((styles.d as any).casing).toBe(false);
  });

  test('bad values are refused with their place', () => {
    const bad = (e: any) => resolveStyles({ s: e }).problems.join('\n');
    expect(bad({ like: 'casement', casing: { width: 1 } })).toContain('opening_styles.s.casing.width');
    expect(bad({ like: 'casement', casing: { left: true } })).toContain('opening_styles.s.casing.left');
    expect(bad({ like: 'casement', sill_board: 'deep' })).toContain('opening_styles.s.sill_board');
    expect(bad({ like: 'casement', threshold: { height: 0.02 } })).toContain('opening_styles.s.threshold: not a window style key');
    expect(bad({ like: 'panel', sill_board: false })).toContain('not a door style key');
    expect(bad({ like: 'panel', threshold: { height: 0.5 } })).toContain('opening_styles.s.threshold.height');
  });

  test('the sill board: today\'s by default; its depth, overhang and material; false for none', () => {
    const base = OPENING_STYLES.casement as WindowStyle;
    const sill = (st: WindowStyle) => windowBoxes(st, 1, 2, 0.9, 2.1).filter((q) => q.z0 < 0.9 - 0.01);
    expect(sill(base)).toEqual([{ u0: 0.97, u1: 2.03, v0: -0.175, v1: 0.175, z0: 0.87, z1: 0.904, part: 'frame' }]);
    expect(sill({ ...base, sill_board: { depth: 0.35, overhang: 0.03 } })).toEqual(sill(base));
    expect(sill({ ...base, sill_board: { depth: 0.5, overhang: 0.1, material: 'stone' } })).toEqual([{ u0: 0.9, u1: 2.1, v0: -0.25, v1: 0.25, z0: 0.87, z1: 0.904, part: 'sill' }]);
    expect(sill({ ...base, sill_board: false })).toEqual([]);
  });

  test('defaults given out loud build byte for byte as the plain styles', async () => {
    const plain = raw0();
    delete plain.opening_styles;
    ops(plain)[1].style = 'casement'; ops(plain)[2].style = 'casement'; ops(plain)[3].style = 'panel';
    const loud = structuredClone(plain);
    loud.opening_styles = {
      w: { like: 'casement', frame_material: 'frame', casing: { width: 0.06, inside: true, outside: true, material: 'trim' }, sill_board: { depth: 0.35, overhang: 0.03 } },
      d: { like: 'panel', frame: 0.02, casing: { width: 0.06 } },
    };
    ops(loud)[1].style = 'w'; ops(loud)[2].style = { like: 'casement', casing: {} }; ops(loud)[3].style = 'd';
    expect(await glb(loud)).toBe(await glb(plain));
  });

  test('each trim key changes the build', async () => {
    const plain = await glb(raw0());
    for (const edit of [
      (r: any) => { r.opening_styles.oak_door.threshold = null; },
      (r: any) => { r.opening_styles.oak_door.casing = false; },
      (r: any) => { r.opening_styles.oak_door.frame = 0.02; },
      (r: any) => { r.opening_styles.stone_sill.casing = { outside: true }; },
      (r: any) => { r.opening_styles.stone_sill.sill_board = false; },
      (r: any) => { ops(r)[2].style.frame_material = null; },
    ]) {
      const raw = raw0();
      edit(raw);
      expect(await glb(raw)).not.toBe(plain);
    }
  });

  test('the plan shows a style\'s sill board and threshold, and nothing new without them', () => {
    const h = house(), [f] = h.floors;
    const svg = wallParts(f.walls[0], f);
    expect(svg.match(/plan-sill/g)?.length).toBe(2);
    expect(svg.match(/plan-threshold/g)?.length).toBe(1);
    const plain = house((r) => { delete r.opening_styles; for (const o of ops(r)) o.style = o.type === 'door' ? 'panel' : 'casement'; });
    expect(wallParts(plain.floors[0].walls[0], plain.floors[0])).not.toMatch(/plan-sill|plan-threshold/);
  });
});

describe('an opening\'s own style', () => {
  test('is resolved over the house\'s styles and filed under the opening', () => {
    const h = house(), op = h.floors[0].walls[0].ops.find((o) => o.style === 'ground.walls[0].openings[2]')!;
    expect(op).toBeDefined();
    const st = h.openingStyles![op.style!] as any;
    expect(st).toMatchObject({ kind: 'window', label: 'stone_sill', frame_material: '#2f3437', casing: { outside: false, width: 0.12 }, sill_board: { depth: 0.5 } });
    expect(op.sill_board).toEqual({ depth: 0.5, overhang: 0.08 });
  });

  test('problems name the opening and the key', () => {
    expect(problem((r) => { ops(r)[2].style = { like: 'nope' }; })).toContain('opening 3: style.like: unknown style "nope"');
    expect(problem((r) => { ops(r)[2].style.stile = 0.1; })).toContain('opening 3: style.stile: not a window style key');
    expect(problem((r) => { ops(r)[2].style = { like: 'oak_door' }; })).toContain('opening 3: style: "oak_door" is a door style');
    expect(problem((r) => { ops(r)[2].style = {}; })).toContain('opening 3: style: needs like');
  });

  test('opening.set takes one, checked', () => {
    const r = stage([{ op: 'opening.set', opening: 'ground.walls[0].openings[0]', style: { like: 'casement', sill_board: false } }]);
    expect(ops(r.document.raw())[0].style).toEqual({ like: 'casement', sill_board: false });
    expect(err([{ op: 'opening.set', opening: 'ground.walls[0].openings[0]', style: { like: 'casement', casing: { width: 2 } } }])).toContain('style.casing.width');
  });
});

describe('ops follow own styles', () => {
  test('opening_style.use: overrides stay and are listed; reset drops them; null keeps the look', async () => {
    const r = stage([{ op: 'opening_style.use', id: 'casement', openings: ['ground.walls[0].openings[2]', 'ground.walls[0].openings[1]'] }]);
    expect(ops(r.document.raw())[2].style).toEqual({ like: 'casement', frame_material: '#2f3437', casing: { width: 0.12 } });
    expect(ops(r.document.raw())[1].style).toBe('casement');
    expect((r.changes as any[]).at(-1).openings.map((o: any) => o.overrides)).toEqual([['frame_material', 'casing'], []]);
    const reset = stage([{ op: 'opening_style.use', id: 'stone_sill', openings: ['ground.walls[0].openings[2]'], reset: true }]);
    expect(ops(reset.document.raw())[2].style).toBe('stone_sill');
    const own = stage([{ op: 'opening_style.use', id: null, openings: ['ground.walls[0].openings[3]'] }]);
    expect(ops(own.document.raw())[3].style).toMatchObject({ kind: 'door', threshold: { height: 0.03, material: 'oak' } });
    expect(await glb(own.document.raw())).toBe(await glb(raw0()));
    expect(err([{ op: 'opening_style.use', id: 'oak_door', openings: ['ground.walls[0].openings[0]'] }])).toContain('is a door style');
    expect(err([{ op: 'opening_style.use', id: 'nope', openings: ['ground.walls[0].openings[0]'] }])).toContain("no door or window style 'nope'");
  });

  test('rename moves an own style\'s like; delete detach keeps its look', async () => {
    const r = stage([{ op: 'opening_style.rename', id: 'stone_sill', to: 'deep_sill' }]);
    expect(ops(r.document.raw())[1].style).toBe('deep_sill');
    expect(ops(r.document.raw())[2].style.like).toBe('deep_sill');
    expect(err([{ op: 'opening_style.delete', id: 'stone_sill' }])).toContain('used in 2 places');
    const d = stage([{ op: 'opening_style.delete', id: 'stone_sill', detach: true }]);
    expect(ops(d.document.raw())[2].style).toEqual({ like: 'casement', sill_board: { depth: 0.5, overhang: 0.08, material: 'stone' }, casing: { width: 0.12 }, frame_material: '#2f3437' });
    // the own style's casing replaced the deleted style's casing (keys at the top level win); ops[1] fell back to casement
    expect(ops(d.document.raw())[1].style).toBe('casement');
  });
});

describe('query uses', () => {
  test('lists the openings and things of a style or component, with their overrides', async () => {
    const u = definitionUses(raw0(), 'stone_sill')!;
    expect(u.kind).toBe('opening_style');
    expect(u.uses.map((x) => [x.ref, x.overrides])).toEqual([['ground.walls[0].openings[1]', []], ['ground.walls[0].openings[2]', ['frame_material', 'casing']]]);
    expect(definitionUses(raw0(), 'casement')!.likes).toEqual(['stone_sill']);
    expect(definitionUses(raw0(), 'nope')).toBeNull();
    const comp = readFileSync(join(import.meta.dir, 'fixtures/components/house.yaml'), 'utf8');
    const c = definitionUses(HouseDocument.parse(comp).raw(), 'picket_fence')!;
    expect(c.uses.map((x) => [x.ref, x.path, x.overrides])).toEqual([['site:fence:west-fence', 'site.features[0]', []], ['site:fence:east-fence', 'site.features[1]', ['height']]]);
    const q = await query([file, 'uses', 'oak_door']);
    expect(q.text).toContain('opening_style oak_door: 1 use');
    expect(q.text).toContain('"Front"');
    await expect(query([file, 'uses', 'nope'])).rejects.toThrow("no component or style 'nope'");
  });
});

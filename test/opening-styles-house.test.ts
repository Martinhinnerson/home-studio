// The second slice of the openings library (#357): house-local `opening_styles:`, `opening.add style`, the
// glass-strip and transom styles, validation with the problem's place, the schema, and byte identity.
// Pure and public: the doorlib fixture only; nothing here reads or writes ~/.config (personal styles are only designed).

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HouseDocument, normalize } from '../src/core/index.ts';
import { validate } from '../src/core/validate.ts';
import { unrecognized } from '../src/core/unrecognized.ts';
import { build, writeHouseGlb } from '../src/build.ts';
import { doorLeaf, OPENING_STYLES, resolveStyles, STYLE_KEYS, styleIds, styleProblem, transomBoxes, windowBoxes, type DoorStyle, type WindowStyle } from '../src/geom/opening-styles.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { triangles } from './model-helpers.ts';
import { stageCommands } from '../src/app/commands.ts';

const text = readFileSync(join(import.meta.dir, 'fixtures/doorlib/house.yaml'), 'utf8');
const door = (id: string) => OPENING_STYLES[id] as DoorStyle;
const win = (id: string) => OPENING_STYLES[id] as WindowStyle;
const raw0 = () => HouseDocument.parse(text).raw();

async function built(edit?: (raw: any) => void) {
  const raw = raw0();
  edit?.(raw);
  const result = await build(normalize(raw), { readFile: async () => { throw new Error('no models'); }, now: new Date(0) });
  const nodes: SceneNode[] = [];
  const walk = (n: SceneNode) => { nodes.push(n); for (const c of n.children ?? []) walk(c); };
  result.nodes.forEach(walk);
  return { result, nodes };
}

describe('glass-strip and transom styles', () => {
  test('glass-strip: one narrow glass box in a leaf that is solid on both sides, above and below', () => {
    const h = 2.05, boxes = doorLeaf(door('glass-strip'), 0.9, h);
    const glass = boxes.filter((b) => b.part === 'glass');
    expect(glass.length).toBe(1);
    expect(glass[0].u1 - glass[0].u0).toBeLessThan(0.2);
    expect(glass[0].z1 - glass[0].z0).toBeGreaterThan(1.2);
    expect(glass[0].z0).toBeGreaterThan(0.2);
    expect(glass[0].z1).toBeLessThan(h - 0.1);
    const leaf = boxes.filter((b) => b.part === 'leaf');
    expect(leaf.some((b) => b.u0 === 0 && b.u1 <= glass[0].u0 + 1e-9 && b.z1 === h)).toBe(true);          // the hinge side, full height
    expect(leaf.some((b) => b.u1 === 0.9 && b.u0 >= glass[0].u1 - 1e-9 && b.z1 === h)).toBe(true);        // the free side
    expect(leaf.some((b) => b.u0 <= glass[0].u0 + 1e-9 && b.u1 >= glass[0].u1 - 1e-9 && b.z1 <= glass[0].z0 + 1e-9)).toBe(true);   // under it
    expect(boxes.filter((b) => b.part === 'handle').length).toBe(6);
  });

  test('a strip too tall for a short or narrow leaf falls back to a plain leaf', () => {
    expect(doorLeaf(door('glass-strip'), 0.9, 0.7).filter((b) => b.part === 'glass')).toEqual([]);
  });

  test('transom window: a bar and a fixed light over the panes, which stay below the bar', () => {
    const boxes = windowBoxes(win('transom'), 1, 2.4, 0.9, 2.3);
    const glass = boxes.filter((b) => b.part === 'glass');
    const upper = glass.filter((b) => b.z0 > 1.8), lower = glass.filter((b) => b.z0 <= 1.8);
    expect(upper.length).toBe(1);
    expect(upper[0].u0).toBeLessThan(1.1);                  // one light across the whole width
    expect(upper[0].u1).toBeGreaterThan(2.3);
    expect(lower.length).toBe(2);                           // two panes under it
    const barTop = Math.min(...upper.map((b) => b.z0));
    expect(Math.max(...lower.map((b) => b.z1))).toBeLessThan(barTop);
    expect(boxes.some((b) => b.part === 'frame' && b.u0 <= 1.06 && b.u1 >= 2.34 && b.z1 <= barTop + 1e-9 && b.z0 >= barTop - 0.06)).toBe(true);   // the bar
  });

  test('a transom that does not fit leaves the window as it was', () => {
    const tall = { ...win('transom'), transom: { height: 0.4, bar: 0.05 } };
    const small = windowBoxes(tall, 0, 1, 1, 1.5), plain = windowBoxes({ ...tall, transom: undefined }, 0, 1, 1, 1.5);
    expect(small).toEqual(plain);
  });

  test('transomBoxes: a bar over the leaf, glass over the bar, up to the hole\'s top', () => {
    const t = { height: 0.4, bar: 0.05 };
    const boxes = transomBoxes(t, 3, 3.9, 2.05);
    const glass = boxes.find((b) => b.part === 'glass')!;
    expect(glass.z1).toBeLessThanOrEqual(2.05);
    expect(glass.z0).toBeGreaterThan(2.05 - 0.4 - 0.05 + 0.04);
    expect(Math.min(...boxes.map((b) => b.z0))).toBeCloseTo(2.05 - 0.45, 6);   // the bar's underside is where the leaf ends
    expect(transomBoxes({ height: 0.4, bar: 0 }, 0, 1, 2).every((b) => b.z1 - b.z0 > 0)).toBe(true);
  });
});

describe('house-local styles resolve', () => {
  test('like + overrides; kind alone; null removes; the house wins over a built-in id', () => {
    const { styles, problems } = resolveStyles({
      mine: { like: 'half-glass', stile: 0.2, label: 'Mine' },
      child: { like: 'mine', handle: false },
      bare: { kind: 'window', cols: 3, frame: 0.08 },
      nostrip: { like: 'glass-strip', strip: null },
      flush: { like: 'full-glass' },
    });
    expect(problems).toEqual([]);
    expect(styles.mine).toMatchObject({ kind: 'door', stile: 0.2, label: 'Mine', bands: door('half-glass').bands });
    expect(styles.child).toMatchObject({ stile: 0.2, handle: false, label: 'child' });
    expect(styles.bare).toMatchObject({ kind: 'window', cols: 3, frame: 0.08, rows: 1 });
    expect(styles.nostrip.kind === 'door' && styles.nostrip.strip).toBeUndefined();
    expect(styles.flush).toMatchObject({ bands: door('full-glass').bands });
    expect(OPENING_STYLES.flush).toMatchObject({ bands: [] });             // the built-in itself is untouched
    expect(styleProblem('mine', 'door', false, styles)).toBeNull();
    expect(styleProblem('bare', 'door', false, styles)).toContain('is a window style');
    expect(styleIds('door', styles).slice(0, 4)).toEqual(['mine', 'child', 'nostrip', 'flush']);
    expect(styleIds('window', styles)[0]).toBe('bare');
    expect(styleProblem('mine', 'door')).toContain('unknown door style');   // without the house's styles it is not known
  });

  test('the order of the entries does not matter: a style may like one written after it', () => {
    const { styles, problems } = resolveStyles({ a: { like: 'b', rail: 0.2 }, b: { like: 'panel', stile: 0.15 } });
    expect(problems).toEqual([]);
    expect(styles.a).toMatchObject({ stile: 0.15, rail: 0.2 });
  });
});

describe('validation names the place', () => {
  const problems = (o: unknown) => resolveStyles(o).problems;
  test('an unknown like', () => {
    const p = problems({ mine: { like: 'half-glas' } });
    expect(p.length).toBe(1);
    expect(p[0]).toMatch(/^opening_styles\.mine\.like: unknown style "half-glas": use one of mine, flush, half-glass/);
  });
  test('a bad override: out of range, wrong type, unknown key, wrong kind\'s key, bad band', () => {
    const p = problems({
      a: { like: 'panel', stile: 3 },
      b: { like: 'panel', handle: 'yes' },
      c: { like: 'panel', stilee: 0.1 },
      d: { like: 'panel', mullion: 0.1 },
      e: { like: 'panel', bands: [{ fill: 'glass', share: 1 }, { fill: 'wood', share: 1 }] },
      f: { like: 'two-pane', cols: 2.5 },
      g: { like: 'glass-strip', strip: { at: 0.5, width: 0.01, bottom: 0.3, top: 0.2 } },
      h: { kind: 'door', rail: null },
    });
    expect(p.find((l) => l.startsWith('opening_styles.a.stile:'))).toContain('from 0 to 0.4');
    expect(p.find((l) => l.startsWith('opening_styles.b.handle:'))).toContain('true or false');
    expect(p.find((l) => l.startsWith('opening_styles.c.stilee:'))).toContain('not a door style key');
    expect(p.find((l) => l.startsWith('opening_styles.d.mullion:'))).toContain('not a door style key');
    expect(p.find((l) => l.startsWith('opening_styles.e.bands[1].fill:'))).toContain('glass or panel');
    expect(p.find((l) => l.startsWith('opening_styles.f.cols:'))).toContain('whole number');
    expect(p.find((l) => l.startsWith('opening_styles.g.strip.width:'))).toContain('0.05');
    expect(p.find((l) => l.startsWith('opening_styles.h.rail:'))).toBeDefined();
    expect(p.length).toBe(8);
  });
  test('a kind that disagrees with like, neither like nor kind, an entry that is not a mapping', () => {
    const p = problems({ a: { like: 'panel', kind: 'window' }, b: { stile: 0.1 }, c: 'panel', d: { kind: 'gate' } });
    expect(p.find((l) => l.startsWith('opening_styles.a.kind:'))).toContain('is a door style');
    expect(p.find((l) => l.startsWith('opening_styles.b:'))).toContain('needs like');
    expect(p.find((l) => l.startsWith('opening_styles.c:'))).toContain('{like');
    expect(p.find((l) => l.startsWith('opening_styles.d.kind:'))).toContain('door or window');
  });
  test('a garage door\'s overhead: keys override the base one by one; bad values and bands with it are refused', () => {
    const r = resolveStyles({ a: { like: 'up-and-over', overhead: { ribs: 0.3 } }, b: { like: 'sectional', overhead: { windows: 3 } },
      c: { kind: 'door', overhead: { sections: 2 } }, d: { like: 'sectional', overhead: null } });
    expect(r.problems).toEqual([]);
    expect((r.styles.a as DoorStyle).overhead).toEqual({ sections: 1, windows: 0, ribs: 0.3 });
    expect((r.styles.b as DoorStyle).overhead).toEqual({ sections: 4, windows: 3, ribs: 0 });
    expect((r.styles.c as DoorStyle).overhead).toEqual({ sections: 2, windows: 0, ribs: 0 });
    expect((r.styles.d as DoorStyle).overhead).toBeUndefined();
    const p = problems({ e: { like: 'sectional', overhead: { sections: 0 } }, f: { like: 'sectional', overhead: { ribs: 0.01 } },
      g: { like: 'sectional', overhead: { panels: 2 } }, h: { like: 'panel', overhead: { sections: 3 } } });
    expect(p.find((l) => l.startsWith('opening_styles.e.overhead.sections:'))).toContain('whole number');
    expect(p.find((l) => l.startsWith('opening_styles.f.overhead.ribs:'))).toContain('0.05');
    expect(p.find((l) => l.startsWith('opening_styles.g.overhead'))).toContain('not a key');
    expect(p.find((l) => l.startsWith('opening_styles.h.overhead:'))).toContain('no bands');
  });
  test('a strip together with bands', () => {
    expect(problems({ a: { like: 'half-glass', strip: { at: 0.5, width: 0.1, bottom: 0.3, top: 0.2 } } })[0]).toMatch(/^opening_styles\.a\.strip: a strip goes in a leaf without bands/);
  });
  test('cycles: two styles, a style on itself, and a longer ring; the rest still resolve', () => {
    const r = resolveStyles({ a: { like: 'b' }, b: { like: 'a' }, s: { like: 's' }, x: { like: 'y' }, y: { like: 'z' }, z: { like: 'x' }, ok: { like: 'panel' } });
    expect(r.problems.filter((l) => l.includes('cycle')).length).toBe(3);
    expect(r.problems.some((l) => /^opening_styles\.\w\.like: a cycle: [a-z] → [a-z]( → [a-z])* → [a-z]$/.test(l))).toBe(true);
    expect(r.problems.some((l) => l.includes('s → s'))).toBe(true);
    expect(Object.keys(r.styles)).toEqual(['ok']);
  });
  test('normalize refuses the house with the place; so does an opening naming a style the house does not have', () => {
    const bad = raw0();
    bad.opening_styles.front.like = 'glass-stripe';
    expect(() => normalize(bad)).toThrow(/opening_styles\.front\.like: unknown style "glass-stripe"/);
    const cyc = raw0();
    cyc.opening_styles = { a: { like: 'b' }, b: { like: 'a' } };
    expect(() => normalize(cyc)).toThrow(/opening_styles\.a\.like: a cycle: a → b → a/);
    const unknown = raw0();
    delete unknown.opening_styles.front;
    expect(() => normalize(unknown)).toThrow(/floor ground, wall 2, opening 2: unknown door style "front": use one of .*glass-strip/);
  });
});

describe('normalizing and building with house styles', () => {
  test('the house carries its resolved styles, and only when it has some', () => {
    const h = normalize(raw0());
    expect(Object.keys(h.openingStyles!)).toEqual(['front', 'wide-transom', 'garage-lites']);
    expect(h.openingStyles!.front).toMatchObject({ kind: 'door', label: 'Front door', strip: { at: 0.65, width: 0.12 } });
    expect(h.openingStyles!['wide-transom']).toMatchObject({ kind: 'window', cols: 3, transom: { height: 0.3 } });
    const none = raw0();
    delete none.opening_styles;
    for (const f of none.floors) for (const w of f.walls) for (const o of w.openings ?? []) if (['front', 'wide-transom', 'garage-lites'].includes(o.style)) delete o.style;
    expect('openingStyles' in normalize(none)).toBe(false);
  });

  test('doors with a glass strip: glass in a narrow strip, in the house glass; the transom door is lower', async () => {
    const { nodes } = await built();
    const node = (n: string) => nodes.find((q) => q.name === n)!;
    const glass = (n: SceneNode) => triangles(n).filter((t) => t.material === 'glass');
    for (const name of ['Door Strip door', 'Door House front door']) {
      const g = glass(node(name));
      expect(g.length).toBeGreaterThan(0);
      const us = g.flatMap((t) => t.p.map((p) => Math.hypot(p[0], p[1])));
      expect(Math.max(...us) - Math.min(...us)).toBeLessThan(0.25);      // narrow along the leaf
    }
    // the house's front door puts its strip further along the leaf than the built-in one
    const centre = (n: SceneNode) => { const us = glass(n).flatMap((t) => t.p.map((p) => Math.abs(p[1]))); return (Math.max(...us) + Math.min(...us)) / 2; };
    expect(centre(node('Door House front door'))).toBeGreaterThan(centre(node('Door Strip door')));
    const top = (n: SceneNode) => Math.max(...triangles(n).flatMap((t) => t.p.map((p) => p[2]))) * Number(n.extras?.stretch ?? 1);
    expect(top(node('Door Transom door'))).toBeLessThan(1.7);
    expect(top(node('Door Strip door'))).toBeGreaterThan(2.0);
  });

  test('the garage door (#527): its lites in the house glass, its grooves in a darker shade of the door', async () => {
    const { nodes } = await built();
    const t = triangles(nodes.find((q) => q.name === 'Door Garage')!);
    expect(new Set(t.filter((x) => x.material === 'glass').map((x) => Math.round(x.p[0][1] * 10))).size).toBeGreaterThan(1);
    expect(t.some((x) => /^shade:.*:0\.7$/.test(x.material))).toBe(true);
  });

  test('the transom door has its fixed light in the wall\'s window glass, over the leaf, not on the swinging leaf', async () => {
    const { nodes } = await built();
    const g = nodes.filter((n) => /^Window glass/.test(n.name)).flatMap((n) => triangles(n)).filter((t) => t.material === 'glass');
    // the east wall is x = 9; the door's opening runs from y = 2.8 to 3.7 (offsets from its `from` at y = 0)
    const light = g.filter((t) => t.p.every((p) => Math.abs(p[0] - 9) < 0.1 && p[1] > 2.8 && p[1] < 3.7 && p[2] > 1.5));
    expect(light.length).toBeGreaterThan(0);
    expect(Math.max(...light.flatMap((t) => t.p.map((p) => p[2])))).toBeCloseTo(2.05, 1);
    expect(Math.min(...light.flatMap((t) => t.p.map((p) => p[2])))).toBeGreaterThan(1.6);
  });

  test('a house style named like a built-in replaces it for the house', async () => {
    const plain = await built();
    const over = await built((raw) => { raw.opening_styles['flush'] = { like: 'full-glass' }; });
    const glass = (n: SceneNode[]) => triangles(n.find((q) => q.name === 'Door Flush')!).filter((t) => t.material === 'glass').length;
    expect(glass(plain.nodes)).toBe(0);
    expect(glass(over.nodes)).toBeGreaterThan(0);
  });
});

describe('opening.add style', () => {
  const stage = (cmds: unknown[]) => stageCommands(text, cmds as any);
  test('a built-in and a house style go in with the opening', () => {
    const r = stage([
      { op: 'opening.add', wall: 'ground.walls[2]', kind: 'door', width: 0.9, from_start: 0.5, style: 'glass-strip' },
      { op: 'opening.add', wall: 'ground.walls[2]', kind: 'window', width: 0.6, from_start: 2, style: 'wide-transom' },
    ]);
    const o = r.document.raw().floors[0].walls[2].openings;
    expect(o[o.length - 2]).toMatchObject({ type: 'door', style: 'glass-strip' });
    expect(o[o.length - 1]).toMatchObject({ type: 'window', style: 'wide-transom' });
    expect(() => normalize(r.document.raw())).not.toThrow();
  });
  test('a style of the other kind or unknown is refused, and nothing is added', () => {
    const before = raw0().floors[0].walls[2].openings.length;
    expect(() => stage([{ op: 'opening.add', wall: 'ground.walls[2]', kind: 'door', from_start: 0.5, style: 'two-pane' }])).toThrow(/"two-pane" is a window style/);
    expect(() => stage([{ op: 'opening.add', wall: 'ground.walls[2]', kind: 'window', from_start: 0.5, style: 'nope' }])).toThrow(/unknown window style "nope"/);
    expect(() => stage([{ op: 'opening.add', wall: 'ground.walls[2]', kind: 'open', from_start: 0.5, style: 'flush' }])).toThrow(/open passage/);
    expect(before).toBe(1);
  });
  test('opening.set takes a house style too', () => {
    const r = stage([{ op: 'opening.set', opening: 'ground.walls[0].openings[0]', style: 'front' }]);
    expect(r.document.raw().floors[0].walls[0].openings[0].style).toBe('front');
  });
});

describe('the schema', () => {
  test('the fixture is valid and has no unknown keys', () => {
    expect(validate(raw0())).toEqual([]);
    expect(unrecognized(raw0())).toEqual([]);
  });
  test('every key a style entry may have is in the schema, and unknown ones are reported', () => {
    const schema = (validate as any) && JSON.parse(readFileSync(join(import.meta.dir, '../schema/house.schema.json'), 'utf8'));
    const entry = schema.properties.opening_styles.additionalProperties.properties;
    for (const k of [...STYLE_KEYS.common, ...STYLE_KEYS.door, ...STYLE_KEYS.window]) expect(Object.keys(entry)).toContain(k);
    expect(Object.keys(entry).sort()).toEqual([...new Set([...STYLE_KEYS.common, ...STYLE_KEYS.door, ...STYLE_KEYS.window])].sort());
    const bad = raw0();
    bad.opening_styles.front.stilee = 0.1;
    bad.opening_stylez = {};
    const msgs = validate(bad).map((p) => `${p.path}: ${p.message}`).join('\n');
    expect(msgs).toContain('opening_styles.front');
    expect(msgs).toContain('opening_stylez');
  });
});

describe('byte identity', () => {
  const strip = (raw: any) => { delete raw.opening_styles; for (const f of raw.floors) for (const w of f.walls) for (const o of w.openings ?? []) delete o.style; };
  // the build id in the GLB's header is a hash of the house file itself, so it is masked
  const glb = async (edit: (raw: any) => void) => Buffer.from(writeHouseGlb((await built(edit)).result)).toString('latin1').replace(/"id":"[0-9a-f]{12}"/, '"id":"-"');
  test('an unused house style, or an empty map, changes nothing', async () => {
    const a = await glb(strip);
    expect(await glb((raw) => { strip(raw); raw.opening_styles = { spare: { like: 'panel' }, spare2: { kind: 'window' } }; })).toBe(a);
    expect(await glb((raw) => { strip(raw); raw.opening_styles = {}; })).toBe(a);
  });
  test('a style: null and a missing style build alike; the same file twice builds the same', async () => {
    const a = await glb(strip);
    expect(await glb((raw) => { strip(raw); raw.floors[0].walls[0].openings[0].style = null; })).toBe(a);
    expect(await glb(() => {})).toBe(await glb(() => {}));
    expect(await glb(() => {})).not.toBe(a);
  });
});

// Furnish a room from a home style (#977): layouts that pass the checks of "Check the house", with 0.8 m to walk, that
// leave alone what is fixed, connected, confirmed or kept, and that say what found no room. Example and made-up houses.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { runStyle } from '../src/cli/style.ts';
import { libraryModels } from '../src/cli/library.ts';
import { loadStyles } from '../src/cli/styles.ts';
import { stageWithConstraints } from '../src/core/constraints-stage.ts';
import { FURNISH_KINDS, FURNISH_OPS, furnishKindOf, NAMES, planFurnish, slotOf, type FurnishKind, type FurnishOptions, type FurnishLayout } from '../src/core/furnish/plan.ts';
import { loadHouse } from '../src/core/index.ts';
import { roomProblems } from '../src/core/layout-suggest.ts';
import type { P2 } from '../src/core/spec.ts';
import { floorScene, footprint, type Poly } from '../src/geom/clearance.ts';

const styles = loadStyles(), modelRoles = new Map(libraryModels().map((m) => [m.id, Object.keys(m.roles ?? {})]));
const plan = (source: string, o: Partial<FurnishOptions> & { room: string }) => planFurnish(source, { style: styles.find((s) => s.id === 'white-oak')!, modelRoles, ...o });
const example = (name: string) => readFileSync(join(import.meta.dir, `../examples/${name}/house.yaml`), 'utf8');
const applied = (source: string, l: FurnishLayout) => stageWithConstraints(source, l.ops, false, { maxOps: FURNISH_OPS }).document.toString();
const problems = (text: string, floor: string) => {
  const { house } = loadHouse(text), f = house.floors.find((x) => x.id === floor)!;
  return roomProblems(house, f, new Set([...f.furniture, ...f.devices].map((i) => String((i as { id?: string }).id ?? i.uid))));
};

/** A room of its own with a door in the west and one in the east wall, and a window in the north. */
const room = (o: { w?: number; d?: number; name?: string; items?: string[]; devices?: string[]; top?: string } = {}) => {
  const w = o.w ?? 5, d = o.d ?? 4;
  return `# a made-up flat
house: Made up
${o.top ?? ''}floors:
  - id: g
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [${w}, 0], outer: true}   # south
      - from: [${w}, 0]
        to: [${w}, ${d}]
        outer: true
        openings: [{id: east, type: door, offset: 0.3, width: 0.9}]
      - from: [${w}, ${d}]
        to: [0, ${d}]
        outer: true
        openings: [{id: win, type: window, offset: ${w / 2 - 0.7}, width: 1.4}]
      - from: [0, ${d}]
        to: [0, 0]
        outer: true
        openings: [{id: west, type: door, offset: ${d - 1.3}, width: 0.9}]
    rooms:
      - {key: r, name: ${o.name ?? 'Living room'}, rects: [[0, 0, ${w}, ${d}]]}
${o.items?.length ? `    furniture:\n${o.items.map((i) => `      - ${i}`).join('\n')}\n` : ''}${o.devices?.length ? `    devices:\n${o.devices.map((i) => `      - ${i}`).join('\n')}\n` : ''}`;
};

/** Written apart from the planner: can a disc 0.8 m wide go from one point to the other. */
function walk(text: string, w: number, d: number, from: P2, to: P2): boolean {
  const { house } = loadHouse(text), polys = floorScene(house.floors[0]!, { models: house.models }).bodies.filter((b) => !b.covering && b.z0 < 1.9).flatMap((b) => footprint(b));
  const cell = 0.05, nx = Math.round(w / cell), ny = Math.round(d / cell), key = (x: number, y: number) => y * nx + x;
  const away = (poly: Poly, [x, y]: P2) => {
    let inside = true, best = Infinity;
    const area = poly.reduce((s, a, i) => { const b = poly[(i + 1) % poly.length]!; return s + a[0] * b[1] - b[0] * a[1]; }, 0);
    poly.forEach((a, i) => { const b = poly[(i + 1) % poly.length]!, dx = b[0] - a[0], dy = b[1] - a[1], u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy))); if ((dx * (y - a[1]) - dy * (x - a[0])) * area < 0) inside = false; best = Math.min(best, Math.hypot(x - a[0] - dx * u, y - a[1] - dy * u)); });
    return inside ? 0 : best;
  };
  const free = (x: number, y: number) => { const p: P2 = [(x + 0.5) * cell, (y + 0.5) * cell], slack = 0.03; return Math.min(p[0], w - p[0], p[1], d - p[1]) > 0.4 - 0.12 && polys.every((q) => away(q, p) > 0.4 - slack - cell / 2); };
  const near = (p: P2) => { const out: [number, number][] = []; for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) if (Math.hypot((x + 0.5) * cell - p[0], (y + 0.5) * cell - p[1]) < 0.6 && free(x, y)) out.push([x, y]); return out; };
  const seen = new Set<number>(), queue = near(from), goal = new Set(near(to).map(([x, y]) => key(x, y)));
  for (const [x, y] of queue) seen.add(key(x, y));
  while (queue.length) {
    const [x, y] = queue.pop()!;
    if (goal.has(key(x, y))) return true;
    for (const [i, j] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]] as [number, number][]) if (i >= 0 && j >= 0 && i < nx && j < ny && !seen.has(key(i, j)) && free(i, j)) { seen.add(key(i, j)); queue.push([i, j]); }
  }
  return false;
}

describe('the example houses', () => {
  for (const [name, floor, key, kind] of [['small-villa', 'ground', 'living', 'living'], ['city-apartment', 'home', 'living', 'living'], ['small-villa', 'upper', 'bedroom', 'bedroom'], ['small-villa', 'upper', 'kids', 'child'], ['bungalow', 'basement', 'hobby', 'dining'], ['small-villa', 'ground', 'hall', 'hall']] as const) {
    test(`${name} ${key}: several layouts, none with a new problem`, () => {
      const source = example(name), r = plan(source, { room: key, floor, replace: true });
      expect(r.room.kind).toBe(kind);
      expect(r.layouts.length).toBeGreaterThan(1);
      const was = new Set(problems(source, floor).map((p) => `${p.check} ${p.ids.join(' ')}`));
      const raw = loadHouse(source).house.floors.find((f) => f.id === floor)!, connected = [...raw.devices.map((d) => d.uid), ...raw.furniture.filter((i) => (i as { entity?: unknown }).entity).map((i) => i.uid)];
      for (const l of r.layouts) {
        const text = applied(source, l);
        expect(problems(text, floor).filter((p) => !was.has(`${p.check} ${p.ids.join(' ')}`))).toEqual([]);
        const removed = new Set(l.ops.filter((o) => o.op === 'item.delete').map((o) => (o as { id: string }).id));
        expect(connected.filter((c) => removed.has(c))).toEqual([]);
      }
      // two layouts are two ways, not one twice
      expect(new Set(r.layouts.map((l) => JSON.stringify(l.pieces.filter((p) => !p.raised).map((p) => [p.slot, p.at, p.rot])))).size).toBe(r.layouts.length);
    }, 60000);
  }
});

describe('a made-up room', () => {
  test('the same input gives the same answer, and the source is not touched', () => {
    const source = room();
    expect(JSON.stringify(plan(source, { room: 'r' }))).toBe(JSON.stringify(plan(source, { room: 'r' })));
  }, 60000);

  test('0.8 m to walk between the doors, whatever it is furnished as', () => {
    const source = room({ w: 5.4, d: 4.4 }), from: P2 = [5.4 - 0.5, 0.75], to: P2 = [0.5, 0.85];
    expect(walk(source, 5.4, 4.4, from, to)).toBe(true);
    for (const kind of FURNISH_KINDS) for (const l of plan(source, { room: 'r', kind }).layouts) expect([kind, l.id, walk(applied(source, l), 5.4, 4.4, from, to)]).toEqual([kind, l.id, true]);
  }, 120000);

  test('a living room: the sofa looks at the TV that is there, with a rug before the table and small things', () => {
    const source = room({ devices: ['{id: tele, type: tv, at: [2.5, 0.06], z: 1, size: [1.2, 0.08, 0.7], entity: media_player.tv}'] }), r = plan(source, { room: 'r', limit: 5 });
    expect(r.stays).toContainEqual(expect.objectContaining({ id: 'tele', why: 'connected' }));
    const l = r.layouts.find((x) => x.id === 'sofa-facing')!, sofa = l.pieces.find((p) => p.slot === 'sofa')!, a = sofa.rot * Math.PI / 180;
    expect((2.5 - sofa.at[0]) * -Math.sin(a) + (0.06 - sofa.at[1]) * Math.cos(a)).toBeGreaterThan(1.7);
    expect(l.pieces.some((p) => p.slot === 'tv')).toBe(false);
    expect(l.pieces.filter((p) => p.raised).length).toBeGreaterThan(3);
    const adds = l.ops.filter((o) => o.op === 'item.add').map((o) => String((o as { name?: string }).name));
    expect(adds.indexOf('Rug')).toBeLessThan(adds.indexOf('Coffee table'));
    expect(l.coverings).toBe(1);
  }, 60000);

  test('what is there stays unless it is to be replaced; confirmed, kept, ruled and connected things stay even then', () => {
    const items = ['{id: sofa, type: sofa, at: [2.5, 3.3], rot: 180, size: [2, 0.9], name: Sofa}', '{id: chair, type: armchair, at: [4.2, 2.6], rot: 90, confirmed: [size], name: Old armchair}', '{id: plant, type: plant, at: [0.5, 3.4], size: [0.4, 0.4, 1], name: Plant}', '{id: piano, type: piano, at: [2.5, 0.4], name: Piano}'];
    const source = room({ items }), add = plan(source, { room: 'r' });
    expect(add.layouts.length).toBeGreaterThan(0);
    for (const l of add.layouts) { expect(l.removed).toEqual([]); expect(l.ops.some((o) => o.op === 'item.delete')).toBe(false); expect(l.pieces.some((p) => p.slot === 'sofa' || p.slot === 'plant')).toBe(false); }
    const all = plan(source, { room: 'r', replace: true, keep: ['plant'] });
    expect(Object.fromEntries(all.stays.map((s) => [s.id, s.why]))).toEqual({ chair: 'confirmed', plant: 'kept', piano: 'other' });
    expect(all.layouts[0]!.removed.map((x) => x.id)).toEqual(['sofa']);
    const text = applied(source, all.layouts[0]!);
    expect(text).toContain('# a made-up flat');
    expect(text).toContain('# south');
    expect(text).toContain('id: chair, type: armchair, at: [4.2, 2.6], rot: 90, confirmed: [size]');
  }, 60000);

  test('a small room lists what found no place', () => {
    const r = plan(room({ w: 2.9, d: 2.9, name: 'Bedroom' }), { room: 'r' });
    expect(r.layouts.length).toBeGreaterThan(0);
    for (const l of r.layouts) { expect(l.left.length).toBeGreaterThan(0); for (const x of l.left) { expect(['room', 'way']).toContain(x.why); expect(l.pieces.some((p) => p.slot === x.slot)).toBe(false); } }
  }, 60000);

  test('the look puts the style on the room too, and its colours are made once', () => {
    const source = room(), plain = plan(source, { room: 'r', limit: 1 }).layouts[0]!, look = plan(source, { room: 'r', look: true, limit: 1 }).layouts[0]!;
    expect(plain.ops.some((o) => o.op === 'room.set')).toBe(false);
    expect(look.ops.length).toBeGreaterThan(plain.ops.length);
    const made = look.ops.filter((o) => o.op === 'material.add').map((o) => (o as { id: string }).id);
    expect(new Set(made).size).toBe(made.length);
    applied(source, look);
  }, 60000);

  test('a kitchen, a bathroom or a room without a name is asked for, not guessed', () => {
    for (const name of ['Kitchen', 'Bathroom', 'R']) expect(() => plan(room({ name }), { room: 'r' })).toThrow(/say what/);
    expect(() => plan(room(), { room: 'r', keep: ['nothing'] })).toThrow(/nothing/);
  });
});

test('what a room is for, and what a thing is', () => {
  const kind = (name: string): FurnishKind | null => furnishKindOf({ name }).kind;
  expect(['Living room', 'Vardagsrum', 'Living room and kitchen', 'Kitchen and dining', 'Matsal', 'Sovrum', 'Barnrum', 'Study', 'Hall', 'Kitchen', 'Garage'].map(kind)).toEqual(['living', 'living', 'living', 'dining', 'dining', 'bedroom', 'child', 'office', 'hall', null, null]);
  const slot = (type: string, size: [number, number, number], item?: object) => slotOf({ type, size, z0: 0 }, item);
  expect(slot('box', [2.3, 0.9, 0.8], { model: 'lib:sofa-3-seat' })).toBe('sofa');
  expect(slot('table', [1.2, 0.6, 0.45])).toBe('coffee_table');
  expect(slot('table', [1.8, 0.9, 0.74])).toBe('dining_table');
  expect(slot('sideboard', [0.45, 0.4, 0.5], { name: 'Bedside table' })).toBe('bedside');
  expect(slot('box', [0.95, 0.38, 0.46], { model: 'benchCushion', name: 'Hall bench' })).toBe('hall_bench');
  expect(slot('box', [0.45, 0.15, 0.4], { model: 'pillow', name: 'Cushion 1' })).toBe('cushions');
  expect(slot('piano', [1.5, 0.6, 1.2])).toBeNull();
  expect(Object.values(NAMES).every((n) => n.length > 1)).toBe(true);
});

test('the command: a dry run, a write that needs the revision, and an alternative', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hs-furnish-')), file = join(dir, 'house.yaml'), source = room(), out: string[] = [], err: string[] = [], log = console.log, error = console.error;
  writeFileSync(file, source);
  console.log = (x) => { out.push(String(x)); };
  console.error = (x) => { err.push(String(x)); };
  const rev = createHash('sha256').update(source).digest('base64url'), base = ['furnish', file, 'white-oak', '--room', 'r'];
  try {
    expect(await runStyle([...base, '--json'])).toBe(0);
    const r = JSON.parse(out.pop()!);
    expect(r).toMatchObject({ check: 'furnish', dryRun: true, revision: rev, feasible: true });
    expect(await runStyle(base)).toBe(0);
    expect(out.pop()).toContain('dry run');
    expect(await runStyle([...base, '--write'])).toBe(2);
    expect(await runStyle(['furnish', file, 'white-oak'])).toBe(2);
    expect(await runStyle(['apply', file, 'white-oak', '--replace'])).toBe(2);
    expect(await runStyle([...base, '--alt', 'Cosy', '--layout', '2'])).toBe(0);
    expect(loadHouse(readFileSync(file, 'utf8')).house.floors[0]!.furniture).toEqual([]);
    writeFileSync(file, source);
    expect(readFileSync(join(dir, 'house.alts/Cosy.yaml'), 'utf8')).toContain('lib:');
    expect(await runStyle([...base, '--write', '--expect', rev])).toBe(0);
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('# a made-up flat');
    expect(loadHouse(text).house.floors[0]!.furniture.length).toBe(r.layouts[0].pieces.length);
    expect(await runStyle([...base, '--write', '--expect', rev])).toBe(3);
  } finally { console.log = log; console.error = error; rmSync(dir, { recursive: true, force: true }); }
}, 60000);

describe('floor lamps (#1044)', () => {
  const lampsAt = (l: FurnishLayout) => l.pieces.filter((p) => p.name === NAMES.floor_lamp).length;
  test('a floor lamp that stands by the seats, linked or not, is the one: no second', () => {
    const source = example('bungalow');
    expect(slotOf({ type: 'lamp', size: [0.3, 0.3, 1.5], z0: 0 }, { kind: 'floor' })).toBe('floor_lamp');
    const r = plan(source, { room: 'living', replace: true });
    expect(r.stays.some((x) => /reading-lamp/.test(x.id))).toBe(true);
    for (const l of r.layouts) expect([l.id, lampsAt(l)]).toEqual([l.id, 0]);
  });
  test('a room without one gets one at most', () => {
    const r = plan(room({ w: 6, d: 5 }), { room: 'r' }), n = r.layouts.map(lampsAt);
    expect(Math.max(...n)).toBe(1);
  });
});

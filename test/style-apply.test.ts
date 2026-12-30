// Applying a home style (#976): recolours what is there, moves and removes nothing, keeps furniture that is confirmed, what is
// linked to Home Assistant, outdoor shades and what the owner keeps (a kept room with all in it), and changes nothing the second time. A made-up flat and an example house.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { planStyle, type StylePlan } from '../src/core/style-apply.ts';
import { loadStyles } from '../src/cli/styles.ts';
import { libraryModels } from '../src/cli/library.ts';
import { runStyle } from '../src/cli/style.ts';

const flat = readFileSync(new URL('./fixtures/styles/flat.yaml', import.meta.url), 'utf8');
const villa = readFileSync(new URL('../examples/small-villa/house.yaml', import.meta.url), 'utf8');
const styles = loadStyles();
const style = (id: string) => styles.find((s) => s.id === id)!;
const roles = new Map(libraryModels().map((m) => [m.id, Object.keys(m.roles ?? {})]));
const plan = (text: string, id: string, o: Parameters<typeof planStyle>[3] = {}): StylePlan => { const raw = HouseDocument.parse(text).raw(); return planStyle(raw, normalize(raw), style(id), { modelRoles: roles, ...o }); };
const apply = (text: string, p: StylePlan) => (p.ops.length ? stageCommands(text, p.ops as any, false, { maxOps: p.ops.length }).document.toString() : text);
const raw = (text: string) => HouseDocument.parse(text).raw();

/** Everything that is not a look: places, sizes, kinds, names, ids and Home Assistant links. */
function shape(text: string): unknown {
  const LOOK = new Set(['material', 'finish', 'floor', 'ceiling', 'frame', 'fabric', 'soft', 'metal', 'worktop', 'covering', 'materials', 'id']);
  const strip = (v: unknown): unknown => Array.isArray(v) ? v.map(strip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !LOOK.has(k)).map(([k, x]) => [k, strip(x)])) : v;
  return strip(raw(text));
}
const entities = (text: string) => JSON.stringify(raw(text)).match(/"(cover|light|binary_sensor|sensor|media_player|climate)\.[a-z0-9_]+"/g)?.sort();

describe('a style on the made-up flat', () => {
  const p = plan(flat, 'white-oak');
  const after = apply(flat, p);
  const r = raw(after), f = r.floors[0];
  const m = (id: string) => r.materials?.[id];

  test('floors, walls by room, trim, sofa, rug and wooden furniture change', () => {
    expect(m(f.rooms[0].floor)).toMatchObject({ like: 'wood_floor', color: '#c8a97e' });
    expect(m('trim')).toMatchObject({ color: '#f2f0eb' });
    expect(m(f.furniture[0].material)).toMatchObject({ name: 'Grey weave' });
    expect(m(f.furniture[2].material)).toMatchObject({ like: 'rug' });
    expect(m(f.furniture[4].material)).toMatchObject({ like: 'oak' });
  });
  test('a face that looks into two rooms of other colours is painted room by room, as wall.paint does it', () => {
    const g = raw(apply(flat, plan(flat, 'warm-grey-framed')));
    const bands = normalize(g).floors[0].walls[0].bands?.n ?? [];
    expect(bands.map((b) => [g.materials[b.material].name, b.a ?? null, b.b ?? null])).toEqual(expect.arrayContaining([['Warm grey-beige', null, 4], ['Light grey-beige', 4, null]]));
  });
  test('the tiles behind the worktop stay, under the style\'s wall colour', () => {
    const fin = f.walls[2].finish.s;
    expect(fin.find((b: any) => b.material === 'wall_tiles')).toEqual({ material: 'wall_tiles', z: [0.9, 1.5], offset: 0.2, width: 2.6 });
  });
  test('the window without a covering gets the living room\'s; the linked blind and the confirmed armchair are kept and named', () => {
    expect(f.walls[0].openings[0].covering).toMatchObject({ type: 'curtain' });
    expect(f.walls[0].openings[1].covering).toEqual({ type: 'roller', material: '#c9c2b4', entity: 'cover.kitchen_blind' });
    expect(f.furniture[1].material).toBe('#a05030');
    expect(p.kept.map((k) => k.why)).toEqual([expect.stringMatching(/Home Assistant/), expect.stringMatching(/confirmed/)]);
  });
  test('the TV is left alone', () => expect(f.furniture[3]).toEqual(raw(flat).floors[0].furniture[3]));
  test('nothing moves, nothing is removed, links stay', () => {
    expect(shape(after)).toEqual(shape(flat));
    expect(entities(after)).toEqual(entities(flat));
  });
  test('applying twice changes nothing the second time', () => {
    expect(plan(after, 'white-oak').ops).toEqual([]);
  });
  test('another style after it recolours again, and back again is the first look', () => {
    const green = apply(after, plan(after, 'deep-green-cognac'));
    expect(green).not.toBe(after);
    const back = apply(green, plan(green, 'white-oak'));
    expect(plan(back, 'white-oak').ops).toEqual([]);
    expect(raw(back).floors[0].rooms.map((x: any) => x.floor)).toEqual(f.rooms.map((x: any) => x.floor));
  });
  test('--rooms: only those rooms; trim and a face shared with another room are left', () => {
    const q = plan(flat, 'sage-sixties', { rooms: ['living'] });
    const k = raw(apply(flat, q));
    expect(k.floors[0].rooms[1].floor).toBe('floor_tiles');
    expect(k.floors[0].rooms[0].floor).not.toBe('wood_floor');
    expect(k.materials?.trim).toBeUndefined();
    expect(q.notes.join(' ')).toMatch(/outside the rooms given/);
    expect(() => plan(flat, 'sage-sixties', { rooms: ['attic'] })).toThrow(/no room 'attic'/);
  });
  test('--keep: the owner\'s things keep their look', () => {
    const q = plan(flat, 'white-oak', { keep: ['ground:sofa:sofa', 'ground/kitchen'] });
    const k = raw(apply(flat, q));
    expect(k.floors[0].furniture[0].material).toBe('#8d939a');
    expect(k.floors[0].rooms[1].floor).toBe('floor_tiles');
    expect(q.kept.map((x) => x.ref)).toEqual(expect.arrayContaining(['ground:sofa:sofa', 'ground/kitchen']));
  });
  test('no accent wall: every face looking into one room has that room\'s colour', () => {
    const h = normalize(r);
    const walls = h.floors[0].walls;
    const east = walls[1]!.finish?.w, west = walls[3]!.finish?.e;
    expect(east).toBe(f.walls[4].finish?.e ?? east);   // the kitchen's east wall and the inner wall's kitchen side alike
    expect(west).toBe(f.walls[4].finish?.w ?? west);
  });
});

describe('every style on an example house', () => {
  for (const s of styles) test(s.id, () => {
    const p = plan(villa, s.id);
    expect(p.ops.length).toBeGreaterThan(20);
    const after = apply(villa, p);
    expect(shape(after)).toEqual(shape(villa));
    expect(entities(after)).toEqual(entities(villa));
    expect(plan(after, s.id).ops).toEqual([]);
    normalize(raw(after));   // it loads
  });
});

describe('the command', () => {
  const copy = () => { const dir = mkdtempSync(join(tmpdir(), 'style-')); const file = join(dir, 'house.yaml'); writeFileSync(file, flat); return file; };
  const quiet = async (argv: string[]) => { const log = console.log, err = console.error; const out: string[] = []; console.log = (...a) => out.push(a.join(' ')); console.error = (...a) => out.push(a.join(' ')); try { return { code: await runStyle(argv), out: out.join('\n') }; } finally { console.log = log; console.error = err; } };

  test('list and show', async () => {
    expect((await quiet(['list'])).out.split('\n')).toHaveLength(styles.length);
    expect((await quiet(['show', 'sage-sixties'])).out).toMatch(/living +walls Sage #b7bfa8/);
    expect((await quiet(['show', 'nope'])).code).toBe(2);
  });
  test('a dry run writes nothing; --write needs --expect and makes it; the second time nothing', async () => {
    const file = copy();
    const dry = await quiet(['apply', file, 'white-oak', '--json']);
    expect(readFileSync(file, 'utf8')).toBe(flat);
    const rev = JSON.parse(dry.out).revision;
    expect((await quiet(['apply', file, 'white-oak', '--write'])).code).toBe(2);
    expect((await quiet(['apply', file, 'white-oak', '--write', '--expect', 'stale'])).code).toBe(3);
    expect((await quiet(['apply', file, 'white-oak', '--write', '--expect', rev])).code).toBe(0);
    expect(readFileSync(file, 'utf8')).not.toBe(flat);
    expect((await quiet(['apply', file, 'white-oak'])).out).toMatch(/0 changes \(it is on the house already\)/);
  });
  test('--alt saves a look alternative and leaves the house\'s look', async () => {
    const file = copy();
    const r = await quiet(['apply', file, 'family-blue-kitchen', '--alt', 'Blue kitchen']);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/look alternative blue-kitchen/);
    expect(existsSync(`${file.replace(/\.yaml$/, '')}.alts`) || readdirSync(join(file, '..')).some((n) => n.includes('alts'))).toBe(true);
    expect(shape(readFileSync(file, 'utf8'))).toEqual(shape(flat));
    expect(raw(readFileSync(file, 'utf8')).floors[0].rooms[0].floor).toBe('wood_floor');
  });
});

// review of #976: what the style must leave as it is
describe('what a style leaves', () => {
  test('an outdoor shade or shutter is not the style\'s: kept, and the plan still applies', () => {
    const text = flat.replace('{type: window, offset: 1, width: 1.2}', '{type: window, offset: 1, width: 1.2, covering: {type: roller, side: out, material: "#555555"}}');
    const p = plan(text, 'greige-linen');   // it wants curtains in the living room
    expect(p.ops.some((o) => o.op === 'opening.set' && JSON.stringify(o).includes('curtain'))).toBe(false);
    expect(p.kept.some((k) => /outdoors/.test(k.why))).toBe(true);
    const after = raw(apply(text, p));
    expect(after.floors[0].walls[0].openings[0].covering).toEqual({ type: 'roller', side: 'out', material: '#555555' });
    // a shutter with no side is outdoors too
    const shutter = flat.replace('{type: window, offset: 1, width: 1.2}', '{type: window, offset: 1, width: 1.2, covering: {type: shutter}}');
    expect(plan(shutter, 'greige-linen').kept.some((k) => /shutter is outdoors/.test(k.why))).toBe(true);
  });

  test('a kept room keeps all that is in it: floor, walls, windows and furniture; a shared face is painted on the other room\'s part only', () => {
    const text = flat.replace('{type: window, offset: 5, width: 1, covering: {type: roller, material: "#c9c2b4", entity: cover.kitchen_blind}}', '{type: window, offset: 5, width: 1}');
    const p = plan(text, 'warm-grey-framed', { keep: ['ground/kitchen'] });
    const before = raw(text).floors[0], after = raw(apply(text, p)).floors[0];
    expect(p.kept.some((k) => k.ref === 'ground/kitchen' && /all that is in it/.test(k.why))).toBe(true);
    expect(after.rooms[1]).toEqual(before.rooms[1]);
    expect(after.walls[1]).toEqual(before.walls[1]);                                 // only the kitchen looks at it
    expect(after.walls[0].openings[1]).toEqual(before.walls[0].openings[1]);         // the kitchen's window
    expect(after.furniture[4]).toEqual(before.furniture[4]);                         // the dining table in the kitchen
    // the long walls along both rooms: no finish for the whole face, only the living room's part (x < 4) painted
    for (const [wi, x0] of [[0, 0], [2, 7]] as const) {
      expect(p.ops.some((o) => o.op === 'wall.set' && o.wall === `ground.walls[${wi}]`)).toBe(false);
      const paints = p.ops.filter((o) => o.op === 'wall.paint' && o.wall === `ground.walls[${wi}]`);
      expect(paints.length).toBeGreaterThan(0);
      for (const o of paints) expect(Math.abs(x0 - Number(o.at))).toBeLessThan(4);
    }
    // the living room still changes
    expect(after.rooms[0]).not.toEqual(before.rooms[0]);
    expect(after.furniture[0]).not.toEqual(before.furniture[0]);
  });

  test('a kept or confirmed cabinet keeps its whole kitchen run, and says why', () => {
    const units = [
      '      - {type: kitchen_unit, unit: base_door, run: k, at: [6.7, 2.69], rot: 180, size: [0.6, 0.62, 0.91], material: "#ffffff", worktop: worktop}',
      '      - {type: kitchen_unit, unit: base_drawers, run: k, at: [6.1, 2.69], rot: 180, size: [0.6, 0.62, 0.91], material: "#ffffff", worktop: worktop, confirmed: [position]}',
    ].join('\n');
    const text = flat.trimEnd() + '\n' + units + '\n';
    const p = plan(text, 'family-blue-kitchen');
    expect(p.ops.some((o) => o.op === 'kitchen.style')).toBe(false);
    expect(p.kept.some((k) => /kitchen run 'k'.*the whole run stays/.test(k.why))).toBe(true);
    const k = raw(apply(text, p)).floors[0].furniture.filter((it: any) => it.run === 'k');
    expect(k.map((it: any) => it.material)).toEqual(['#ffffff', '#ffffff']);
    // with neither kept, the run is styled as one
    expect(plan(text.replace(', confirmed: [position]', ''), 'family-blue-kitchen').ops.some((o) => o.op === 'kitchen.style')).toBe(true);
  });

  test('a kitchen run standing partly in a kept room, or outside the rooms given, stays whole', () => {
    // one unit in the kitchen (x > 4), one in the living room (x < 4), both of run k
    const units = [
      '      - {type: kitchen_unit, unit: base_door, run: k, at: [4.3, 2.69], rot: 180, size: [0.6, 0.62, 0.91], material: "#ffffff", worktop: worktop}',
      '      - {type: kitchen_unit, unit: base_drawers, run: k, at: [3.7, 2.69], rot: 180, size: [0.6, 0.62, 0.91], material: "#ffffff", worktop: worktop}',
    ].join('\n');
    const text = flat.trimEnd() + '\n' + units + '\n';
    for (const o of [{ keep: ['ground/living'] }, { keep: ['ground/kitchen'] }, { rooms: ['kitchen'] }]) {
      const p = plan(text, 'family-blue-kitchen', o);
      expect(p.ops.some((x) => x.op === 'kitchen.style')).toBe(false);
      expect(p.kept.some((k) => k.ref === 'ground/run:k')).toBe(true);
    }
    expect(plan(text, 'family-blue-kitchen').ops.some((x) => x.op === 'kitchen.style')).toBe(true);
  });
});

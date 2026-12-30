import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import YAML from 'yaml';
import { planRecipe, runRecipe, RecipeError } from '../src/core/recipes/index.ts';
import { applyCommands } from '../src/app/commands.ts';
import { History } from '../src/app/history.ts';
import { HouseDocument, loadHouse } from '../src/core/index.ts';
import { wallPieces } from '../src/geom/clearance.ts';

// Made-up rooms: a living room, a bedroom east of it and an L-shaped hall north of both.
const EMPTY = '# made up\nhouse: Made up\nsite: {ground: false}\nfloors:\n  - {id: ground, z: 0, height: 2.5} # keep me\n';
const ROOMS = () => [
  { name: 'Living', width: 4, depth: 3.6, openings: [
    { kind: 'door', wall: 's', at: 0.5, width: 0.9, hinge: 'w', swing: 'in' }, { kind: 'window', wall: 'w', at: 1, width: 1.2, sill: 0.9, head: 2.1 }, { kind: 'door', wall: 'e', at: 1, width: 0.8 }] },
  { name: 'Bedroom', width: 3, depth: 3.6, east_of: 'living' },
  { name: 'Hall', outline: [[0, 0], [7.12, 0], [7.12, 1.5], [3, 1.5], [3, 2.5], [0, 2.5]], north_of: 'living' },
];
const floor = (params: Record<string, unknown> = {}, text = EMPTY) => runRecipe(text, 'measured-floor', { rooms: ROOMS(), inner: 0.12, outer: 0.3, ...params });
const err = (f: () => unknown) => { try { f(); } catch (e) { if (e instanceof RecipeError) return e; throw e; } throw new Error('expected a RecipeError'); };
const ground = (text: string) => YAML.parse(text).floors[0];
const two = (b: Record<string, unknown>, extra: Record<string, unknown> = {}, a: Record<string, unknown> = {}) =>
  runRecipe(EMPTY, 'measured-floor', { rooms: [{ name: 'A', width: 4, depth: 3, ...a }, { name: 'B', width: 3, depth: 3, ...b }], ...extra });

describe('measured-floor', () => {
  test('one wall between neighbours, outer walls round the rest, rooms on the centre lines, inner sizes as measured', () => {
    const r = floor();
    expect([r.problems, r.warnings]).toEqual([[], []]);
    const f = ground(r.text);
    const lines = f.walls.map((w: any) => [...w.from, ...w.to, w.thickness, !!w.outer]).sort();
    // outer faces at 0: centre lines 0.15; inner walls between 0.3..4.3 and 4.42..7.42, 0.3..3.9 and 4.02..
    expect(lines).toEqual([...[
      [0.15, 0.15, 7.57, 0.15, 0.3, true], [3.45, 5.67, 7.57, 5.67, 0.3, true], [0.15, 6.67, 3.45, 6.67, 0.3, true], [0.15, 3.96, 7.57, 3.96, 0.12, false],
      [0.15, 0.15, 0.15, 6.67, 0.3, true], [3.45, 5.67, 3.45, 6.67, 0.3, true], [7.57, 0.15, 7.57, 5.67, 0.3, true], [4.36, 0.15, 4.36, 3.96, 0.12, false]]].sort());
    expect(f.rooms.map((x: any) => x.rects ?? x.points)).toEqual([[[0.15, 0.15, 4.36, 3.96]], [[4.36, 0.15, 7.57, 3.96]],
      [[0.15, 3.96], [7.57, 3.96], [7.57, 5.67], [3.45, 5.67], [3.45, 6.67], [0.15, 6.67]]]);
    expect(r.notes.outside).toEqual({ width: 7.72, depth: 6.82 });
    // the openings, measured from the inner corner: offset along the wall = 0.15 (to the corner) + the distance
    const openings = f.walls.flatMap((w: any) => (w.openings ?? []).map((o: any) => [o.type, o.offset, o.width]));
    expect(openings).toEqual([['door', 0.65, 0.9], ['window', 1.15, 1.2], ['door', 1.15, 0.8]]);
    const door = loadHouse(r.text).house.floors[0].doors[0];
    expect([door.hinge[0], Math.round(door.free[0] * 1000) / 1000, door.opens]).toEqual([0.8, 1.7, 'n']);
    expect(r.text).toContain('# keep me');
  });
  test('guessed unless the caller says measured; what rests on an assumed thickness stays guessed', () => {
    const marks = (text: string) => { const f = ground(text); return { walls: f.walls.map((w: any) => w.confirmed ?? []), guessed: f.walls.map((w: any) => w.guessed ?? []), room: f.rooms[0] }; };
    expect(floor().text).not.toContain('confirmed');
    expect(marks(floor().text).room.guessed).toEqual(expect.anything());
    const sure = marks(floor({ measured: 'yes' }).text);
    expect(sure.room.confirmed).toEqual(expect.anything());
    expect(sure.room.guessed).toBeUndefined();
    const half = marks(runRecipe(EMPTY, 'measured-floor', { rooms: ROOMS(), measured: 'yes' }).text);
    expect(half.walls.every((c: unknown[]) => c.length === 0)).toBe(true);
    expect(half.room.confirmed).toBeUndefined();
    const window = ground(floor({ measured: 'yes' }).text).walls[4].openings[0];
    expect(window.confirmed).toBe('all');
    const door = ground(floor({ measured: 'yes' }).text).walls[0].openings[0];
    expect([door.confirmed, door.guessed]).toEqual([['width', 'offset'], ['height']]);
  });
  test('contradictions are refused with the numbers', () => {
    expect(err(() => two({ east_of: 'a', at: [4.6, 0.3] }, {}, { at: [0.3, 0.3] })).message).toMatch(/at puts its west face at 4.6 m, east_of a at 4.42 m \(0.18 m apart\)/);
    expect(err(() => two({ at: [4.5, 0.3] }, { inner: 0.12 }, { at: [0.3, 0.3] })).message).toMatch(/0.2 m apart but the wall between them is 0.12 m/);
    expect(err(() => two({ at: [3, 1] }, {}, { at: [0, 0] })).message).toMatch(/overlap by 1 m x 2 m/);
    expect(err(() => two({ at: [4.7, 0] }, { outer: 0.4 }, { at: [0, 0] })).message).toMatch(/0.7 m between them is too much for one wall and too little for two/);
    expect(err(() => two({ east_of: 'a', depth: 3.02 })).message).toMatch(/faces of a \(3.3 m\) and b \(3.32 m\) differ by 0.02 m/);
    expect(err(() => floor({ 'overall-width': 8 })).message).toMatch(/add up to 7.72 m width outside, --overall-width is 8 m \(0.28 m apart\)/);
    expect(floor({ 'overall-width': 7.72, 'overall-depth': '682 cm' }).problems).toEqual([]);
    // the same door seen from both sides is one door; seen differently it is refused
    const door = (at: number) => ({ openings: [{ kind: 'door', wall: 'w', at, width: 0.8 }] });
    const a = { openings: [{ kind: 'door', wall: 'e', at: 1, width: 0.8 }] };
    expect(two({ east_of: 'a', ...door(1) }, {}, a).text.match(/type: door/g)).toHaveLength(1);
    expect(err(() => two({ east_of: 'a', ...door(1.2) }, {}, a)).message).toMatch(/a puts it at 1.15 m-1.95 m along the wall, b at 1.35 m-2.15 m/);
    expect(err(() => two({ east_of: 'a', openings: [{ kind: 'door', wall: 'n', at: 2.5, width: 0.9 }] })).message).toMatch(/2.5 m \+ 0.9 m = 3.4 m but the n wall of b is 3 m/);
  });
  test('parameters and prerequisites in plain words', () => {
    expect(err(() => planRecipe(EMPTY, 'measured-floor', {})).message).toMatch(/needs --rooms/);
    expect(err(() => planRecipe(EMPTY, 'measured-floor', { rooms: '[{' })).message).toMatch(/not valid JSON/);
    expect(err(() => two({})).message).toMatch(/have no place/);
    expect(err(() => two({ east_of: 'c' })).message).toMatch(/not another room/);
    expect(err(() => two({ east_of: 'a', colour: 'red' })).message).toMatch(/no field 'colour'/);
    expect(err(() => two({ outline: [[0, 0], [3, 1], [3, 3], [0, 3]], east_of: 'a' })).message).toMatch(/slanted/);
    expect(err(() => floor({}, floor().text)).message).toMatch(/has 8 wall\(s\)/);
    expect(err(() => floor({ height: 3 })).message).toMatch(/floor ground is 2.5 m high/);
    expect(floor({ floor: 'loft' }).ops[0]).toEqual({ op: 'floor.add', id: 'loft', height: 2.5 } as any);
  });
});

const HOUSE = floor().text;
const devices = (list: string[], p: Record<string, unknown> = {}, text = HOUSE) => runRecipe(text, 'room-devices', { room: 'living', devices: list, ...p });
type Placed = Record<string, any>;
const placed = (r: { notes: Record<string, unknown> }, kind: string) => (r.notes.placed as Placed[]).filter(p => p.kind === kind);

describe('room-devices', () => {
  // the living room inside: x 0.3..4.3, y 0.3..3.9; front door x 0.8..1.7 hinged west; a door in the east wall y 1.3..2.1
  const front = () => (JSON.parse(JSON.stringify(devices(['switch:2'], {}).notes.placed)) as Placed[])[0].door as string;
  test('switch by the door on the handle side, sockets clear of openings, smoke alarm away from walls', () => {
    const r = devices(['lamp', 'switch:2', 'socket:4', 'smoke', 'motion', 'thermostat']);
    expect([r.problems, r.warnings]).toEqual([[], []]);
    const [a, b] = placed(r, 'switch');
    expect([a.offset, a.beside, b.offset, b.beside]).toEqual([1.7, 'handle', 2.1, 'handle']);   // 0.15 m past each latch end
    expect(placed(r, 'thermostat')[0].offset).toBe(1.9);
    const f = ground(r.text);
    for (const w of f.walls) for (const p of w.electrical ?? []) {
      for (const o of w.openings ?? []) expect(p.offset < o.offset - 0.04 || p.offset > o.offset + o.width + 0.04).toBe(true);
      if (p.type === 'outlet') for (const o of w.openings ?? []) expect(p.offset < o.offset - 0.099 || p.offset > o.offset + o.width + 0.099).toBe(true);
    }
    expect(placed(r, 'socket')).toHaveLength(4);
    const [x, y] = placed(r, 'smoke')[0].at;
    expect(Math.min(x - 0.3, 4.3 - x, y - 0.3, 3.9 - y)).toBeGreaterThanOrEqual(0.5 - 1e-6);
    expect(f.furniture[0]).toMatchObject({ name: 'Smoke alarm', z: 2.46 });
    expect(placed(r, 'lamp')[0].at).toEqual([2.255, 2.055]);
    const m = placed(r, 'motion')[0].at;
    expect(m[0]).toBeGreaterThan(4);   // the corner farthest from the front door
    expect(m[1]).toBeGreaterThan(3.6);
  });
  test('only the given entity ids are written; the rest is listed as unbound, with the commissioning check', () => {
    const r = devices(['lamp=light.living', 'switch=switch.hall', 'socket', 'smoke=binary_sensor.smoke'], { door: front() });
    expect(r.text).toContain('entity: light.living');
    expect(r.text).toContain('entity: switch.hall');
    expect(r.text.match(/entity:/g)).toHaveLength(3);
    expect((r.notes.unbound as Placed[]).map(u => u.kind)).toEqual(['socket']);
    const com = r.notes.commissioning as { unbound: { kind: string }[] };
    expect(com.unbound.map(u => u.kind).sort()).toEqual(['door', 'door', 'room', 'window']);
    const bare = devices(['lamp']).notes.commissioning as { unbound: { kind: string }[] };
    expect(bare.unbound.some(u => u.kind === 'lamp')).toBe(true);
    expect(devices(['lamp']).text).not.toContain('entity:');
  });
  test('refusals: unknown device, wrong or used entity, several doors, no door, no room for it', () => {
    expect(err(() => devices(['toaster'])).candidates).toContainEqual({ devices: 'socket' });
    expect(err(() => devices(['lamp=kitchen'])).message).toMatch(/not an entity id/);
    expect(err(() => devices(['motion=light.x'])).message).toMatch(/binary_sensor/);
    expect(err(() => devices(['lamp=light.a+light.a'])).message).toMatch(/twice/);
    expect(err(() => devices(['lamp=light.living'], {}, devices(['lamp=light.living']).text)).message).toMatch(/already bound/);
    expect(err(() => devices(['switch'])).code).toBe('ambiguous');
    expect(err(() => devices(['switch:3'])).code).toBe('impossible');
    expect(err(() => devices(['leak'])).message).toMatch(/add the fixtures first/);
    expect(err(() => runRecipe(HOUSE, 'room-devices', { devices: ['lamp'] })).code).toBe('ambiguous');
    const shut = runRecipe(EMPTY, 'measured-floor', { rooms: [{ name: 'Box', width: 0.9, depth: 0.9 }] }).text;
    expect(err(() => runRecipe(shut, 'room-devices', { devices: ['switch'] })).message).toMatch(/missing: a door/);
    expect(err(() => runRecipe(shut, 'room-devices', { devices: ['smoke'] })).message).toMatch(/0.5 m from every wall/);
  });
});

test('one undo step each: undo gives the exact bytes back', () => {
  for (const [text, name, params] of [[EMPTY, 'measured-floor', { rooms: ROOMS(), measured: 'yes', inner: 0.12, outer: 0.3 }],
    [HOUSE, 'room-devices', { room: 'living', devices: ['lamp', 'switch:2', 'socket:3', 'smoke', 'motion'] }]] as const) {
    const doc = HouseDocument.parse(text), before = doc.toString();
    const history = new History();
    applyCommands(doc, planRecipe(text, name, params).ops);
    history.push(before);
    expect(doc.toString()).not.toBe(before);
    expect(history.undo(doc.toString())).toBe(before);
  }
});

test('CLI: a dry run and every refusal leave the file byte-identical; --write applies once', () => {
  const cmd = join(import.meta.dir, '../src/cli/main.ts'), dir = mkdtempSync(join(tmpdir(), 'recipe-floor-'));
  const file = join(dir, 'house.yaml');
  writeFileSync(file, EMPTY);
  const env = { ...process.env, HOME_STUDIO_CACHE: join(dir, 'cache') };
  const run = (...args: string[]) => {
    const p = Bun.spawnSync([process.execPath, cmd, 'recipe', 'run', file, ...args], { env });
    return { status: p.exitCode, body: JSON.parse(p.stdout.toString()) };
  };
  const rooms = ['measured-floor', '--rooms', JSON.stringify(ROOMS())];
  const dry = run(...rooms);
  expect([dry.status, dry.body.dryRun]).toEqual([0, true]);
  expect(run(...rooms, '--overall-width', '9', '--write', '--expect', dry.body.revision).status).toBe(2);
  expect(run('room-devices', '--devices', 'lamp', '--write', '--expect', dry.body.revision).status).toBe(6);
  expect(readFileSync(file, 'utf8')).toBe(EMPTY);
  const done = run(...rooms, '--write', '--expect', dry.body.revision);
  expect(done.status).toBe(0);
  const after = readFileSync(file, 'utf8');
  expect(run(...rooms, '--write', '--expect', done.body.revision).status).toBe(6);
  expect(run('room-devices', '--room', 'living', '--devices', 'lamp,leak', '--write', '--expect', done.body.revision).status).toBe(6);
  expect(readFileSync(file, 'utf8')).toBe(after);
  expect(run('room-devices', '--room', 'living', '--devices', 'lamp,socket:2', '--write', '--expect', done.body.revision).status).toBe(0);
  rmSync(dir, { recursive: true, force: true });
}, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)

// ---- the built walls --------------------------------------------------------------------------------------------

/** What is wrong with the built walls seen from the measured rooms: wall solid anywhere inside a room's inner outline
 *  (sampled every 4 cm), or a face with no wall right behind it (6 mm outside it, every 10 cm). */
function geometry(r: ReturnType<typeof runRecipe>, asked: Record<string, any>[]) {
  const made = r.notes.rooms as { room: string; inner: [number, number]; at: [number, number] }[];
  const f = loadHouse(r.text).house.floors.find(x => x.id === r.notes.floor)!;
  const rects = f.walls.map(w => w.rect);
  const solids = [...rects, ...wallPieces(f.walls).map(p => { const xs = p.body.map(q => q[0]), ys = p.body.map(q => q[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; })];
  const out: string[] = [];
  made.forEach((m, i) => {
    const poly: [number, number][] = (asked[i].outline ?? [[0, 0], [asked[i].width, 0], [asked[i].width, asked[i].depth], [0, asked[i].depth]]).map((p: number[]) => [p[0] + m.at[0], p[1] + m.at[1]]);
    const inside = (x: number, y: number) => poly.reduce((c, [x1, y1], a) => { const [x2, y2] = poly[(a + poly.length - 1) % poly.length]; return (y1 > y) !== (y2 > y) && x < x1 + ((y - y1) / (y2 - y1)) * (x2 - x1) ? !c : c; }, false);
    for (let x = m.at[0] + 0.0035; x < m.at[0] + m.inner[0]; x += 0.04) for (let y = m.at[1] + 0.0035; y < m.at[1] + m.inner[1]; y += 0.04)
      if (inside(x, y) && solids.some(([a, b, c, d]) => x > a + 0.002 && x < c - 0.002 && y > b + 0.002 && y < d - 0.002)) { out.push(`${m.room}: wall inside at ${x.toFixed(3)}, ${y.toFixed(3)}`); return; }
    poly.forEach((a, k) => {
      const b = poly[(k + 1) % poly.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L];
      for (let u = 0.02; u < L - 0.01; u += 0.1) {
        const x = a[0] + ((b[0] - a[0]) * u) / L, y = a[1] + ((b[1] - a[1]) * u) / L, to = inside(x + n[0] * 0.006, y + n[1] * 0.006) ? -0.006 : 0.006;
        const px = x + n[0] * to, py = y + n[1] * to;
        if (!rects.some(([p, q, c, d]) => px >= p - 1e-6 && px <= c + 1e-6 && py >= q - 1e-6 && py <= d + 1e-6)) { out.push(`${m.room}: no wall at ${px.toFixed(3)}, ${py.toFixed(3)}`); return; }
      }
    });
  });
  return out;
}

test('no built wall stands in a measured room: thick outer walls ending on a thin one', () => {
  const rooms = [{ name: 'Hall', width: 2, depth: 4 }, { name: 'Living', width: 5, depth: 4, east_of: 'Hall' }, { name: 'Bedroom', width: 3.4, depth: 3, north_of: 'LIVING' }];
  const r = runRecipe(EMPTY, 'measured-floor', { rooms, inner: 0.1, outer: 0.3 });
  expect([geometry(r, rooms), r.problems, r.warnings]).toEqual([[], [], []]);
  expect(r.changes.some(c => 'warnings' in c && c.op === 'wall.add')).toBe(false);
});

test('no built wall stands in a measured room: random layouts and thicknesses', () => {
  let seed = 11; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const pick = <T>(list: T[]) => list[Math.floor(rnd() * list.length)];
  let built = 0;
  for (let n = 0; n < 250; n++) {
    const rooms: Record<string, unknown>[] = [{ name: 'R0', width: pick([2, 3, 4, 5]), depth: pick([2, 3, 4, 5]) }];
    for (let i = 1, k = 2 + Math.floor(rnd() * 3); i < k; i++) rooms.push({ name: 'R' + i, width: pick([2, 2.5, 3, 3.6, 4, 5]), depth: pick([2, 2.5, 3, 3.6, 4, 5]),
      [pick(['east_of', 'north_of', 'west_of', 'south_of'])]: 'r' + Math.floor(rnd() * i), ...(rnd() < 0.4 ? { align: pick(['n', 's', 'e', 'w']) } : {}), ...(rnd() < 0.2 ? { wall: pick([0.08, 0.2, 0.3]) } : {}) });
    for (const q of rooms as any[]) if (rnd() < 0.3) {   // an L: one corner cut away
      const W = q.width, D = q.depth, a = pick([0.8, 1]), b = pick([0.8, 1]);
      q.outline = pick([[[0, 0], [W, 0], [W, D - b], [W - a, D - b], [W - a, D], [0, D]], [[0, 0], [W, 0], [W, D], [a, D], [a, D - b], [0, D - b]], [[a, 0], [W, 0], [W, D], [0, D], [0, b], [a, b]]]);
    }
    let r;
    try { r = runRecipe(EMPTY, 'measured-floor', { rooms, inner: pick([0.07, 0.1, 0.12, 0.2]), outer: pick([0.15, 0.25, 0.3, 0.45]) }); }
    catch (e) { if (e instanceof RecipeError && e.code === 'invalid_input') continue; throw new Error(`${(e as Error).message} ${JSON.stringify(rooms)}`); }
    built++;
    expect({ rooms, geometry: geometry(r, rooms), problems: r.problems.map(p => p.message) }).toEqual({ rooms, geometry: [], problems: [] });
  }
  expect(built).toBeGreaterThan(100);
}, 60000);

test('four rooms at one corner, and a door the walls leave no place for', () => {
  const rooms = [{ name: 'A', width: 3, depth: 3 }, { name: 'B', width: 4, depth: 3, east_of: 'a' }, { name: 'C', width: 3, depth: 2.5, north_of: 'a' }, { name: 'D', width: 4, depth: 2.5, north_of: 'b', east_of: 'c' }];
  const r = runRecipe(EMPTY, 'measured-floor', { rooms });
  expect([geometry(r, rooms), r.problems]).toEqual([[], []]);
  const tight = [{ name: 'A', width: 3, depth: 3 }, { name: 'B', width: 3, depth: 3, east_of: 'a', openings: [{ kind: 'door', wall: 'n', at: 0.05, width: 0.9 }] }, { name: 'C', width: 3, depth: 2.5, north_of: 'a' }, { name: 'D', width: 3, depth: 2.5, north_of: 'b', east_of: 'c' }];
  expect(err(() => runRecipe(EMPTY, 'measured-floor', { rooms: tight })).message).toMatch(/^the door of b \(n wall, 0.05 m from the corner\) cannot be put there: /);
});

test('rooms are named by key or written name in any case; two that match are refused', () => {
  const r = runRecipe(HOUSE, 'room-devices', { room: 'LIVING', devices: ['lamp'] });
  expect(r.notes.room).toBe('ground/living');
  expect(runRecipe(HOUSE, 'room-devices', { room: 'ground/Bedroom', devices: ['lamp'] }).notes.room).toBe('ground/bedroom');
  const twins = HOUSE.replace('name: Bedroom', 'name: Living');
  expect(err(() => runRecipe(twins, 'room-devices', { room: 'Living', devices: ['lamp'] })).message).toMatch(/matches 2 rooms \(ground\/living, ground\/bedroom\)/);
  expect(runRecipe(twins, 'room-devices', { room: 'ground/bedroom', devices: ['lamp'] }).notes.room).toBe('ground/bedroom');
  expect(two({ east_of: 'x' }, {}, { key: 'x2', name: 'X' }).problems).toEqual([]);
  expect(err(() => runRecipe(EMPTY, 'measured-floor', { rooms: [{ name: 'Den', key: 'a', width: 2, depth: 2 }, { name: 'a', key: 'b', width: 2, depth: 2, east_of: 'a' }, { name: 'C', width: 2, depth: 2, north_of: 'a' }] })).message).toMatch(/matches 2 rooms/);
});

test('a house that is already wrong is said to be so before anything else', () => {
  const broken = HOUSE.replace('height: 2.5', 'height: tall');
  const unreadable = HOUSE.replace('type: window, offset: 1.15', 'type: window, offset: 1.15, width: -1');
  for (const text of [broken, unreadable]) {
    expect(text).not.toBe(HOUSE);
    expect(err(() => runRecipe(text, 'room-devices', { room: 'living', devices: ['lamp'] })).message).toMatch(/^the house has 1 problem: /);
  }
});

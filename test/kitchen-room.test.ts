// A kitchen planner project as a new house (#1031): the room it was drawn in, then the kitchen (a made-up project, fixtures).
import { afterAll, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KITCHEN_ROOM_WORDS } from '../src/app/kitchen-room-open.ts';
import { words as SV } from '../src/app/lang/sv.ts';
import { HouseDocument } from '../src/core/document.ts';
import { PlannerError, readPlannerProject } from '../src/io/kitchen-planner.ts';
import { closedAreas, KITCHEN_ROOM_TEXT, kitchenHouse, roomLineText } from '../src/io/kitchen-room.ts';
import { PROJECT } from './fixtures/kitchen-planner.ts';

const tmp = mkdtempSync(join(tmpdir(), 'hs-kr-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const level = (p: typeof PROJECT) => p.core.buildingDocument.buildings[0]!.levels[0]!;

test('the room becomes a house: walls, the window and the door in their walls, the room, then the kitchen as drawn', () => {
  const k = readPlannerProject(JSON.stringify(PROJECT));
  const made = kitchenHouse(k, { name: 'Made up' }), doc = HouseDocument.parse(made.text), raw = doc.raw() as any, floor = raw.floors[0];
  expect(raw.house).toBe('Made up');
  expect(floor.height).toBe(2.5);
  // the south-west corner of the centre lines at 0, 0
  expect(floor.walls.map((w: any) => [w.from, w.to, w.thickness])).toEqual([[[0, 2.6], [3.1, 2.6], 0.1], [[3.1, 2.6], [3.1, 0], 0.1], [[0, 2.6], [0, 0], 0.1], [[0, 0], [1.55, 0], 0.1]]);
  expect(floor.walls[2].openings).toEqual([{ type: 'window', offset: 0.7, width: 1.2, sill: 0.9, head: 2.1 }]);
  expect(floor.walls[3].openings).toEqual([{ type: 'door', offset: 0.3, width: 0.9, head: 2.1 }]);
  // the room round the walls and the separator, by the planner's name
  expect(floor.rooms).toEqual([{ key: 'kitchen', name: 'Kitchen', rects: [[0, 0, 3.1, 2.6]], floor: 'wood_floor' }]);
  // the kitchen where it was drawn: the sink cabinet's middle 5 cm in from the planner's 0.4, 2.19
  const units = doc.house().floors[0]!.furniture.filter((f: any) => f.type === 'kitchen_unit');
  expect(units.length).toBe(k.units.length);
  expect((floor.furniture[0] as any).at).toEqual([0.45, 2.24]);
  expect(Object.keys(raw.materials ?? {})).toContain('kitchen_fronts');
  expect(made.report.map(roomLineText)).toEqual(['4 walls', '1 door', '1 window', '1 room', `${k.units.length} kitchen pieces`,
    'Every door is a plain door on hinges. Change sliding and double doors by hand.', '1 door, window or passage that has no place in a wall']);
  expect(made.left).toEqual(k.left);
  expect(made.text).not.toMatch(/confirmed: \[/);
});

test('without the planner\'s rooms the closed-in area is the room; walls that close nothing make no room, and say so', () => {
  const bare = structuredClone(PROJECT);
  level(bare).rooms = [];
  expect(kitchenHouse(readPlannerProject(JSON.stringify(bare)), { words: { room: 'Rum {n}' } }).text).toContain('{key: room-1, name: Rum 1, rects: [[0, 0, 3.1, 2.6]]');
  level(bare).roomSeparators = [];
  const open = kitchenHouse(readPlannerProject(JSON.stringify(bare)));
  expect(open.text).toContain('rooms: []');
  expect(open.report.filter((l) => l.part === 'out').map(roomLineText)).toContain('The walls close in no room: draw the room by hand.');
});

test('closed areas: an L of two rooms split by a wall, with a loose wall end left out', () => {
  const l = (id: string, a: [number, number], b: [number, number]) => ({ id, a, b });
  const areas = closedAreas([l('s', [0, 0], [6, 0]), l('e', [6, 0], [6, 4]), l('n', [6, 4], [0, 4]), l('w', [0, 4], [0, 0]), l('mid', [3, 0], [3, 4]), l('stub', [6, 2], [7, 2])]);
  const box = (p: [number, number][]) => [Math.min(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[0])), Math.max(...p.map((q) => q[1]))];
  expect(areas.map((a) => [a.points.length, ...box(a.points)]).sort()).toEqual([[4, 0, 0, 3, 4], [4, 3, 0, 6, 4]]);
  expect(areas.map((a) => Math.round(a.sides.reduce((s, x) => s + x.len, 0)))).toEqual([14, 14]);
  expect(new Set(areas.flatMap((a) => a.sides.map((s) => s.id)))).toEqual(new Set(['s', 'e', 'n', 'w', 'mid']));
});

test('a project without walls is no house', () => {
  const bare = structuredClone(PROJECT);
  (level(bare) as any).walls = [];
  expect(() => kitchenHouse(readPlannerProject(JSON.stringify(bare)))).toThrow(PlannerError);
});

test('every line of the report has Swedish', () => {
  expect(Object.values(KITCHEN_ROOM_TEXT).flat().filter((s) => !SV[s] || !KITCHEN_ROOM_WORDS.includes(s))).toEqual([]);
});

test('import <kitchen.bmproj> <house.yaml> writes the new house and says what came in', () => {
  const main = join(import.meta.dir, '../src/cli/main.ts'), from = join(tmp, 'Kitchen.bmproj'), to = join(tmp, 'new', 'house.yaml');
  writeFileSync(from, JSON.stringify(PROJECT));
  const run = (...a: string[]) => { const p = Bun.spawnSync([process.execPath, main, ...a], { cwd: tmp }); return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() }; };
  const dry = run('import', from, '--dry-run');
  expect(dry.code).toBe(0);
  expect(dry.out).toContain('1 window');
  expect(existsSync(to)).toBe(false);
  const r = run('import', from, to);
  expect(r.code).toBe(0);
  expect(r.out).toContain(`created ${to}`);
  const h = HouseDocument.parse(readFileSync(to, 'utf8')).house();
  expect(h.name).toBe('Kitchen');
  expect(h.floors[0]!.furniture.some((f: any) => f.type === 'kitchen_unit' && f.sink)).toBe(true);
  expect(run('import', from, to).code).toBe(2);       // it is there: --force overwrites
});

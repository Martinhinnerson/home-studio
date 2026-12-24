// #389: Apple RoomPlan import into the capture pipeline, and re-import over an earlier capture.
// The fixtures are fictional: a 5 x 4 m living room (a door, a window, a sofa) and an L-shaped bedroom above it (a window, a bed).
import { describe, expect, test } from 'bun:test';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { runCapture } from '../src/cli/capture.ts';
import { parseCapture } from '../src/io/capture-import.ts';
import { isRoomPlan, parseRoomPlan } from '../src/io/roomplan.ts';
import { suggestAll } from '../src/core/capture-suggest.ts';
import { polyArea, wallLoops } from '../src/core/capture-rooms.ts';

const FIX = join(import.meta.dir, 'fixtures/capture');
const HOUSE = `house: Scan test
floors:
  - id: ground
    z: 0
    walls: []
`;
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'roomplan-'));
  const house = join(dir, 'house.yaml'); writeFileSync(house, HOUSE);
  const scan = join(dir, 'scan.json'); copyFileSync(join(FIX, 'roomplan.json'), scan);
  return { dir, house, scan };
}
const run = async (...a: string[]) => {
  const lines: string[] = [], log = console.log, err = console.error;
  console.log = (...x) => { lines.push(x.join(' ')); }; console.error = () => {};
  try { const code = await runCapture(a); return { code, out: lines.join('\n') }; } finally { console.log = log; console.error = err; }
};
const of = (j: any, kind: string) => j.suggestions.filter((s: any) => s.kind === kind);

describe('RoomPlan import', () => {
  test('parses a CapturedStructure: squared, joined walls; openings on their walls; objects; storeys', () => {
    const text = readFileSync(join(FIX, 'roomplan.json'), 'utf8');
    expect(isRoomPlan(JSON.parse(text))).toBe(true);
    const cap = parseCapture(text, { file: 'rp.json' });
    expect(cap.format).toBe('roomplan');
    const g = cap.walls.filter((w) => w.story === 0), u = cap.walls.filter((w) => w.story === 1);
    expect([g.length, u.length]).toEqual([4, 6]);
    // the slightly turned south wall is square again and meets the east wall at one corner
    expect(g[0].from[1]).toBe(g[0].to[1]);
    expect(g[0].to).toEqual(g[1].from);
    expect(cap.openings.map((o) => [o.type, o.story])).toEqual([['door', 0], ['window', 0], ['window', 1]]);
    expect(cap.openings[1].sill).toBe(0.9);                          // above the storey's floor, not the scan origin
    expect(cap.objects.map((o) => o.category)).toEqual(['sofa', 'bed']);
    expect(cap.objects[0].size).toEqual([2.1, 0.9, 0.85]);           // [width, depth, height]
    expect(cap.sections?.[0]).toMatchObject({ label: 'livingRoom', at: [2.5, 2] });
    expect(() => parseRoomPlan('{"walls":[{"dimensions":[1,2,0],"transform":[1,2]}]}')).toThrow(/16 numbers/);
  });

  test('rooms come from closed wall loops, a T splits a wall', () => {
    const loops = wallLoops([{ from: [0, 0], to: [6, 0] }, { from: [6, 0], to: [6, 4] }, { from: [6, 4], to: [0, 4] }, { from: [0, 4], to: [0, 0] }, { from: [3, 0], to: [3, 4] }, { from: [6, 4], to: [7, 5] }]);
    expect(loops.length).toBe(2);
    expect(loops.map((p) => p.length)).toEqual([4, 4]);
  });

  test('import onto a house: walls, openings, items, rooms with names, ceiling heights, a new floor for the upper storey', async () => {
    const { house, scan } = setup();
    const r = await run(house, 'import', scan, '--json');
    expect(r.code).toBe(0);
    const j = JSON.parse(r.out);
    expect(j.pending).toEqual([]);
    const walls = of(j, 'wall');
    expect(walls.filter((s: any) => s.data.floor === 'ground').length).toBe(4);
    expect(walls.filter((s: any) => s.data.floor === 'scan-f1').length).toBe(6);
    expect(new Set(walls.map((s: any) => s.data.id)).size).toBe(10);        // ids unique across floors
    expect(of(j, 'opening').map((s: any) => s.data.kind)).toEqual(['door', 'window', 'window']);
    expect(of(j, 'object').map((s: any) => s.data.type)).toEqual(['sofa', 'bed']);
    expect(of(j, 'room').map((s: any) => [s.data.floor, s.data.name, s.data.points.length])).toEqual([['ground', 'Living room', 4], ['scan-f1', 'Bedroom', 6]]);
    const floors = of(j, 'floor');
    expect(floors.map((s: any) => [s.action, s.data.floor, s.dims[0].value])).toEqual([['match', 'ground', 2.5], ['new', 'scan-f1', 2.4]]);
    expect(floors[1].data.z).toBe(2.8);

    expect((await run(house, 'adopt')).code).toBe(0);
    const h = parse(readFileSync(house, 'utf8'));
    expect(h.floors.map((f: any) => f.id)).toEqual(['ground', 'scan-f1']);
    expect(h.floors[1].height).toBe(2.4);
    // the upper storey sits where the scan has it (2.8 m up: 2.5 m walls plus the slab), not flush on the walls below,
    // whose tops would otherwise show through its floor
    expect(h.floors[1].z).toBe(2.8);
    // the L room is one outline with its true area, not overlapping rects
    const L = h.floors[1].rooms;
    expect(L.length).toBe(1); expect(L[0].rects).toBeUndefined();
    expect(Math.abs(polyArea(L[0].points))).toBeCloseTo(24, 6);
    expect(h.floors[0].walls.length).toBe(4); expect(h.floors[1].walls.length).toBe(6);
    expect(h.floors[0].walls.flatMap((w: any) => (w.openings ?? []).map((o: any) => o.type)).sort()).toEqual(['door', 'window']);
    expect(h.floors[0].rooms[0].name).toBe('Living room'); expect(h.floors[1].rooms[0].name).toBe('Bedroom');
    expect(h.floors[1].furniture[0].type).toBe('bed');
  });

  test('re-import: dry run by default; a moved wall is updated, a renamed room keeps its name; --write then adopt', async () => {
    const { house, scan } = setup();
    await run(house, 'import', scan);
    expect((await run(house, 'adopt')).code).toBe(0);
    writeFileSync(house, readFileSync(house, 'utf8').replace('name: Living room', 'name: Lounge'));   // the owner renames it
    copyFileSync(join(FIX, 'roomplan-moved.json'), scan);            // a new scan, the east wall 25 cm further out
    const before = readFileSync(house, 'utf8');
    const dry = await run(house, 'import', scan, '--json');
    expect(dry.code).toBe(0);
    const d = JSON.parse(dry.out);
    expect(d.dryRun).toBe(true);
    expect(d.changes.some((c: any) => c.kind === 'wall' && c.change === 'changed' && /moved 0\.25 m/.test(c.detail))).toBe(true);
    expect(d.kept.some((k: string) => k.includes("keeps its name 'Lounge'"))).toBe(true);
    expect(readFileSync(house, 'utf8')).toBe(before);
    const east = d.suggestions.find((s: any) => s.kind === 'wall' && s.data.ref && s.data.from[0] === 5.25 && s.data.to[0] === 5.25);
    expect(east.action).toBe('update');

    const w = await run(house, 'import', scan, '--write', '--json');
    expect(w.code).toBe(0);
    const wj = JSON.parse(w.out);
    expect(wj.over).toMatch(/^capture-/);
    // a 25 cm change is more than the tolerance: it needs a person's confirmation before adoption
    expect(wj.pending.length).toBeGreaterThan(0);
    expect((await run(house, 'adopt')).code).toBe(3);
    for (const id of wj.pending) expect((await run(house, 'confirm', id)).code).toBe(0);
    expect((await run(house, 'adopt')).code).toBe(0);
    const h = parse(readFileSync(house, 'utf8'));
    expect(h.floors[0].walls.length).toBe(4);
    expect(h.floors[0].walls.some((x: any) => x.from[0] === 5.25 && x.to[0] === 5.25)).toBe(true);
    expect(h.floors[0].rooms.length).toBe(1);
    expect(h.floors[0].rooms[0].name).toBe('Lounge');
    expect(h.floors[0].rooms[0].points.some((p: number[]) => p[0] === 5.25)).toBe(true);
    expect(h.floors.length).toBe(2);
  });

  test('a confirmed wall length in the house is kept over the scan', () => {
    const raw = { floors: [{ id: 'g', z: 0, walls: [{ id: 'e', from: [5, 0], to: [5, 4], confirmed: ['length', 'position'] }] }] };
    const cap = parseCapture(JSON.stringify({ walls: [{ dimensions: [4, 2.5, 0], transform: [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 5.2, 1.25, -2, 1], confidence: { high: {} } }] }), { file: 's.json' });
    const set = suggestAll(raw, cap, {});
    const wall = set.suggestions.find((s) => s.kind === 'wall')!;
    expect(wall.action).toBe('match');
    expect(set.kept?.[0]).toMatch(/wall e: .*confirmed in the house/);
  });
});

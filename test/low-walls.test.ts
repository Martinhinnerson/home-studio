// An inner wall with a height of its own (#888): what is built, drawn and counted, and the commands. The house is made up.
import { describe, expect, test } from 'bun:test';
import { build } from '../src/build.ts';
import { stageCommands } from '../src/app/commands.ts';
import { wallSvg } from '../src/app/plan-walls.ts';
import { floorAudio } from '../src/core/audio.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { quantities } from '../src/core/quantities.ts';
import { validate } from '../src/core/validate.ts';
import { drawingDxf } from '../src/export/dxf.ts';
import { writeIfc } from '../src/export/ifc.ts';
import { elevationSvg } from '../src/export/elevation.ts';
import { sectionSvg } from '../src/export/section.ts';
import { floorScene, piecesAt, wallIntrusions } from '../src/geom/clearance.ts';
import { floorBlockers, rayBlocked } from '../src/geom/light-blocking.ts';
import { insideOrNull } from '../src/geom/room-inside.ts';

// 6 x 4 m; walls[4] stands from the south wall 2.5 m into the room, walls[5] runs east from its end (an L)
const text = (h = ', height: 1.1', extra = '', floor = '') => `house: Low walls
site: {ground: false}
floors:
  - id: main
    z: 0
    height: 2.5
${floor}    walls:
      - {from: [0, 0], to: [6, 0], outer: true}
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
      - {id: low, from: [3, 0], to: [3, 2.5]${h}${extra}}
      - {from: [3, 2.5], to: [4.5, 2.5]${h}}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 6, 4]]}
`;
const raw = (t: string) => HouseDocument.parse(t).raw();
const house = (t: string) => normalize(raw(t));
const built = (t: string) => build(house(t), { readFile: async () => { throw new Error('no files'); }, now: new Date(0), lenient: true });
const low = (t: string) => house(t).floors[0]!.walls.find((w) => w.src.endsWith('walls[4]'))!;
const run = (t: string, ...cmds: Record<string, unknown>[]) => stageCommands(t, cmds as never).document.toString();

describe('what is built', () => {
  /** The highest point of what is built near a spot in the plan, metres. */
  const topAt = async (t: string, x: number, y: number) => {
    let z = 0;
    const walk = (n: any) => {
      const [dx, dy, dz] = n.loc ?? [0, 0, 0];
      for (const g of n.mesh?.groups.values() ?? []) for (let i = 0; i < g.pos.length; i += 3) { const [px, py, pz] = [g.pos[i], g.pos[i + 1], g.pos[i + 2]]; if (Math.abs(px + dx - x) < 0.08 && Math.abs(py + dy - y) < 0.08) z = Math.max(z, pz + dz); }
      for (const c of n.children ?? []) walk(c);
    };
    (await built(t)).nodes.forEach(walk);
    return z;
  };
  test('the wall stops at its height, the others do not', async () => {
    expect(await topAt(text(), 3, 2.5)).toBeCloseTo(1.1, 3);           // the corner of the two low ones
    expect(await topAt(text(''), 3, 2.5)).toBeGreaterThan(2.4);
    const r = await built(text());
    const walls = (r.twin as any).walls.main as any[];
    expect(walls.filter((w) => w.h === 1.1).map((w) => w.src).sort()).toEqual(['main.walls[4]', 'main.walls[5]']);
    expect(walls.filter((w) => w.src === 'main.walls[0]').every((w) => w.h === 2.5)).toBe(true);
  });
  test('a height at the ceiling or above is a full wall, and a lower ceiling makes it one', () => {
    expect(low(text(', height: 2.5')).height).toBeUndefined();
    expect(low(text(', height: 1.1')).height).toBe(1.1);
    expect(low(text(', height: 2.2').replace('height: 2.5', 'height: 2.1')).height).toBeUndefined();
  });
  test('IFC writes the wall as high as it is', async () => {
    const h = house(text()), ifc = writeIfc(h, await built(text()), { name: 't', now: new Date(0) });
    const full = writeIfc(house(text('')), await built(text('')), { name: 't', now: new Date(0) });
    expect(ifc).not.toBe(full);
    expect(ifc).toMatch(/,1\.1\)/);
    expect(full).not.toMatch(/,1\.1\)/);
  });
});

describe('openings', () => {
  const door = ', openings: [{type: door, offset: 0.5, width: 0.9}]', gap = ', openings: [{type: open, offset: 0.5, width: 0.9}]';
  test('a door that does not fit under the top is refused with the reason, a passage is fine', () => {
    expect(() => house(text(', height: 1.1', door))).toThrow(/door reaches 2\.1.* does not fit under the wall's top at 1\.1/);
    expect(house(text(', height: 1.1', gap)).floors[0]!.walls[4]!.ops).toHaveLength(1);
    expect(() => run(text('', door), { op: 'wall.set', wall: 'main.walls[4]', height: 1.1 })).toThrow(/up past the wall's top/);
    expect(() => run(text(), { op: 'opening.add', wall: 'main.walls[4]', kind: 'window', from_start: 0.5, width: 0.9 })).toThrow(/wall's top/);
  });
  test('a window low enough is fine', () => {
    expect(house(text(', height: 1.6', ', openings: [{type: window, offset: 0.5, width: 0.9, sill: 0.5, head: 1.4}]')).floors[0]!.walls[4]!.height).toBe(1.6);
  });
});

describe('drawings', () => {
  test('the plan draws a wall below its cut light with a thin outline, under the walls that are cut', () => {
    const svg = wallSvg(house(text()).floors[0]!), a = svg.indexOf('plan-low-walls'), b = svg.indexOf('data-src="main.walls[0]"');
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(svg.match(/data-src="main\.walls\[4\]"/g)).toHaveLength(1);
    expect(wallSvg(house(text(', height: 1.8')).floors[0]!)).not.toContain('plan-low-walls');      // cut through
    expect(wallSvg(house(text(', height: 1.8', '', '    cut: 2\n')).floors[0]!)).toContain('plan-low-walls');
    expect(wallSvg(house(text('')).floors[0]!)).not.toContain('plan-low-walls');
  });
  test('DXF has a layer of its own for them, only when there are any', () => {
    expect(drawingDxf(house(text())).layers['WALLS-LOW']).toBeGreaterThan(0);
    expect(drawingDxf(house(text(''))).dxf).not.toContain('WALLS-LOW');
  });
  test('a section and an elevation show the wall lower', () => {
    const cut = { id: 'a', name: 'A', from: [-1, 1] as [number, number], to: [7, 1] as [number, number], look: 'left' as const, depth: 4, src: 'sections[0]' };
    expect(sectionSvg(house(text()), cut, { date: '2026-01-01' }).svg).not.toBe(sectionSvg(house(text('')), cut, { date: '2026-01-01' }).svg);
    const e = (t: string) => elevationSvg(house(t), raw(t), 'main.walls[4]', { date: '2026-01-01' }).svg;
    expect(e(text())).toContain('1100');
    expect(e(text(''))).not.toContain('1100');
  });
});

describe('what is counted', () => {
  test('both sides and the top are painted; the room keeps its area', () => {
    const q = (t: string) => quantities(raw(t), house(t)).totals;
    const full = q(text('')), lowq = q(text());
    expect(lowq.floorArea).toBe(full.floorArea);
    expect(full.wallArea - lowq.wallArea).toBeGreaterThan(2 * 3.5 * 1.4 * 0.9);      // two sides, 1.4 m less of each
    expect(full.wallArea - lowq.wallArea).toBeLessThan(2 * 4 * 1.4);
    const r = (t: string) => insideOrNull(house(t).floors[0]!, house(t).floors[0]!.rooms[0]! as never);
    expect(r(text())?.area).toBe(r(text(''))?.area as number);
  });
  test('light goes over it, not through it', () => {
    const b = floorBlockers(house(text()).floors[0]!);
    expect(rayBlocked([1.5, 1, 0.8], [4.5, 1, 0.8], b)).toBe(true);
    expect(rayBlocked([1.5, 1, 1.8], [4.5, 1, 1.8], b)).toBe(false);
    expect(rayBlocked([1.5, 1, 1.8], [4.5, 1, 1.8], floorBlockers(house(text('')).floors[0]!))).toBe(true);
  });
  test('sound passes over it to a listener above its top', () => {
    const at = (h: string, z: number) => floorAudio(house(text(h) + `    devices:
      - {id: l, kind: speaker, type: speaker, name: L, at: [1.5, 1], height: ${z}, facing: 90, pair: p, role: left, entity: media_player.l}
      - {id: r, kind: speaker, type: speaker, name: R, at: [1.5, 2], height: ${z}, facing: 90, pair: p, role: right, entity: media_player.r}
      - {id: spot, kind: listening, at: [4.5, 1.5], height: ${z}, facing: 270}
`).floors[0]!).listening[0]!;
    const blocked = (h: string, z: number) => JSON.stringify(at(h, z)).includes('"kind":"wall"');
    expect(blocked('', 1.6)).toBe(true);
    expect(blocked(', height: 1.1', 0.8)).toBe(true);
    expect(blocked(', height: 1.1', 1.6)).toBe(false);
  });
  test('a thing over its top is not in the wall', () => {
    const p = floorScene(house(text()).floors[0]!).pieces, box: [number, number][] = [[2.8, 1], [3.2, 1], [3.2, 1.4], [2.8, 1.4]];
    expect(wallIntrusions(box, piecesAt(p, 0))).toHaveLength(1);
    expect(wallIntrusions(box, piecesAt(p, 1.1))).toHaveLength(0);
    expect(wallIntrusions(box, piecesAt(p, 1))).toHaveLength(1);
  });
});

describe('commands', () => {
  const set = (height: unknown, wall = 'main.walls[4]') => ({ op: 'wall.set', wall, height });
  test('set, take away, and as high as the ceiling', () => {
    const one = run(text(''), set('110 cm'));
    expect(low(one).height).toBe(1.1);
    expect(validate(raw(one))).toEqual([]);
    expect(run(one, set(null))).not.toContain('height: 1.1');
    expect(run(one, set(2.5))).not.toContain('height: 1.1');
  });
  test('refused: an outer wall, and less than 10 cm', () => {
    expect(() => run(text(), set(1.1, 'main.walls[0]'))).toThrow(/outer wall goes up to the ceiling/);
    expect(() => run(text(), { op: 'wall.set', wall: 'main.walls[4]', outer: true })).toThrow(/Take the wall's height away first/);
    expect(() => run(text(), set(0.05))).toThrow(/at least 0\.1/);
  });
  test('drawn with a height, split, copied beside itself, mirrored, trimmed and with a new ceiling height it keeps it', () => {
    const drawn = run(text(''), { op: 'wall.add', floor: 'main', from: [1, 1], to: [2, 1], height: 0.9 });
    expect(house(drawn).floors[0]!.walls.at(-1)!.height).toBe(0.9);
    const split = house(run(text(), { op: 'wall.split', wall: 'main.walls[4]', at: 1 }));
    expect(split.floors[0]!.walls.filter((w) => w.height === 1.1)).toHaveLength(3);
    const copy = house(run(text(), { op: 'wall.offset', wall: 'main.walls[5]', distance: 0.8 }));
    expect(copy.floors[0]!.walls.filter((w) => w.height === 1.1)).toHaveLength(3);
    const mirrored = house(run(text(), { op: 'select.mirror', ids: ['main.rooms[0]'], axis: 'x' }));
    expect(mirrored.floors[0]!.walls.filter((w) => w.height === 1.1)).toHaveLength(2);
    const crossed = run(text(), { op: 'wall.add', floor: 'main', from: [2, 1.5], to: [4, 1.5] }, { op: 'wall.trim', wall: 'main.walls[4]', at: 'main.walls[6]', keep: 'from' });
    expect(low(crossed).height).toBe(1.1);
    expect(low(run(text(), { op: 'floor.set', floor: 'main', height: 2.8 })).height).toBe(1.1);
  });
  test('a file with a height on an outer wall still loads, with a warning', () => {
    const warnings: string[] = [];
    const h = normalize(raw(text('').replace('to: [6, 0], outer: true', 'to: [6, 0], outer: true, height: 1')), { warnings });
    expect(h.floors[0]!.walls[0]!.height).toBeUndefined();
    expect(warnings.join()).toContain('height is for inner walls');
  });
});

// Solid blocks (#87): geometry with a cap at the cut, the plan fill, rooms next to a block, commands,
// and a house without blocks building as before.
import { expect, test, describe } from 'bun:test';
import { createHash } from 'node:crypto';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { build, writeHouseGlb } from '../src/build.ts';
import { wallSvg } from '../src/app/plan-walls.ts';
import { findEnclosure } from '../src/geom/enclosure.ts';
import { blockWalls } from '../src/geom/block.ts';

const base = `house: Block
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0]}
      - {from: [8, 0], to: [8, 5]}
      - {from: [8, 5], to: [0, 5]}
      - {from: [0, 5], to: [0, 0]}
    rooms: []
`;
const stage = (cmds: unknown[], text = base) => stageCommands(text, cmds as any);
const house = (text: string) => normalize(HouseDocument.parse(text).raw());
const withBlock = (extra: string) => base.replace('    rooms: []\n', `    rooms: []\n    blocks:\n      - ${extra}\n`);
const nodesOf = async (text: string, src: string) => {
  const r = await build(house(text), { readFile: async () => { throw new Error('no files'); }, now: new Date(0), lenient: true });
  const all: any[] = [];
  const walk = (n: any) => { all.push(n); for (const c of n.children ?? []) walk(c); };
  r.nodes.forEach(walk);
  return all.filter((o) => o.extras?.src === src);
};
const glb = async (text: string) => {
  const r = await build(house(text), { readFile: async () => { throw new Error('no files'); }, now: new Date(0), lenient: true });
  return createHash('sha1').update(writeHouseGlb(r)).update(JSON.stringify(r.twin)).digest('hex');
};

describe('block geometry', () => {
  test('a tall block is a solid below the cut with a filled top, and an upper part above', async () => {
    const nodes = await nodesOf(withBlock('{rect: [3, 1, 4.8, 4.4], height: 2.5, name: Core}'), 'main.blocks[0]');
    const low = nodes.find((o: any) => o.name === 'Core')!, up = nodes.find((o: any) => o.name === 'Core upper')!;
    expect(low.extras.role).toBe('walls');
    expect(up.extras.role).toBe('wall_upper');
    expect(up.extras.upper).toBe(1);
    const b = low.mesh!.bounds()!;
    expect(b.min).toEqual([3, 1, 0]);
    expect(b.max[2]).toBeCloseTo(1.25, 6);                        // the cut
    expect(up.mesh!.bounds()!.max[2]).toBeCloseTo(2.5, 6);
    // the top at the cut has the wall-cut material; a closed solid (top and bottom both there)
    const mats = [...low.mesh!.groups.values()].map((g: any) => g.material.name);
    expect(mats).toContain('Wall cut');
    const tris = [...low.mesh!.groups.values()].reduce((n: number, g: any) => n + g.pos.length / 9, 0);
    expect(tris).toBe(12);                                         // 6 faces, no hollow
    expect(up.mesh!.bounds()!.min[2]).toBeLessThan(1.25);          // reaches into the part below: no seam
  });

  test('a low block (under the cut) is one solid object with its own top', async () => {
    const nodes = await nodesOf(withBlock('{points: [[1, 1], [2, 1], [2, 2], [1.5, 2.5], [1, 2]], height: 0.9}'), 'main.blocks[0]');
    expect(nodes.map((o: any) => o.name)).toEqual(['Block 1']);
    expect(nodes[0].mesh!.bounds()!.max[2]).toBeCloseTo(0.9, 6);
  });

  test('without blocks the build is the same (also with an empty list)', async () => {
    expect(await glb(base.replace('    rooms: []\n', '    rooms: []\n    blocks: []\n'))).toBe(await glb(base));
  });
});

describe('block plan', () => {
  test('the plan draws a block filled like a wall', () => {
    const svg = wallSvg(house(withBlock('{rect: [3, 1, 4.8, 4.4]}')).floors[0]);
    expect(svg).toMatch(/<g class="plan-walls" fill="[^"]+" stroke="none">.*<path data-src="main\.blocks\[0\]" d="M3 1L4.8 1L4.8 4.4L3 4.4Z"\/><\/g>/s);
    expect(wallSvg(house(base).floors[0])).not.toContain('blocks');
  });
});

describe('rooms next to a block', () => {
  const area = (txt: string, click: [number, number]) => {
    const f = house(txt).floors[0];
    return findEnclosure([...f.walls, ...blockWalls(f.blocks, f.walls)], click, { ignoreIslands: true });
  };
  test('a block against a wall is cut out of the room: a notch, not a hole', () => {
    const open = area(base, [1, 1]);
    const fl = house(base).floors[0];
    expect(open.status).toBe('enclosed');
    const [x0, y0, x1, y1] = [Math.min(...open.polygon!.map((p) => p[0])), Math.min(...open.polygon!.map((p) => p[1])), Math.max(...open.polygon!.map((p) => p[0])), Math.max(...open.polygon!.map((p) => p[1]))];
    expect(fl.walls.length).toBe(4);
    // flush with the north wall's inner face, 1.8 m wide
    const e = area(withBlock(`{rect: [3, 2.5, 4.8, ${y1}]}`), [1, 1]);
    expect(e.status).toBe('enclosed');
    expect(e.issues).toEqual([]);
    expect(open.area! - e.area!).toBeCloseTo(1.8 * (y1 - 2.5), 1);
    expect(e.polygon!.length).toBe(open.polygon!.length + 4);       // the notch's four extra corners
    void x0; void x1;
    // a click inside the block makes no room
    expect(() => stage([{ op: 'block.add', floor: 'main', rect: [3, 2.5, 4.8, y1] }, { op: 'room.add', floor: 'main', from_click: [4, 3.5] }])).toThrow(/inside a solid block/);
  });

  test('a free-standing block does not break the room round it', () => {
    const e = area(withBlock('{rect: [3, 1, 4.8, 4.4]}'), [1, 1]);
    expect(e.status).toBe('enclosed');
    expect(e.area).toBeCloseTo(area(base, [1, 1]).area!, 3);
  });

  test('room.add from_click leaves the block out of the outline', () => {
    const open = stage([{ op: 'room.add', floor: 'main', key: 'a', from_click: [1, 1] }]).document.raw().floors[0].rooms[0];
    const r = stage([{ op: 'block.add', floor: 'main', rect: [3, 2.5, 4.8, 4.94] }, { op: 'room.add', floor: 'main', key: 'a', from_click: [1, 1] }]);
    const room = r.document.raw().floors[0].rooms[0];
    expect(open.points).toBeUndefined();                               // without the block: a plain rectangle
    expect(room.points).toHaveLength(8);                              // with it: the notch
    expect(room.points.some((p: number[]) => p[0] > 3.1 && p[0] < 4.7 && p[1] > 2.6)).toBe(false);
  });
});

describe('block commands', () => {
  test('block.add, block.set and block.delete', () => {
    const a = stage([{ op: 'block.add', floor: 'main', rect: [4.8, 1, 3, 4.4], height: 2.5, material: 'brick', name: 'Core', as: 'core' }]);
    const raw = a.document.raw();
    expect(raw.floors[0].blocks).toEqual([{ name: 'Core', rect: [3, 1, 4.8, 4.4], height: 2.5, material: 'brick' }]);
    expect(a.changes[0].id).toBe('main.blocks[0]');
    const b = stage([{ op: 'block.set', block: 'main.blocks[0]', height: null, points: [[3, 1], [5, 1], [5, 3]] }], a.document.toString());
    expect(b.document.raw().floors[0].blocks[0]).toEqual({ name: 'Core', points: [[3, 1], [5, 1], [5, 3]], material: 'brick' });
    const c = stage([{ op: 'block.delete', block: 'main.blocks[0]' }], b.document.toString());
    expect(c.document.raw().floors[0].blocks).toBeUndefined();
  });

  test('bad blocks are refused with a field', () => {
    for (const cmd of [{ op: 'block.add', floor: 'main' }, { op: 'block.add', floor: 'main', rect: [1, 1, 2, 2], points: [[0, 0], [1, 0], [1, 1]] },
      { op: 'block.add', floor: 'main', rect: [1, 1, 1, 2] }, { op: 'block.add', floor: 'main', rect: [1, 1, 2, 2], height: -1 },
      { op: 'block.set', block: 'main.blocks[0]', height: 1 }]) {
      expect(() => stage([cmd])).toThrow();
    }
  });
});

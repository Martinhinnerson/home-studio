// #921: an eave that lies over a lower roof of the house (an extension built against its wall) has no gutter or fascia there.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { buildRoofs } from '../src/geom/roof.ts';
import { Materials } from '../src/geom/materials.ts';

const house = (eave: number | null) => `house: Eave
site: {grade: 0}
floors:
  - id: g
    z: 0
    height: 2.6
    walls:
      - {id: s, from: [0, 0], to: [8, 0], outer: true}
      - {id: e, from: [8, 0], to: [8, 6], outer: true}
      - {id: n, from: [8, 6], to: [0, 6], outer: true}
      - {id: w, from: [0, 6], to: [0, 0], outer: true}
  - id: u
    z: 2.6
    height: 2.6
    walls:
      - {id: s, from: [0, 0], to: [8, 0], outer: true}
      - {id: e, from: [8, 0], to: [8, 6], outer: true}
      - {id: n, from: [8, 6], to: [0, 6], outer: true}
      - {id: w, from: [0, 6], to: [0, 0], outer: true}
  - id: roof
    kind: roof
    roofs:
      - {name: Main, floor: u, type: gable, ridge: x, rect: [0, 0, 8, 6], pitch: 30, overhang: 0.4, gutters: roof_metal, fascia: white}
${eave !== null ? `      - {name: Ext, floor: g, type: shed, rect: [1, -3, 7, 0], low: s, against: n, eave: ${eave}, pitch: 10, overhang: 0.2}\n` : ''}`;

/** The triangles of the main roof's edge boards (high up) within the extension's footprint. */
function boardsOver(text: string): number {
  const h = loadHouse(text, {}).house;
  let n = 0;
  for (const node of buildRoofs(h, [], new Materials(h.materials)).nodes) {
    for (const g of node.mesh!.groups.values()) {
      if (!['roof_metal', 'white'].includes(g.material.key) || node.name.includes('Ext') || node.name.includes('gable')) continue;   // the main roof's boards only
      for (let i = 0; i < g.pos.length; i += 9) {
        const [x, y] = [0, 1].map((d) => (g.pos[i + d] + g.pos[i + 3 + d] + g.pos[i + 6 + d]) / 3);
        if (x > 1.05 && x < 6.95 && y > -3 && y < 0.2) n++;
      }
    }
  }
  return n;
}

describe('an eave over a lower extension roof', () => {
  test('without the extension the south eave has its gutter and fascia', () => {
    expect(boardsOver(house(null))).toBeGreaterThan(0);
  });
  test('with the extension no gutter or fascia hangs within its footprint', () => {
    expect(boardsOver(house(4.6))).toBe(0);
  });
  test('a low lean-to far below leaves the eave above it as it was', () => {
    expect(boardsOver(house(2.4))).toBe(boardsOver(house(null)));
  });
});

// a gambrel on an attic, a low shed extension below whose high edge meets the eave wall about at the eave's height,
// covering only part of the eave's length
const gambrel = (extension: boolean) => `house: Eave
site: {grade: 0}
floors:
  - id: g
    z: 0
    height: 2.2
    walls:
      - {id: s, from: [4.5, 3.5], to: [10, 3.5], outer: true}
      - {id: e, from: [10, 3.5], to: [10, 9], outer: true}
      - {id: n, from: [10, 9], to: [4.5, 9], outer: true}
      - {id: w, from: [4.5, 9], to: [4.5, 3.5], outer: true}
  - id: a
    z: 2.2
    height: 2.4
    ceiling: {knee: 0.6}
    walls:
      - {from: [4.5, 3.5], to: [10, 3.5], outer: true}
      - {from: [10, 3.5], to: [10, 9], outer: true}
      - {from: [10, 9], to: [4.5, 9], outer: true}
      - {from: [4.5, 9], to: [4.5, 3.5], outer: true}
  - id: roof
    kind: roof
    roofs:
      - {name: Main, floor: a, eave: 0.6, type: gambrel, ridge: x, rect: [4.5, 3.5, 10, 9], pitch: 28, lower_pitch: 62, break: 0.7, overhang: {eaves: 0.3, gables: 0.3}, gutters: roof_metal, fascia: white}
${extension ? '      - {name: Ext, floor: g, type: shed, low: s, against: [n], rect: [2.5, 0, 6.5, 3.5], pitch: 4, overhang: 0.3}\n' : ''}`;

/** The main roof's triangles (slab, boards) outside its wall line over the extension. */
function overhangOver(text: string): number {
  const h = loadHouse(text, {}).house;
  let n = 0;
  for (const node of buildRoofs(h, [], new Materials(h.materials)).nodes) {
    if (node.name.includes('Ext') || node.name.includes('gable')) continue;
    for (const g of node.mesh!.groups.values()) {
      for (let i = 0; i < g.pos.length; i += 9) {
        const [x, y] = [0, 1].map((d) => (g.pos[i + d] + g.pos[i + 3 + d] + g.pos[i + 6 + d]) / 3);
        if (x > 4.6 && x < 6.4 && y < 3.49) n++;
      }
    }
  }
  return n;
}

describe('an eave over a low extension against its wall', () => {
  test('the overhang, gutter and fascia stay where nothing is built under them', () => {
    expect(overhangOver(gambrel(false))).toBeGreaterThan(0);
  });
  test('along the extension the overhang stops at the wall line', () => {
    expect(overhangOver(gambrel(true))).toBe(0);
  });
  test('past the extension the eave keeps its overhang and gutter', () => {
    const h = loadHouse(gambrel(true), {}).house;
    const main = buildRoofs(h, [], new Materials(h.materials)).nodes.find((n) => n.name === 'Main')!;
    let past = 0;
    for (const g of main.mesh!.groups.values()) for (let i = 0; i < g.pos.length; i += 9) if (g.pos[i] > 7 && g.pos[i + 1] < 3.4) past++;
    expect(past).toBeGreaterThan(0);
  });
});

// the same house in full: a gable on the extension's own floor next to it, and an upper floor whose outer wall stands above
// what was the outer wall
const full = (roofs: boolean) => `format: 1
house: Generic
site:
  grade: 0
  roofs:
    - {name: Main, floor: attic, type: gambrel, ridge: x, rect: [4.5, 3.5, 10, 9], pitch: 28, lower_pitch: 62, break: 0.7, overhang: {eaves: 0.3, gables: 0.3}, gutters: roof_metal, fascia: white}
    - {name: Side, floor: ground, type: gable, ridge: x, rect: [2.5, 3.5, 4.5, 8.7], eave: 2.4, pitch: 26, overhang: {eaves: 0.3, gables: 0.4}, gutters: roof_metal}
${roofs ? '    - {name: Ext, floor: ground, type: shed, low: s, against: [n], rect: [2.5, 0, 6.5, 3.5], pitch: 4, overhang: 0.3}\n' : ''}floors:
  - id: ground
    z: 0
    height: 2.2
    facade: render
    walls:
      - {from: [2.5, 0], to: [6.5, 0], outer: true}
      - {from: [6.5, 0], to: [6.5, 3.5], outer: true}
      - {from: [6.5, 3.5], to: [10, 3.5], outer: true}
      - {from: [10, 3.5], to: [10, 9], outer: true}
      - {from: [10, 9], to: [2.5, 9], outer: true}
      - {from: [2.5, 9], to: [2.5, 0], outer: true}
      - {from: [2.5, 3.5], to: [6.5, 3.5]}
    rooms:
      - {key: ext, rects: [[2.5, 0, 6.5, 3.5]]}
      - {key: main, rects: [[2.5, 3.5, 10, 9]]}
  - id: attic
    z: 2.2
    height: 2.4
    ceiling: {knee: 0.6}
    facade: boards
    walls:
      - {from: [4.7, 3.7], to: [9.8, 3.7], outer: true, out: s}
      - {from: [9.8, 3.7], to: [9.8, 8.8], outer: true}
      - {from: [9.8, 8.8], to: [4.7, 8.8], outer: true}
      - {from: [4.7, 8.8], to: [4.7, 3.7], outer: true}
    rooms:
      - {key: loft, rects: [[4.7, 3.7, 9.8, 8.8]]}
`;

/** Triangles of the scene's nodes (by name prefix) with their centre inside the extension room's strip under the eave wall. */
async function inRoom(text: string, prefix: string, only?: string): Promise<number> {
  const { build } = await import('../src/build.ts');
  const h = loadHouse(text, {}).house;
  const r = await build(h, { readFile: async () => { throw new Error('none'); }, now: new Date(0) });
  let n = 0;
  const walk = (node: any) => {
    if (node.name.startsWith(prefix) && node.mesh) {
      const dz = node.loc?.[2] ?? 0;
      for (const g of node.mesh.groups.values()) {
        if (only && g.material.key !== only) continue;
        for (let i = 0; i < g.pos.length; i += 9) {
          const [x, y, z] = [0, 1, 2].map((d) => (g.pos[i + d] + g.pos[i + 3 + d] + g.pos[i + 6 + d]) / 3);
          if (x > 3.6 && x < 5.2 && y > 3.0 && y < 3.49 && z + dz > 1.8 && z + dz < 2.5) n++;
        }
      }
    }
    for (const c of node.children ?? []) walk(c);
  };
  r.nodes.forEach(walk);
  return n;
}

describe('roofs and walls over the extension room', () => {
  test('a gable on the same floor next to it and the gambrel above leave nothing of their eaves in the room', async () => {
    expect(await inRoom(full(false), 'Main')).toBeGreaterThan(0);
    expect(await inRoom(full(false), 'Side', 'roof_metal')).toBeGreaterThan(0);              // without the extension's roof they hang there
    expect(await inRoom(full(true), 'Side', 'roof_metal')).toBe(0);
    expect(await inRoom(full(true), 'Main')).toBe(0);
  });
});

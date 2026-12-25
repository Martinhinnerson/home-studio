// Push, pull and cut blocks (#223): the commands on rect, turned and L-shaped outlines, what is refused,
// closed meshes of the right volume, the plan section, comments, and a house without cuts built as before.
import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { stageCommands } from '../src/app/commands.ts';
import { wallSvg } from '../src/app/plan-walls.ts';
import { build, writeHouseGlb } from '../src/build.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { cutMesh, sectionLoops, sideFace, type CutSpec } from '../src/geom/block-solid.ts';
import { Mesh, signedArea, type V3 } from '../src/geom/mesh.ts';
import type { P2 } from '../src/core/spec.ts';

const base = `house: Block # kept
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
const withBlock = (yaml: string) => base + `    blocks:\n${yaml.split('\n').map((l) => `      ${l}`).join('\n')}\n`;
const RECT = withBlock('- {rect: [3, 1, 5, 2], height: 2} # core');
/** 2 x 1 m turned 30 degrees about its corner (3, 1). */
const turned: P2[] = [[3, 1], [4.732, 2], [4.232, 2.866], [2.5, 1.866]];
const TURNED = withBlock(`- {points: ${JSON.stringify(turned)}, height: 2}`);
const ELL: P2[] = [[1, 1], [4, 1], [4, 2], [2, 2], [2, 4], [1, 4]];
const L = withBlock(`- {points: ${JSON.stringify(ELL)}, height: 2}`);

const run = (text: string, ...cmds: object[]) => stageCommands(text, cmds as any).document.toString();
const raw = (text: string) => HouseDocument.parse(text).raw().floors[0].blocks[0];
const house = (text: string) => normalize(HouseDocument.parse(text).raw());
const push = (text: string, side: unknown, by: number) => run(text, { op: 'block.push', block: 'main.blocks[0]', side, by });
const add = (text: string, cut: object) => run(text, { op: 'block.cut.add', block: 'main.blocks[0]', ...cut });

/** The block of the built model, both parts, as triangles. */
async function parts(text: string) {
  const r = await build(house(text), { readFile: async () => { throw new Error('no files'); }, now: new Date(0), lenient: true });
  const all: any[] = [];
  const walk = (n: any) => { all.push(n); for (const c of n.children ?? []) walk(c); };
  r.nodes.forEach(walk);
  return all.filter((o) => o.extras?.src === 'main.blocks[0]');
}
const triangles = (mesh: Mesh) => [...mesh.groups.values()].flatMap((g) => {
  const out: { p: [V3, V3, V3]; n: V3 }[] = [];
  for (let i = 0; i < g.pos.length; i += 9) out.push({ p: [0, 3, 6].map((k) => g.pos.slice(i + k, i + k + 3) as V3) as [V3, V3, V3], n: g.nrm.slice(i, i + 3) as V3 });
  return out;
});
/** Closed: every edge is run once each way. And the volume, which is positive when the faces point out. */
function solid(mesh: Mesh): number {
  const edges = new Map<string, number>(), key = (p: V3) => p.map((v) => Math.round(v * 1e5)).join(',');
  let six = 0;
  for (const { p: [a, b, c] } of triangles(mesh)) {
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      const [k, l] = [key(p!), key(q!)], id = k < l ? `${k}|${l}` : `${l}|${k}`;
      edges.set(id, (edges.get(id) ?? 0) + (k < l ? 1 : -1));
    }
    six += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  expect([...edges.values()].filter((v) => v !== 0).length).toBe(0);
  return six / 6;
}
const whole = (text: string) => {
  const b = house(text).floors[0].blocks![0]!, mesh = new Mesh();
  cutMesh(mesh, b.points, b.cuts ?? [], 0, b.height ?? 2.5, 'm' as never);
  return { mesh, volume: solid(mesh) };
};

describe('push and pull', () => {
  test('a rect stays a rect, comments kept', () => {
    expect(raw(push(RECT, 'e', 0.4)).rect).toEqual([3, 1, 5.4, 2]);
    expect(raw(push(RECT, 'w', 0.4)).rect).toEqual([2.6, 1, 5, 2]);
    expect(raw(push(RECT, 2, -0.3)).rect).toEqual([3, 1, 5, 1.7]);
    expect(raw(push(RECT, 's', '50 cm' as never)).rect).toEqual([3, 0.5, 5, 2]);
    const out = push(RECT, 'top', 0.5);
    expect(raw(out).height).toBe(2.5);
    expect(out).toContain('# core');
    expect(out).toContain('house: Block # kept');
    expect(raw(out).points).toBeUndefined();
  });

  test('a turned outline: one edge moves along its normal, the neighbours keep their directions', () => {
    const got: P2[] = raw(push(TURNED, 1, 0.5)).points;
    const f = sideFace(turned, 1);
    expect(got[0]).toEqual(turned[0]!);
    expect(got[3]).toEqual(turned[3]!);
    for (const k of [1, 2]) {
      expect(got[k]![0]).toBeCloseTo(turned[k]![0] + f.n[0] * 0.5, 2);
      expect(got[k]![1]).toBeCloseTo(turned[k]![1] + f.n[1] * 0.5, 2);
    }
  });

  test('an L: the side of the notch moves and stays an L; slanted neighbours stay slanted', () => {
    expect(raw(push(L, 3, 0.5)).points).toEqual([[1, 1], [4, 1], [4, 2], [2.5, 2], [2.5, 4], [1, 4]]);
    const slant = withBlock('- {points: [[1, 1], [4, 1], [3, 2], [1, 2]], height: 1}');
    expect(raw(push(slant, 2, 0.5)).points).toEqual([[1, 1], [4, 1], [2.5, 2.5], [1, 2.5]]);
  });

  test('refused: crossing, thinner than 1 cm, nothing to move, an unclear way', () => {
    expect(() => push(RECT, 'e', -2)).toThrow(/thinner than 1 cm|cross/);
    expect(() => push(RECT, 'e', -1.995)).toThrow(/thinner than 1 cm/);
    expect(() => push(RECT, 'top', -1.999)).toThrow(/thinner than 1 cm/);
    expect(() => push(L, 2, -1)).toThrow(/thinner than 1 cm/);
    expect(() => push(L, 2, -1.5)).toThrow(/cross itself|thinner/);
    expect(() => push(RECT, 'e', 0)).toThrow(/by is/);
    const diamond = withBlock('- {points: [[2, 1], [3, 2], [2, 3], [1, 2]]}');
    expect(() => push(diamond, 'n', 0.2)).toThrow(/side as its number/);
  });

  test('cuts stay where they are; one on the pushed face goes with it', () => {
    const cut = add(add(RECT, { side: 's', at: [0.5, 0.5], size: [0.4, 0.4], depth: 0.2 }), { side: 'top', at: [0.5, 0.2], size: [0.4, 0.4], depth: 0.2 });
    const west = raw(push(cut, 'w', 0.3));
    expect(west.cuts.map((c: CutSpec) => c.at)).toEqual([[0.8, 0.5], [0.8, 0.2]]);
    expect(raw(push(cut, 's', 0.3)).cuts.map((c: CutSpec) => c.at)).toEqual([[0.5, 0.5], [0.5, 0.5]]);
    expect(() => push(cut, 'w', -0.8)).toThrow(/outside the face/);
    expect(() => push(cut, 'top', -1.5)).toThrow(/outside the face|deeper/);
  });
});

describe('cuts', () => {
  const recess = { side: 's', at: [0.5, 0.5], size: [0.6, 0.8], depth: 0.25 };
  const hole = { side: 's', at: [1.3, 1], size: [0.3, 0.3], hole: true };
  const top = { side: 'top', at: [0.2, 0.3], size: [0.5, 0.4], depth: 0.3 };

  test('closed meshes of the right volume: recess, hole, top, notch at the edge, turned, L', () => {
    expect(whole(RECT).volume).toBeCloseTo(4, 6);
    expect(whole(add(RECT, recess)).volume).toBeCloseTo(4 - 0.6 * 0.8 * 0.25, 5);
    expect(whole(add(RECT, hole)).volume).toBeCloseTo(4 - 0.3 * 0.3 * 1, 5);
    expect(whole(add(RECT, top)).volume).toBeCloseTo(4 - 0.5 * 0.4 * 0.3, 5);
    expect(whole(add(add(add(RECT, recess), hole), top)).volume).toBeCloseTo(4 - 0.12 - 0.09 - 0.06, 5);
    expect(whole(add(RECT, { side: 's', at: [0, 0], size: [0.5, 2], depth: 0.3 })).volume).toBeCloseTo(4 - 0.3, 5);
    expect(whole(add(RECT, { side: 'top', at: [0.2, 0.2], size: [0.5, 0.5], hole: true })).volume).toBeCloseTo(4 - 0.5, 5);
    for (const side of [0, 1, 2, 3]) expect(whole(add(TURNED, { side, at: [0.2, 0.5], size: [0.4, 0.5], depth: 0.2 })).volume).toBeCloseTo(4 - 0.4 * 0.5 * 0.2, 2);
    // the L: a hole from its east end runs the length of the low arm
    expect(whole(add(L, { side: 1, at: [0.3, 0.5], size: [0.4, 0.4], hole: true })).volume).toBeCloseTo(10 - 0.4 * 0.4 * 3, 5);
  });

  test('the built parts: the lower is closed with the recess open in the wall-cut top; the upper keeps its inner faces', async () => {
    const text = add(add(RECT, { side: 's', at: [0.5, 0.9], size: [0.6, 0.8], depth: 0.25 }), hole);
    const nodes = await parts(text);
    const low = nodes.find((n) => n.name === 'Block 1')!, up = nodes.find((n) => n.name === 'Block 1 upper')!;
    expect(solid(low.mesh)).toBeCloseTo(2 * 1.25 - 0.6 * 0.35 * 0.25 - 0.3 * 0.25, 5);
    const cap = [...low.mesh.groups.values()].find((g: any) => g.material.name === 'Wall cut') as any;
    const area = triangles({ groups: new Map([[1, cap]]) } as never).reduce((s, t) => s + Math.abs(signedArea(t.p.map((p) => [p[0], p[1]] as P2))), 0);
    expect(area).toBeCloseTo(2 - 0.6 * 0.25 - 0.3 * 1, 5);
    // every face's normal points the way its corners turn, and no two faces lie on each other
    const seen = new Set<string>();
    for (const t of [...triangles(low.mesh), ...triangles(up.mesh)]) {
      const [a, b, c] = t.p, u = b.map((v, i) => v - a[i]!), v = c.map((x, i) => x - a[i]!);
      const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
      expect(n[0]! * t.n[0] + n[1]! * t.n[1] + n[2]! * t.n[2]).toBeGreaterThan(0);
    }
    for (const t of triangles(low.mesh)) { const k = t.p.map((p) => p.map((v) => v.toFixed(5)).join()).sort().join(';'); expect(seen.has(k)).toBe(false); seen.add(k); }
    // the upper part has the recess's ceiling (facing down, at 1.7) and nothing facing down at its foot
    const down = triangles(up.mesh).filter((t) => t.n[2] < -0.9).map((t) => Number(t.p[0]![2].toFixed(3)));
    expect(down).toContain(1.7);
    expect(Math.min(...down)).toBeGreaterThan(1.25);
  });

  test('refused with a clear message', () => {
    const bad = (cut: object, re: RegExp, text = RECT) => expect(() => add(text, cut)).toThrow(re);
    bad({ side: 's', at: [1.6, 0.5], size: [0.6, 0.5], depth: 0.2 }, /outside the face/);
    bad({ side: 's', at: [0.2, 1.8], size: [0.5, 0.5], depth: 0.2 }, /outside the face/);
    bad({ side: 'top', at: [1.8, 0.2], size: [0.5, 0.5], depth: 0.2 }, /outside the face/);
    bad({ side: 's', at: [0.5, 0.5], size: [0.5, 0.5], depth: 1 }, /deeper than the block/);
    bad({ side: 'top', at: [0.5, 0.2], size: [0.5, 0.5], depth: 2 }, /deeper than the block/);
    bad({ side: 's', at: [0.5, 0.5], size: [0, 0.5], depth: 0.2 }, /at least 1 cm/);
    bad({ side: 's', at: [0.5, 0.5], size: [0.5, 0.5], depth: 0 }, /at least 1 cm/);
    bad({ side: 's', at: [0.5, 0.5], size: [0.5, 0.5] }, /depth/);
    bad({ side: 's', at: [0.5, 0.5], size: [0.5, 0.5], hole: true, depth: 0.2 }, /all the way/);
    bad({ ...recess, at: [0.8, 0.9] }, /overlaps another/, add(RECT, recess));
    bad({ side: 'e', at: [0.1, 0.6], size: [0.3, 0.2], hole: true }, /overlaps another/, add(RECT, recess));
    // beside each other and back to back are fine
    add(add(RECT, recess), { ...recess, at: [1.1, 0.5] });
    add(add(RECT, recess), { ...recess, side: 'n', at: [0.9, 0.5] });
    expect(() => run(add(RECT, recess), { op: 'block.set', block: 'main.blocks[0]', height: 1 })).toThrow(/outside the face/);
  });

  test('set and delete, comments kept; a house file with a bad cut says which', () => {
    let text = add(RECT, recess);
    expect(raw(text).cuts).toEqual([recess]);
    text = run(text, { op: 'block.cut.set', block: 'main.blocks[0]', cut: 0, hole: true });
    expect(raw(text).cuts[0]).toEqual({ side: 's', at: [0.5, 0.5], size: [0.6, 0.8], hole: true });
    text = run(text, { op: 'block.cut.set', block: 'main.blocks[0]', cut: 0, depth: 0.1, size: ['40 cm', 0.4] });
    expect(raw(text).cuts[0]).toEqual({ side: 's', at: [0.5, 0.5], size: [0.4, 0.4], depth: 0.1 });
    text = run(text, { op: 'block.cut.delete', block: 'main.blocks[0]', cut: 0 });
    expect(raw(text).cuts).toBeUndefined();
    expect(text).toContain('# core');
    expect(() => house(withBlock('- {rect: [3, 1, 5, 2], cuts: [{side: s, at: [3, 0], size: [1, 1], depth: 0.1}]}'))).toThrow(/blocks 1, cut 1: The cut is outside/);
  });

  test('the plan shows what the cut height crosses', () => {
    const at = (text: string) => { const f = house(text).floors[0], b = f.blocks![0]!; return sectionLoops(b.points, b.cuts ?? [], f.cut); };
    const net = (loops: P2[][]) => loops.reduce((s, l) => s + signedArea(l), 0);
    const notch = at(add(RECT, { side: 's', at: [0.5, 1], size: [0.6, 0.8], depth: 0.25 }));
    expect(notch.length).toBe(1);
    expect(notch[0]!.length).toBe(8);
    expect(net(notch)).toBeCloseTo(2 - 0.15, 6);
    expect(at(add(RECT, { side: 's', at: [0.5, 0.2], size: [0.4, 0.4], depth: 0.25 }))[0]!.length).toBe(4);     // under the cut
    expect(at(add(RECT, hole)).length).toBe(2);                                                                  // a through hole splits it
    const pit = at(add(RECT, { side: 'top', at: [0.5, 0.2], size: [0.5, 0.5], hole: true }));
    expect(pit.map((l) => Math.sign(signedArea(l))).sort()).toEqual([-1, 1]);                                     // a ring
    expect(wallSvg(house(add(RECT, hole)).floors[0])).toMatch(/data-src="main\.blocks\[0\]" d="M[^"]+ZM[^"]+Z"/);
  });
});

test('a house whose blocks have no cuts builds as before', async () => {
  const glb = async (text: string) => {
    const r = await build(house(text), { readFile: async () => { throw new Error('no files'); }, now: new Date(0), lenient: true });
    return createHash('sha1').update(writeHouseGlb(r)).update(JSON.stringify(r.twin)).digest('hex');
  };
  expect(await glb(withBlock('- {rect: [3, 1, 5, 2], height: 2, cuts: []}'))).toBe(await glb(withBlock('- {rect: [3, 1, 5, 2], height: 2}')));
  expect('cuts' in house(RECT).floors[0].blocks![0]!).toBe(false);
});

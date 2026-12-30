// Wedge steps (#875) and spiral stairs (#876): the plan geometry (areas, no overlaps, equal risers, an even depth on the
// walking line), the opening above, the drawings and exports, and that the other stairs are built as before.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import type { House, Stair } from '../src/core/spec.ts';
import { signedArea, type V2 } from '../src/geom/mesh.ts';
import { spiralHeadroom, stairChecks, stairExit, stairLayout, treadPoly, treadWalk } from '../src/geom/stair-layout.ts';
import { stairRailStops } from '../src/geom/stair-railing.ts';
import { inWells, wellPolys } from '../src/geom/stairwell.ts';
import { NARROW_END } from '../src/geom/stair-wedges.ts';
import { stageCommands } from '../src/app/commands.ts';
import { planDrawing } from '../src/app/plan.ts';
import { sectionSvg } from '../src/export/section.ts';
import { drawingDxf } from '../src/export/dxf.ts';
import { writeIfc } from '../src/export/ifc.ts';
import { stairFindings } from '../src/core/inspect/stairs.ts';
import { ruleOf } from '../src/core/inspect/by-rule.ts';
import { build } from '../src/build.ts';
import { buildModel, triangles } from './model-helpers.ts';

const st = (s: Partial<Stair>): Stair => ({ rect: [1, 1, 3.2, 3.5], up: 'n', rise: 2.7, src: 'g.stairs[0]', ...s }) as Stair;
const area = (p: V2[]) => Math.abs(signedArea(p));
const contains = (q: V2[], [x, y]: V2) => {
  let on = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) if ((q[i]![1] > y) !== (q[j]![1] > y) && x < q[i]![0] + ((y - q[i]![1]) / (q[j]![1] - q[i]![1])) * (q[j]![0] - q[i]![0])) on = !on;
  return on;
};
/** Every tread covers its own floor: their areas add up to the stair's, and no point lies on two. */
function covers(s: Stair, whole?: number) {
  const L = stairLayout(s, 2.5), polys = L.parts.flatMap((p) => p.treads.map(treadPoly));
  expect(polys).toHaveLength(L.steps);
  if (whole) expect(polys.reduce((a, p) => a + area(p), 0)).toBeCloseTo(whole, 6);
  const [x0, y0, x1, y1] = s.rect;
  for (let x = x0 + 0.0131; x < x1; x += 0.063) for (let y = y0 + 0.0117; y < y1; y += 0.063) expect(polys.filter((p) => contains(p, [x, y])).length).toBeLessThanOrEqual(1);
  const z = L.parts.flatMap((p) => p.treads.map((t) => t.z));
  z.forEach((v, i) => expect(v - (i ? z[i - 1]! : 0)).toBeCloseTo(L.riser, 9));
  return L;
}

describe('an L or U stair on wedge steps', () => {
  test('its steps fill the footprint once, with equal risers, every way it can lie', () => {
    for (const up of ['n', 's', 'e', 'w'] as const) for (const turn of ['left', 'right'] as const) for (const winders of [2, 3, 4]) {
      const rect = (up === 'n' || up === 's' ? [1, 1, 3.2, 3.5] : [1, 1, 3.5, 3.2]) as Stair['rect'];
      const L = covers(st({ rect, up, turn, shape: 'l', width: 0.8, winders }), 0.8 * 1.7 + 0.8 * 0.8 + 0.8 * 1.4);
      expect(L.parts.map((p) => !!p.wedges)).toEqual([false, true, false]);
      expect(L.parts[1]!.treads).toHaveLength(winders);
    }
    for (const gap of [0, 0.1, 0.4]) for (const winders of [4, 6, 8]) for (const turn of ['left', 'right'] as const) {
      const L = covers(st({ rect: [1, 1, 2.8 + gap, 3.4], turn, shape: 'u', width: 0.9, winders }), 2 * 0.9 * 1.5 + 0.9 * (1.8 + gap));
      expect(L.parts[1]!.treads).toHaveLength(winders);
    }
  });

  test('the steps are equally deep on the walking line where the footprint allows, and never meet in a point', () => {
    const L = stairLayout(st({ rect: [0, 0, 2.4, 3], shape: 'l', turn: 'right', width: 0.8, winders: 3 }), 2.5);
    const goings = L.parts.map((p) => p.going!);
    expect(Math.max(...goings) - Math.min(...goings)).toBeLessThan(1e-9);
    expect(goings[0]).toBeCloseTo((2.2 + 1.6 + Math.PI * 0.2) / 15, 9);        // the length of the walking line over the steps
    expect(stairChecks(st({ rect: [0, 0, 2.4, 3], shape: 'l', turn: 'right', width: 0.8, winders: 3 }), 2.5)).toEqual([]);
    for (const winders of [2, 3, 4, 5, 6]) for (const run of [2, 2.3, 2.7, 3.1]) {
      const M = stairLayout(st({ rect: [0, 0, 2.4, run], shape: 'l', turn: 'left', width: 0.9, winders }), 2.5);
      expect(M.parts.find((p) => p.wedges)!.wedges!.narrow).toBeGreaterThan(NARROW_END - 1e-9);
    }
  });

  test('the wedges may begin at the foot, and flights gives the straight steps', () => {
    const low = stairLayout(st({ rect: [0, 0, 3.6, 0.9], up: 'n', shape: 'l', turn: 'right', width: 0.9, winders: 3 }), 2.5);
    expect(low.parts[0]!.wedges).toBeDefined();
    expect(low.parts[1]!.treads).toHaveLength(12);
    const own = stairLayout({ ...st({ rect: [0, 0, 2.4, 3], shape: 'l', turn: 'right', width: 0.8, winders: 3 }), flights: [5, 6] }, 2.5);
    expect(own.parts.map((p) => p.treads.length)).toEqual([5, 3, 6]);
    expect(own.steps).toBe(14);
  });

  test('what is wrong is said on the walking line', () => {
    const say = (s: Partial<Stair>) => stairChecks(st(s), 2.5).join('\n');
    expect(say({ rect: [0, 0, 1.8, 2], shape: 'u', turn: 'right', width: 0.9, winders: 6 })).toMatch(/uneven: the wedge steps are 28\.6 cm deep on the walking line.*more wedge steps/);
    expect(say({ rect: [0, 0, 1.4, 1.6], shape: 'l', turn: 'right', width: 0.7, winders: 6 })).toMatch(/steep: the wedge steps are/);
  });

  test('railings: the outer one turns in the corner, the inner one by it, each rising with the steps', () => {
    const s = st({ rect: [0, 0, 2.4, 3], shape: 'l', turn: 'right', width: 0.8, winders: 3 });
    for (const side of ['left', 'right'] as const) {
      const p = stairRailStops(s, 2.5, side);
      for (let i = 1; i < p.length; i++) expect(p[i]![2]).toBeGreaterThanOrEqual(p[i - 1]![2] - 1e-9);
      for (const [x, y] of p) expect(stairLayout(s, 2.5).parts.flatMap((q) => q.treads).some((t) => contains(treadPoly(t), [x, y]))).toBe(true);
    }
    expect(stairRailStops(s, 2.5, 'left').some(([x, y]) => Math.abs(x - 0.04) < 1e-9 && Math.abs(y - 2.96) < 1e-9)).toBe(true);
  });
});

describe('a spiral stair', () => {
  const S = (s: Partial<Stair> = {}) => st({ rect: [1, 1, 3, 3], shape: 'spiral', turn: 'right', steps: 15, ...s });

  test('equal wedges round the pole, the first where one walks in, turning the way it says', () => {
    for (const up of ['n', 's', 'e', 'w'] as const) for (const turn of ['left', 'right'] as const) for (const degrees of [270, 360]) {
      const L = covers(S({ up, turn, degrees })), areas = L.parts[0]!.treads.map((t) => area(treadPoly(t)));
      for (const a of areas) expect(a).toBeCloseTo(areas[0]!, 9);
      const [a, b] = L.parts[0]!.treads.map(treadWalk) as [V2, V2], U = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] }[up];
      expect((b[0] - a[0]) * U[0]! + (b[1] - a[1]) * U[1]!).toBeGreaterThan(0.1);                       // off the way one walks
      expect(Math.sign((a[0] - 2) * (b[1] - 2) - (a[1] - 2) * (b[0] - 2))).toBe(turn === 'left' ? 1 : -1);
    }
  });

  test('its depth on the walking line, midway between the pole and the edge', () => {
    const L = stairLayout(S(), 2.5);
    expect(L.parts[0]!.going).toBeCloseTo((0.525 * 2 * Math.PI) / 15, 9);
    expect(stairChecks(S({ rect: [0, 0, 1.6, 1.6] }), 2.5).join()).toMatch(/wedge steps are 17\.8 cm deep on the walking line/);
  });

  test('turning over itself, the free height is checked', () => {
    expect(spiralHeadroom(stairLayout(S(), 2.5))).toBeNull();
    expect(spiralHeadroom(stairLayout(S({ degrees: 450 }), 2.5))).toBeCloseTo(12 * 0.18 - 0.05, 9);
    expect(stairChecks(S({ degrees: 720 }), 2.5).join()).toMatch(/low: \d+(\.\d)? cm of free height/);
  });

  test('one steps off onwards when floor is left beside the last step, else outwards', () => {
    const on = stairExit(stairLayout(S({ degrees: 270 }), 2.5))!, out = stairExit(stairLayout(S({ degrees: 360 }), 2.5))!;
    expect(on.dir[0]).toBeCloseTo(-1, 9);              // three quarters right from north: walking west
    const mid = treadWalk(stairLayout(S(), 2.5).parts[0]!.treads.at(-1)!);
    expect(out.dir[0] * (mid[0] - 2) + out.dir[1] * (mid[1] - 2)).toBeGreaterThan(0.5);
  });
});

const SHELL = 'walls: [{from: [0, 0], to: [8, 0], outer: true}, {from: [8, 0], to: [8, 6], outer: true}, {from: [8, 6], to: [0, 6], outer: true}, {from: [0, 6], to: [0, 0], outer: true}]\n    rooms: [{key: r, rects: [[0, 0, 8, 6]]}]';
const TEXT = (stair = '') => `house: T\nformat: 1\nfloors:\n  - id: ground\n    z: 0\n    height: 2.5\n    ${SHELL}\n${stair ? `    stairs:\n      - ${stair}\n` : ''}  - id: upper\n    z: 2.7\n    height: 2.4\n    ${SHELL}\n`;
const load = (stair: string): House => loadHouse(TEXT(stair)).house;
const KINDS = {
  l: '{rect: [2, 2, 4.4, 5], shape: l, turn: right, width: 0.8, winders: 3, steps: 15, rise: 2.7, railing: both}',
  u: '{rect: [2, 2, 3.8, 4.4], shape: u, turn: left, width: 0.85, winders: 6, steps: 16, rise: 2.7, railing: both, under: 0.2}',
  spiral: '{rect: [2, 2, 4, 4], shape: spiral, turn: left, degrees: 300, steps: 15, rise: 2.7, railing: right}',
  square: '{rect: [2, 2, 4, 4], shape: spiral, turn: right, steps: 15, rise: 2.7, well_shape: square, under: solid}',
};

describe('the opening above, the model and the drawings', () => {
  test('every step with under 2 m to the floor above is in the opening, the last one is not', () => {
    for (const [kind, text] of Object.entries(KINDS)) {
      const h = load(text), s = h.floors[0]!.stairs[0]!, wells = h.floors[1]!.wells!, L = stairLayout(s, 2.5), treads = L.parts.flatMap((p) => p.treads);
      expect(wells).toHaveLength(1);
      for (const t of treads) {
        const pts = [treadWalk(t), ...treadPoly(t).map((p): V2 => [p[0] + (treadWalk(t)[0] - p[0]) * 0.02, p[1] + (treadWalk(t)[1] - p[1]) * 0.02])];
        if (t === treads.at(-1)) expect(inWells(treadWalk(t), wells), kind).toBe(false);
        else if (2.7 - 0.2 - t.z < 2) for (const p of pts) expect(inWells(p, wells), `${kind} ${p}`).toBe(true);
      }
      expect(wells[0]!.rail.length).toBeGreaterThan(0);
    }
    const round = wellPolys(load(KINDS.spiral).floors[1]!.wells![0]!), square = wellPolys(load(KINDS.square).floors[1]!.wells![0]!);
    expect(round.reduce((a, p) => a + area(p), 0)).toBeCloseTo((Math.PI * 280) / 360, 1);
    expect(square.reduce((a, p) => a + area(p), 0)).toBeGreaterThan(3.5);
  });

  test('the opening follows the stair, and well_shape is a spiral\'s alone', () => {
    const at = (cmds: any[], t: string) => (stageCommands(TEXT(t), cmds) as any).document.house().floors[1].wells[0].rects[0];
    expect(at([{ op: 'stair.set', stair: 'ground.stairs[0]', rect: [2, 2, 4.6, 4.6] }], KINDS.spiral)[2]).toBeCloseTo(4.6, 6);
    expect(at([{ op: 'stairwell.set', stair: 'ground.stairs[0]', shape: 'square' }], KINDS.spiral)[2]).toBeCloseTo(4, 9);
    expect(() => at([{ op: 'stairwell.set', stair: 'ground.stairs[0]', shape: 'square' }], KINDS.l)).toThrow(/only the opening over a spiral/);
  });

  test('built, cut and exported: the steps as solids, their outlines in plan, section and DXF', async () => {
    for (const [kind, text] of Object.entries(KINDS)) {
      const h = load(text), n = stairLayout(h.floors[0]!.stairs[0]!, 2.5).steps;
      const r = await build(h, { readFile: async () => { throw new Error('no models'); }, now: new Date(0) });
      const stairs = (r.building as any).floors.ground.stairs;
      expect(stairs[0].treads.length, kind).toBeGreaterThanOrEqual(n);
      const ifc = writeIfc(h, r, { name: 't', now: new Date(0) });
      expect(ifc).toContain('IFCSTAIR(');
      expect(ifc).not.toContain('NaN');
      expect(planDrawing(h.floors[0]!)).not.toContain('NaN');
      expect(planDrawing(h.floors[1]!)).toContain('data-well');
      const dxf = drawingDxf(h, { floor: 'ground' });
      expect(JSON.stringify(dxf)).not.toContain('NaN');
      const cut = sectionSvg(h, { id: 'x', name: 'x', from: [2.6, 1], to: [2.6, 5.8], look: 'left', depth: 4, src: '' } as any, { date: '2026-01-01' });
      expect(cut.pieces.filter((p) => p.kind === 'stair').length, kind).toBeGreaterThan(1);
      const slab = cut.pieces.filter((p) => p.kind === 'slab' && p.floor === 'upper');
      expect(slab.length, `${kind}: the slab is open`).toBeGreaterThan(1);
    }
  });
});

test('the design rules look at the steps of a turning stair, not at the others\'', () => {
  const found = (t: string) => stairFindings(load(t)).map((f) => [f.key.split(':').slice(-1)[0], ruleOf(f), f.severity]);
  expect(found(KINDS.l)).toEqual([]);
  expect(found('{rect: [2, 2, 3.4, 3.4], shape: spiral, turn: left, steps: 15, rise: 2.7}')).toEqual([['turn-depth', 'stair-turn', 'medium']]);
  expect(found('{rect: [2, 2, 4.6, 4.6], shape: spiral, turn: left, degrees: 720, steps: 15, rise: 2.7}')).toEqual([['turn-headroom', 'stair-turn', 'high']]);
  expect(found('{rect: [2, 2, 3, 4], steps: 15, rise: 2.7}')).toEqual([]);
});

describe('the file and the commands', () => {
  const stage = (cmds: any[], t = '') => stageCommands(TEXT(t), cmds) as any;
  const entry = (r: any) => r.document.raw().floors[0].stairs[0];

  test('stair.add makes each kind, stair.set changes between them and drops the keys that no longer mean anything', () => {
    const l = stage([{ op: 'stair.add', floor: 'ground', rect: [2, 2, 4.4, 5], shape: 'l', width: 0.8, winders: 3, landing: 1 }]);
    expect(entry(l)).toEqual({ rect: [2, 2, 4.4, 5], shape: 'l', turn: 'right', width: 0.8, winders: 3, rise: 2.7 });
    expect(l.changes[0]).toMatchObject({ steps: 15, to: 'upper', walking_line: 0.295 });
    const s = stage([{ op: 'stair.set', stair: 'ground.stairs[0]', shape: 'spiral', rect: [2, 2, 4, 4] }], KINDS.l);
    expect(entry(s)).toEqual({ rect: [2, 2, 4, 4], shape: 'spiral', turn: 'right', rise: 2.7, steps: 15, railing: 'left' });
    const back = stage([{ op: 'stair.set', stair: 'ground.stairs[0]', shape: 'straight' }], KINDS.spiral);
    expect(entry(back)).toEqual({ rect: [2, 2, 4, 4], rise: 2.7, steps: 15, railing: 'right' });
    expect(entry(stage([{ op: 'stair.set', stair: 'ground.stairs[0]', turn: 'right' }], KINDS.spiral)).railing).toBe('left');
  });

  test('a refusal says why', () => {
    const no = (t: string, re: RegExp) => expect(() => load(t)).toThrow(re);
    no('{rect: [2, 2, 4, 4.5], shape: spiral, turn: left}', /a spiral stair is round: its rect must be a square/);
    no('{rect: [2, 2, 2.7, 2.7], shape: spiral, turn: left}', /at least 0\.4 m wide/);
    no('{rect: [2, 2, 4, 4], shape: spiral, turn: left, railing: left}', /railing is on its outer edge: right/);
    no('{rect: [2, 2, 4, 4], shape: spiral, turn: left, degrees: 450, under: solid}', /would block the turn below/);
    no('{rect: [2, 2, 4, 4], shape: u, turn: left, winders: 5}', /an even number/);
    no('{rect: [2, 2, 3, 5], winders: 3}', /winders is for an l or u stair/);
    no('{rect: [2, 2, 3, 5], degrees: 300}', /degrees is for a spiral stair/);
    no('{rect: [2, 2, 4.4, 5], shape: l, turn: left, winders: 3, steps: 4}', /5 or more/);
  });
});

test('the stairs without wedge steps are built and drawn as before', async () => {
  // digests of what the stair itself makes, taken before wedge steps came (2026-12-28)
  // (stairs.yaml's mesh again for #992: a last tread level with the floor above stops 2 mm under it; its data is the same)
  const out: Record<string, string> = {};
  const h = (x: unknown) => Bun.hash(JSON.stringify(x, (_k, v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 + 0 : v))).toString(16);
  for (const file of ['stairs.yaml', 'stair-railings.yaml']) {
    const { house, nodes, result } = await buildModel(file);
    const mesh = nodes.filter((n) => /^Stair/.test(n.name) && n.mesh).map((n) => [n.name, triangles(n)]);
    out[file] = [h(mesh), h((result.building as any).floors.ground.stairs), h(house.floors.map((f) => f.wells ?? [])), h(house.floors.map((f) => planDrawing(f).match(/<g data-src="[^"]*stairs.*?<\/g>/gs)))].join(' ');
  }
  expect(out).toEqual({
    'stairs.yaml': '70253a050c7282c8 2cde6013613ce9a1 746477d5545d9d18 e6253a7f040e9d2e',
    'stair-railings.yaml': '1bd91a9e06461c3 71597dfba0e533e5 c29293ecf894980e 97848853e801a185',
  });
});

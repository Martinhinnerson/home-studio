// Doors with two leaves and doors that slide (#357): the parts in 3D (inside the opening when shut, clear of the
// wall when open), the plan symbols, the clearance and fit checks, and the style ops.
import { describe, expect, test } from 'bun:test';
import { HouseDocument, normalize } from '../src/core/index.ts';
import { build } from '../src/build.ts';
import { applyCommands, stageCommands } from '../src/app/commands.ts';
import { wallSvg } from '../src/app/plan-walls.ts';
import { doorFormIssues } from '../src/core/door-form-checks.ts';
import { doorConflicts } from '../src/core/feasibility-checks.ts';
import { doorZone, floorScene } from '../src/geom/clearance.ts';
import { doorFrame, hasSwing, LEAF_HALF, slidePanels, swingLeaves } from '../src/geom/door-forms.ts';
import { OPENING_STYLES, resolveStyles, styleProblem } from '../src/geom/opening-styles.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { triangles } from './model-helpers.ts';

const T = 0.3, W = 1.6;
/** A room with the door in its south wall (y = 0, inside is +y), from x = 2 to 3.6; the leaf opens to the north. */
const yaml = (door: Record<string, unknown>, extra = '', width = W) => `house: D
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], thickness: ${T}, openings: [{id: d, type: door, offset: 2, width: ${width}, ${Object.entries(door).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ')}}${extra}]}
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms: [{key: room, name: Room, rects: [[0.15, 0.15, 5.85, 3.85]]}]
`;
const house = (text: string) => normalize(HouseDocument.parse(text).raw());
const sliding = (hinge: 'start' | 'end', opens: 'n' | 's') => ({ name: 'Hall', hinge, opens, entity: 'binary_sensor.hall' });

/** Every node of the door's source, with its bounding box in house coordinates (x along the wall, y across, z up),
 *  shut or open: an open `kind: slide` node is moved along its group's x, a swinging one turned about its hinge. */
async function parts(text: string, open = false) {
  const r = await build(house(text), { readFile: async () => { throw new Error('no models'); }, now: new Date(0) });
  const out: { name: string; extras: Record<string, any>; box: number[] }[] = [];
  const walk = (n: SceneNode, at: (p: number[]) => number[]) => {
    const [x, y, z] = n.loc ?? [0, 0, 0], e = (n.extras ?? {}) as Record<string, any>;
    const turn = (((n.rot ?? 0) + (open && e.kind === 'door' ? e.swing : 0)) * Math.PI) / 180, c = Math.cos(turn), s = Math.sin(turn);
    const slide = open && e.kind === 'slide' ? e.slide : 0;
    const to = (p: number[]) => at([x + slide + c * p[0] - s * p[1], y + s * p[0] + c * p[1], z + p[2]]);
    if (n.mesh && e.src === 'ground.walls[0].openings[0]') {
      const v = triangles({ name: '', mesh: n.mesh }).flatMap((t: any) => t.p as number[][]).map(to);
      const lo = [0, 1, 2].map((i) => Math.min(...v.map((p) => p[i]))), hi = [0, 1, 2].map((i) => Math.max(...v.map((p) => p[i])));
      out.push({ name: n.name, extras: e, box: [lo[0], hi[0], lo[1], hi[1], lo[2], hi[2]] });
    }
    for (const c2 of n.children ?? []) walk(c2, to);
  };
  for (const n of r.nodes) walk(n, (p) => p);
  return { out, twin: r.twin };
}
const moving = (o: Awaited<ReturnType<typeof parts>>['out']) => o.filter((p) => p.extras.kind);
const EPS = 1e-4;

describe('the styles', () => {
  test('the five built-ins, and like: with leaves or slide', () => {
    for (const id of ['double', 'sliding', 'pocket', 'patio', 'bypass']) expect(OPENING_STYLES[id].kind).toBe('door');
    const { styles, problems } = resolveStyles({ french: { like: 'half-glass', leaves: 2 }, glass: { like: 'full-glass', slide: 'pocket' }, one: { like: 'double', leaves: null } });
    expect(problems).toEqual([]);
    expect([(styles.french as any).leaves, (styles.glass as any).slide, (styles.one as any).leaves]).toEqual([2, 'pocket', undefined]);
    expect(styleProblem({ like: 'panel', leaves: 2 }, 'door')).toBeNull();
    expect(styleProblem('double', 'window')).toContain('door style');
  });
  test('wrong values and combinations are refused with their place', () => {
    const { problems } = resolveStyles({ a: { like: 'flush', slide: 'up' }, b: { like: 'double', slide: 'pocket' }, c: { like: 'sectional', leaves: 2 }, d: { like: 'flush', leaves: 3 } });
    expect(problems.join('\n')).toContain('opening_styles.a.slide: slide is surface, pocket, patio, bypass');
    expect(problems.join('\n')).toContain('opening_styles.b.slide: a sliding door has no leaves: 2');
    expect(problems.join('\n')).toContain('opening_styles.c.overhead');
    expect(problems.join('\n')).toContain('opening_styles.d.leaves');
  });
  test('opening.set and opening.add take them; null puts the plain leaf back', () => {
    const doc = HouseDocument.parse(yaml({ door: sliding('start', 'n') }));
    const staged = stageCommands(doc.toString(), [{ op: 'opening.set', opening: 'd', style: 'pocket' }]);
    expect(staged).toBeDefined();
    applyCommands(doc, [{ op: 'opening.set', opening: 'd', style: { like: 'half-glass', leaves: 2 } }]);
    expect(normalize(doc.raw()).floors[0].doors[0].form).toBe('double');
    applyCommands(doc, [{ op: 'opening.set', opening: 'd', style: null }]);
    expect(normalize(doc.raw()).floors[0].doors[0].form).toBeUndefined();
    applyCommands(doc, [{ op: 'opening.add', wall: 'ground.walls[2]', kind: 'door', width: 1, centre: 3, style: 'sliding' }]);
    expect(normalize(doc.raw()).floors[0].doors.map((d) => d.form)).toEqual([undefined, 'sliding']);
  });
});

for (const hinge of ['start', 'end'] as const) for (const opens of ['n', 's'] as const) {
  describe(`3D, hinge ${hinge}, opens ${opens}`, () => {
    const side = opens === 'n' ? 1 : -1, park = hinge === 'start' ? -1 : 1;
    const text = (style: unknown) => yaml({ style, door: sliding(hinge, opens) });

    test('double: two leaves on one entity, shut inside the opening, open to the same side', async () => {
      const shut = await parts(text('double')), open = await parts(text('double'), true);
      expect(moving(shut.out).map((p) => [p.extras.kind, p.extras.entity_id, p.extras.element])).toEqual(Array(2).fill(['door', 'binary_sensor.hall', 'door:hall']));
      for (const p of shut.out) { expect(p.box[0]).toBeGreaterThan(2 - EPS); expect(p.box[1]).toBeLessThan(2 + W + EPS); expect(Math.abs(p.box[2] + p.box[3])).toBeLessThan(0.01); }
      const [a, b] = moving(shut.out).map((p) => (p.box[0] + p.box[1]) / 2).sort((x, y) => x - y);
      expect(a).toBeLessThan(2 + W / 2); expect(b).toBeGreaterThan(2 + W / 2);
      for (const p of moving(open.out)) expect(side * (p.box[2] + p.box[3]) / 2).toBeGreaterThan(0.3);
      expect((shut.twin.devices as any[]).filter((d: any) => d.kind === 'door').length).toBe(2);
      const known = (shut.twin.elements as any[]).filter((e) => e.kind === 'door');   // one element for both leaves
      expect(known.map((e) => [e.id, e.size.width])).toEqual([['door:hall', W]]);
    });

    test('sliding: on the wall’s face, never in the wall or its casings, parked clear of the opening', async () => {
      const shut = await parts(text('sliding')), open = await parts(text('sliding'), true);
      const [s] = moving(shut.out), [o] = moving(open.out);
      expect([s.extras.kind, s.extras.entity_id]).toEqual(['slide', 'binary_sensor.hall']);
      for (const p of [s, o]) expect(Math.min(side * p.box[2], side * p.box[3])).toBeGreaterThan(T / 2 + 0.012);   // past the casing
      expect(s.box[0]).toBeGreaterThan(2 - EPS); expect(s.box[1]).toBeLessThan(2 + W + EPS);
      if (park < 0) expect(o.box[1]).toBeLessThan(2 + EPS); else expect(o.box[0]).toBeGreaterThan(2 + W - EPS);
      expect(shut.out.some((p) => p.name.includes('track'))).toBe(true);
    });

    test('pocket: in the middle of the wall, clear of the far lining, a grip left out when open', async () => {
      const shut = await parts(text('pocket')), open = await parts(text('pocket'), true);
      const [s] = moving(shut.out), [o] = moving(open.out);
      for (const p of [s, o]) expect(Math.max(Math.abs(p.box[2]), Math.abs(p.box[3]))).toBeLessThan(0.025);
      expect(s.box[0]).toBeGreaterThan(2 + (park < 0 ? 0 : 0.02) - EPS);
      expect(s.box[1]).toBeLessThan(2 + W - (park < 0 ? 0.02 : 0) + EPS);
      const showing = park < 0 ? o.box[1] - 2 : 2 + W - o.box[0];
      expect(showing).toBeGreaterThan(0.02); expect(showing).toBeLessThan(0.1);
    });

    test('pocket: the jamb the leaf slides into is in two, a slot wider than the leaf; the other one is whole (#902)', async () => {
      const r = await build(house(text('pocket')), { readFile: async () => { throw new Error('no models'); }, now: new Date(0) });
      const all = (n: SceneNode): SceneNode[] => [n, ...(n.children ?? []).flatMap(all)];
      const trim = r.nodes.flatMap(all).filter((n) => n.name.startsWith('Wall')).flatMap((n) => triangles(n)).filter((t) => t.material === 'trim');
      /** How near the middle of the wall the 2 cm lining of the jamb at x = a..a + 0.02 comes. */
      const near = (a: number) => {
        const tris = trim.filter((t) => t.p.every((p) => p[0] > a - EPS && p[0] < a + 0.02 + EPS && p[2] < 1.5));   // below the head's lining
        expect(tris.length).toBeGreaterThan(0);
        return Math.min(...tris.map((t) => { const y = t.p.map((p) => p[1]); return Math.max(0, Math.min(...y), -Math.max(...y)); }));
      };
      const [into, other] = park < 0 ? [2, 2 + W - 0.02] : [2 + W - 0.02, 2];
      expect(near(into)).toBeGreaterThan(LEAF_HALF);
      expect(near(other)).toBe(0);
    });

    for (const style of ['patio', 'bypass']) test(`${style}: two panels inside the lining that never meet, one slides over the other`, async () => {
      const shut = await parts(text(style)), open = await parts(text(style), true);
      expect(shut.out.length).toBe(2);
      expect(moving(shut.out).length).toBe(1);
      for (const p of [...shut.out, ...open.out]) { expect(p.box[0]).toBeGreaterThan(2.02 - EPS); expect(p.box[1]).toBeLessThan(2 + W - 0.02 + EPS); expect(Math.max(Math.abs(p.box[2]), Math.abs(p.box[3]))).toBeLessThan(T / 2); }
      const [a, b] = shut.out;   // on tracks side by side
      expect(Math.max(a.box[2], b.box[2])).toBeGreaterThan(Math.min(a.box[3], b.box[3]));
      const m = moving(open.out)[0], f = open.out.find((p) => !p.extras.kind)!;
      expect(side * (m.box[2] + m.box[3])).toBeGreaterThan(0);
      expect(Math.abs((m.box[0] + m.box[1]) - (f.box[0] + f.box[1])) / 2).toBeLessThan(0.01);
    });
  });
}

describe('plan and checks', () => {
  const floor = (style: unknown, hinge: 'start' | 'end' = 'start', extra = '', width = W) => house(yaml({ style, door: sliding(hinge, 'n') }, extra, width)).floors[0];

  test('two arcs for a double door, the sliding symbols without an arc', () => {
    const arcs = (svg: string) => (svg.match(/ A[\d.]+ [\d.]+ 0 0 [01] /g) ?? []).length;
    expect(arcs(wallSvg(floor(undefined)))).toBe(1);
    expect(arcs(wallSvg(floor('double')))).toBe(2);
    for (const style of ['sliding', 'pocket', 'patio', 'bypass']) {
      const svg = wallSvg(floor(style));
      expect(arcs(svg)).toBe(0);
      expect(svg).toContain('plan-door-slide');
      expect(svg.includes('stroke-dasharray="0.08 0.05"')).toBe(style === 'pocket');
    }
    expect(slidePanels('patio', W, T).map((p) => p.moving)).toEqual([true, false]);
  });

  test('clearance follows the real leaves: two half swings, none for a sliding door', () => {
    const [d] = floor('double').doors;
    expect(swingLeaves(d).map((l) => l.width)).toEqual([W / 2, W / 2]);
    expect(floorScene(floor('double')).doors.length).toBe(2);
    for (const style of ['sliding', 'pocket', 'patio', 'bypass']) {
      const f = floor(style);
      expect(hasSwing(f.doors[0])).toBe(false);
      expect(doorZone(f.doors[0])!.swing).toEqual([]);
    }
    // a chair 1.2 m into the room in the middle: the plain 1.6 m leaf reaches it, two 0.8 m leaves and a sliding one do not
    const withChair = (style: unknown) => {
      const f = floor(style);
      f.furniture.push({ type: 'chair', uid: 'c', id: 'chair', at: [2.8, 1.35], size: [0.4, 0.4, 0.8], rot: 0 } as any);
      return doorConflicts(f).filter((c) => c.zone === 'swing');
    };
    expect(withChair(undefined).length).toBe(1);
    expect(withChair('double')).toEqual([]);
    expect(withChair('sliding')).toEqual([]);
    expect(doorFrame(floor('patio').doors[0]).side).toBe(1);
  });

  test('a pocket door needs wall beside it, and no other opening there', () => {
    expect(doorFormIssues(floor('pocket'))).toEqual([]);                           // 2 m of wall before it
    expect(doorFormIssues(floor('pocket', 'end'))).toEqual([]);                    // 2.4 m after it
    expect(doorFormIssues(floor('pocket', 'start', ', {type: window, offset: 0.6, width: 1}')).map((i) => i.code)).toEqual(['pocket-opening']);
    expect(doorFormIssues(floor('pocket', 'start', ', {type: window, offset: 0.6, width: 1, sill: 2.15, head: 2.4}'))).toEqual([]);   // above the leaf
    expect(doorFormIssues(floor('pocket', 'start', '', 2.6)).map((i) => i.code)).toEqual(['pocket-room']);
    expect(doorFormIssues(floor('sliding', 'start', ', {type: window, offset: 0.6, width: 1}'))).toEqual([]);   // it passes in front
    expect(doorFormIssues(floor('sliding', 'start', '', 2.6)).map((i) => i.code)).toEqual(['slide-room']);
  });

  test('a narrow double door is a warning, not a refusal', () => {
    const f = floor('double', 'start', '', 0.8);
    expect(f.doors[0].form).toBe('double');
    expect(doorFormIssues(f).map((i) => i.code)).toEqual(['double-narrow']);
    expect(doorFormIssues(floor('double'))).toEqual([]);
  });
});

// Between a leaf's top and its frame there is only the play it needs (#900): the lining, or the frame under a transom or
// between side lights, comes down to the leaf. No leaf reaches into it, shut or open.
describe('no gap over a door leaf', () => {
  const lib = `opening_styles:
  over: {like: panel, transom: {height: 0.3, bar: 0.04}}
  lights: {like: panel, side_light: {side: both, width: 0.25}}
  all: {like: panel, transom: {height: 0.3, bar: 0.04}, side_light: {side: handle}}
`;
  for (const [style, own, top] of [[undefined, {}, 2.05], ['double', {}, 2.05], ['sliding', {}, 2.05], ['pocket', {}, 2.05], ['patio', {}, 2.05], ['bypass', {}, 2.05],
    ['folding', {}, 2.05], ['sectional', {}, 2.05], ['up-and-over', {}, 2.05], ['side-light', {}, 2.05], ['lights', {}, 2.05], ['over', {}, 1.71], ['all', {}, 1.71],
    ['over', { head: 2.4 }, 2.01], ['over', { head: 1.8 }, 1.75], [undefined, { head: 2.4 }, 2.35], [undefined, { head: 2.3, door: { height: 2 } }, 2.0]] as const) {
    test(`${style ?? 'hinged'} ${JSON.stringify(own)}`, async () => {
      const text = lib + yaml({ style, ...own }, '', 1.8);
      const r = await build(house(text), { readFile: async () => { throw new Error('no models'); }, now: new Date(0) });
      const frame: number[] = [], leaves: number[] = [];
      const walk = (n: SceneNode) => {
        const e = (n.extras ?? {}) as Record<string, any>;
        if (n.mesh && e.role === 'door') leaves.push(Math.max(...triangles({ name: '', mesh: n.mesh }).flatMap((t: any) => t.p.map((p: number[]) => p[2]))) * (e.stretch ?? 1));
        else if (n.mesh && /^(Wall|Window frames)/.test(n.name)) for (const t of triangles({ name: '', mesh: n.mesh }) as any[]) {
          // the level faces over the leaf's middle line, whichever of its triangles covers it
          const xs = t.p.map((p: number[]) => p[0]), ys = t.p.map((p: number[]) => p[1]);
          if (t.p.every((p: number[]) => p[2] === t.p[0][2]) && Math.min(...xs) < 2.6 && Math.max(...xs) > 2.4 && Math.min(...ys) < -0.01 && Math.max(...ys) > 0.01 && t.p[0][2] > 1.5) frame.push(t.p[0][2]);
        }
        for (const c of n.children ?? []) walk(c);
      };
      r.nodes.forEach(walk);
      const leaf = Math.max(...leaves), over = Math.min(...frame);
      expect(leaf).toBeCloseTo(top, 4);
      expect(over - leaf).toBeGreaterThan(0.001);
      expect(over - leaf).toBeLessThan(0.006);
    });
  }
});

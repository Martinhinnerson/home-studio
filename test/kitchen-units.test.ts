// Kitchen runs with drawers, tall and corner units (#222, slice 3): `units` entries {w, kind, drawers}, the checks,
// the build (a tall unit to the wall units' top, the worktop stopping at it) and the plan symbol; runs without kinds
// build and draw as before.

import { describe, expect, test } from 'bun:test';
import { normalize } from '../src/core/index.ts';
import { kitchenFronts, kitchenPlanMarks, kitchenProblem, kitchenUnits } from '../src/geom/furniture-built-in.ts';
import { build } from '../src/build.ts';
import { planItemSymbol } from '../src/app/plan-items.ts';

describe('kitchen runs with drawers, tall and corner units', () => {
  test('units from the left seen from the front, with their kinds', () => {
    const us = kitchenUnits(3.0, [{ w: 0.8, kind: 'corner' }, 0.6, { w: 0.6, kind: 'drawers', drawers: 4 }, { w: 0.6, kind: 'tall' }]);
    expect(us.map((u) => u.kind)).toEqual(['filler', 'tall', 'drawers', 'door', 'corner']);
    expect(us[2].drawers).toBe(4);
    expect(us.at(-1)!.cx).toBeCloseTo(1.1, 9);
    expect(kitchenFronts(3.0, [{ w: 0.8, kind: 'corner' }, 0.6]).map((f) => f[2])).toEqual([false, true, false]);   // filler, door, corner: no handle on the blind corner
  });

  test('bad units are refused; a tall unit may not stand where the sink or hob is', () => {
    expect(kitchenProblem({ size: [3], units: [{ w: 0.6, kind: 'oven' }] })).toContain('kind is door, drawers, tall, corner');
    expect(kitchenProblem({ size: [3], units: [{ w: 0.6, colour: 'red' }] })).toContain("'colour' is not a key");
    expect(kitchenProblem({ size: [3], units: [{ w: 0.6, kind: 'door', drawers: 2 }] })).toContain('drawers is how many');
    expect(kitchenProblem({ size: [3], units: [{ w: 0.6, kind: 'tall' }] })).toContain('where the hob is');
    expect(kitchenProblem({ size: [3], units: [0.6, 0.6, { w: 0.6, kind: 'tall' }] })).toContain('where the sink is');
    expect(kitchenProblem({ size: [3], hob: false, sink: false, units: [{ w: 0.6, kind: 'tall' }] })).toBeNull();
    expect(kitchenProblem({ type: 'island', size: [2], sink: false, hob: false, units: [{ w: 0.6, kind: 'tall' }] })).toContain('an island has no tall units');
    expect(kitchenProblem({ size: [3], units: [0.6, { w: 0.6, kind: 'drawers' }, 0.6, 0.6, { w: 0.6, kind: 'tall' }] })).toBeNull();
  });

  test('a tall unit rises to the wall units\' top; the worktop stops at it; plain runs build as before', async () => {
    const top = async (units: unknown, x: number) => {
      const raw = { house: 'k', floors: [{ id: 'g', walls: [[-3, -2, 3, -2], [3, -2, 3, 2], [3, 2, -3, 2], [-3, 2, -3, -2]], furniture: [{ type: 'kitchen', at: [0, 0], size: [3, 0.6, 2.2], upper: false, sink: false, hob: false, units }] }] };
      const r = await build(normalize(raw), { readFile: async () => { throw new Error('no'); }, now: new Date(0) });
      let z = -Infinity;
      const walk = (n: any) => {
        if (n.extras?.src === 'g.furniture[0]' && n.mesh) for (const g of n.mesh.groups.values()) for (let i = 0; i < g.pos.length; i += 3) if (Math.abs(g.pos[i] - x) < 0.25) z = Math.max(z, g.pos[i + 2]);
        (n.children ?? []).forEach(walk);
      };
      r.nodes.forEach(walk);
      return z;
    };
    // tall last in the list: at the -x end (the right seen from the front)
    expect(await top([0.6, 0.6, 0.6, 0.6, { w: 0.6, kind: 'tall' }], -1.3)).toBeCloseTo(2.2, 3);
    expect(await top([0.6, 0.6, 0.6, 0.6, { w: 0.6, kind: 'tall' }], 1.3)).toBeCloseTo(0.91, 3);
    expect(await top([0.6, 0.6, 0.6, 0.6, 0.6], -1.3)).toBeCloseTo(0.91, 3);
  });

  test('the plan draws the kinds; a run without them draws as before', () => {
    expect(kitchenPlanMarks(2.4, 0.6, 4)).toBeNull();
    expect(kitchenPlanMarks(2.4, 0.6, [0.6, 0.6])).toBeNull();
    const marks = kitchenPlanMarks(2.4, 0.6, [{ w: 0.8, kind: 'corner' }, { w: 0.6, kind: 'drawers' }, { w: 0.6, kind: 'tall' }])!;
    expect(marks).toContain('fill="#ece6da"');           // the tall unit
    expect(planItemSymbol('kitchen', 2.4, 0.6, { units: [{ w: 0.6, kind: 'tall' }] } as any)).toContain('#ece6da');
    expect(planItemSymbol('kitchen', 2.4, 0.6, { units: 4 } as any)).not.toContain('#ece6da');
  });
});

// #379: foundation.set (one undo step), slab thickness, raised perimeter-wall quantities, L-shaped footprints.
import { describe, expect, test } from 'bun:test';
import { applyCommands, stageCommands } from '../src/app/commands.ts';
import { Editor } from '../src/app/editor.ts';
import type { Viewport } from '../src/app/viewport.ts';
import { loadHouse } from '../src/core/index.ts';
import { analyseFoundation } from '../src/geom/foundation.ts';
import { foundationMesh } from '../src/geom/foundation-mesh.ts';
import { Materials } from '../src/geom/materials.ts';

// a fictional L-shaped house (10 × 8 box with a 5 × 4 corner missing) on ground rising 1 m across x (the floor stands 1 m over the ground at x = 0)
const HOUSE = `house: L house
site:
  grade: 0
  plot: [-5, -5, 20, 20]
  ground: grass
  terrain: {corners: [-1, 0, 0, -1], step: 1}
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [10, 0], outer: true}
      - {from: [10, 0], to: [10, 4], outer: true}
      - {from: [10, 4], to: [5, 4], outer: true}
      - {from: [5, 4], to: [5, 8], outer: true}
      - {from: [5, 8], to: [0, 8], outer: true}
      - {from: [0, 8], to: [0, 0], outer: true}
    rooms:
      - {key: all, name: All, rects: [[0, 0, 10, 4], [0, 4, 5, 8]]}
`;
const load = (t = HOUSE) => loadHouse(t).house;

describe('foundation.set', () => {
  test('sets, merges, removes and validates', () => {
    const r = stageCommands(HOUSE, [{ op: 'foundation.set', type: 'raised', slab: '20 cm', crawl: 0.5 } as any]);
    expect(r.document.raw().foundation).toEqual({ type: 'raised', slab: 0.2, crawl: 0.5 });
    const r2 = stageCommands(r.document.toString(), [{ op: 'foundation.set', wall: 0.25, crawl: null } as any]);
    expect(r2.document.raw().foundation).toEqual({ type: 'raised', slab: 0.2, wall: 0.25 });
    expect(load(r2.document.toString()).foundation).toMatchObject({ type: 'raised', slab: 0.2, wall: 0.25 });
    for (const bad of [{ type: 'bunker' }, { slab: 0 }, { slab: 3 }, { spacing: 0 }, { axis: 'z' }, { crawl: -1 }, { steps: [1] }, { foo: 1 }, {}])
      expect(() => stageCommands(HOUSE, [{ op: 'foundation.set', ...bad } as any])).toThrow();
    expect(() => stageCommands(HOUSE, [{ op: 'foundation.set', type: null } as any])).toThrow(/type cannot be removed/);
  });
  test('is one editor undo step', () => {
    const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}), getElementById: () => null } });
    try {
      const ed = new Editor({ el: { appendChild() {} }, clearModel() {}, reframe() {} } as unknown as Viewport);
      ed.drawSelection = ed.rebuild = () => {};
      ed.load(HOUSE, null);
      expect(ed.edit((d) => { applyCommands(d, [{ op: 'foundation.set', type: 'raised', slab: 0.2, wall: 0.25 } as any]); })).toBe(true);
      expect(ed.doc!.toString()).toContain('raised');
      ed.undo();
      expect(ed.doc!.toString()).toBe(HOUSE);
    } finally {
      if (prev) Object.defineProperty(globalThis, 'document', prev); else Reflect.deleteProperty(globalThis, 'document');
    }
  });
});

describe('quantities and the real outline', () => {
  test('an L-shaped footprint uses the outline, not its bounding box', () => {
    const r = analyseFoundation(load())!;
    expect(r.footprint.area).toBeLessThan(75);          // the 10×8 box (with its walls) is ~89; the L's outline has the notch out
    expect(r.footprint.area).toBeGreaterThan(60);
    expect(r.footprint.rect[2] - r.footprint.rect[0]).toBeCloseTo(10.3, 2);   // the box is wider than the L's top bar
    expect(r.quantities.slab.area).toBe(r.footprint.area);
    expect(r.quantities.slab.volume).toBeCloseTo(r.footprint.area * 0.15, 2);
  });
  test('slab thickness drives the volume and the mesh height', () => {
    const h = load(HOUSE.replace('[-1, 0, 0, -1]', '[0, 1, 1, 0]')); h.foundation = { type: 'slab' };   // ground at or above the floor: no wall stands free
    const a = analyseFoundation(h)!, m = new Materials();
    const ma = foundationMesh(h, m.get('concrete'))!;
    h.foundation = { type: 'slab', slab: 0.3 };
    const b = analyseFoundation(h)!, mb = foundationMesh(h, m.get('concrete'))!;
    expect(b.quantities.slab.volume).toBeCloseTo(2 * a.quantities.slab.volume, 1);
    const zs = (mesh: any) => { const v: number[] = []; for (const g of mesh.groups.values()) for (let i = 2; i < g.pos.length; i += 3) v.push(g.pos[i]); return v; };
    const depth = (mesh: any) => Math.max(...zs(mesh)) - Math.min(...zs(mesh));
    // the slab alone (no perimeter wall, ground is below the floor there): its height is the thickness
    expect(depth(ma)).toBeCloseTo(0.15, 3);
    expect(depth(mb)).toBeCloseTo(0.3, 3);
  });
  test('raised foundation: perimeter wall length × height × thickness, concrete m³; piers have none', () => {
    const h = load(); h.foundation = { type: 'raised', wall: 0.25 };
    const r = analyseFoundation(h)!;
    // the floor is at 0, the ground rises from -1 m to 0 across x: only the low (x≈0) side stands free
    expect(r.quantities.slab.volume).toBe(0);
    expect(r.quantities.wall.length).toBeGreaterThan(0);
    expect(r.quantities.wall.volume).toBeCloseTo(r.quantities.wall.length * r.quantities.wall.height * 0.25, 1);
    expect(r.quantities.concrete).toBe(r.quantities.wall.volume);
    h.foundation = { type: 'piers' };
    expect(analyseFoundation(h)!.quantities.concrete).toBe(0);
    // no foundation block: no mesh, nothing changes
    delete h.foundation;
    expect(foundationMesh(h, new Materials().get('concrete'))).toBeNull();
  });
});

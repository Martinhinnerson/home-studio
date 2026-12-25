// #552 · an overhead garage door is drawn in plan as a leaf line and the raised leaf's dashed track, not a hinged arc
import { expect, test } from 'bun:test';
import { normalize } from '../src/core/index.ts';
import { overheadDoorPlan, overheadDoorSvg } from '../src/geom/plan-walls.ts';
import { swingBounds } from '../src/export/drawing.ts';

const floor = (style: string) => normalize({ floors: [{ id: 'g', z: 0, walls: [
  { from: [0, 0], to: [6, 0], openings: [{ type: 'door', offset: 1.75, width: 2.5, style, door: { name: 'Garage door', opens: 'n' } }] },
], rooms: [] }] }).floors[0];

test('a sectional door is flagged overhead and gets a track on the inside, no arc', () => {
  const f = floor('sectional'), d = f.doors[0];
  expect(d.overhead).toBe(true);
  const p = overheadDoorPlan(d);
  expect(p.track[1][1]).toBeGreaterThan(0.5);          // on the opens (inside) side
  const svg = overheadDoorSvg(d);
  expect(svg).toContain('plan-door-overhead');
  expect(svg).toContain('stroke-dasharray');
  expect(svg).not.toMatch(/ A\d|NaN|undefined/);
  const b = swingBounds(f)!;
  expect(b[3]).toBeLessThan(3.1);                      // the track, not a 2.5 m arc sweep going further
});

test('a hinged door is not overhead', () => {
  expect(floor('panel').doors[0].overhead).toBeUndefined();
});

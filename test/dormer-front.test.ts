// #136: a dormer whose front stands on an outer wall of the floor under the roof is not hidden by that
// wall: the wall under the dormer's front stops at the slope, and the front (with its window) shows.
import { describe, expect, test } from 'bun:test';
import { buildModel, hitsAt } from './model-helpers.ts';
import { setNamesSayRole, showsWithFloor } from '../src/viewer/roles.ts';

describe('a dormer front on an outer wall', async () => {
  const b = await buildModel('dormer-front.yaml');
  const walls = b.nodes.filter((n) => n.name.startsWith('Wall') && !!n.mesh);
  const wallTop = (x: number, y: number) => Math.max(0, ...walls.flatMap((n) => hitsAt(n, x, y)));

  test('the wall under the dormer window stops at the slope, not at the dormer eaves', () => {
    expect(wallTop(5, 0.175)).toBeLessThan(1.1);          // under the window (sill 1.11)
    expect(wallTop(3.5, 0.175)).toBeLessThan(1.1);        // under the front beside it
  });
  test('the dormer front and window are there, standing on the wall', () => {
    const front = b.nodes.find((n) => n.name === 'Roof dormer 1 walls')!;
    expect(hitsAt(front, 3.5, 0.175).length).toBeGreaterThan(0);
    expect(hitsAt(b.get('Roof dormer 1 window'), 5, 0.175).length).toBeGreaterThan(0);
  });
  test('the wall beside the dormer is untouched', () => {
    expect(wallTop(1, 0.125)).toBeGreaterThan(0.8);
  });
});

// #680: the viewer's floor view with whole walls keeps the façade round the floor (gables up to the roof) but
// hid only the dormer's roof: its cheeks (façade) and window stood in the rooms as dark fins.
describe('a floor view hides the dormers with the roof', async () => {
  const b = await buildModel('dormer-front.yaml');
  const asLoaded = (n: { name: string; extras?: Record<string, unknown> }) => ({ name: n.name, userData: { ...n.extras } });
  test('every part of a dormer is marked dormer, and none stands round a floor view', () => {
    setNamesSayRole(false);
    const parts = b.nodes.filter((n) => n.name.startsWith('Roof dormer'));
    expect(parts.map((n) => n.name).sort()).toEqual(['Roof dormer 1', 'Roof dormer 1 walls', 'Roof dormer 1 window']);
    expect(parts.every((n) => n.extras?.dormer === 1)).toBe(true);
    expect(parts.filter((n) => showsWithFloor(asLoaded(n)))).toEqual([]);
  });
  test('the façade and windows of the floors still do; the roof does not', () => {
    const facade = b.nodes.filter((n) => n.extras?.role === 'facade' && !n.extras?.dormer);
    expect(facade.length).toBeGreaterThan(0);
    expect(facade.every((n) => showsWithFloor(asLoaded(n)))).toBe(true);
    expect(showsWithFloor(asLoaded(b.get('Roof')))).toBe(false);
    setNamesSayRole(true);
  });
});

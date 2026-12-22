// #136: a dormer whose front stands on an outer wall of the floor under the roof is not hidden by that
// wall: the wall under the dormer's front stops at the slope, and the front (with its window) shows.
import { describe, expect, test } from 'bun:test';
import { buildModel, hitsAt } from './model-helpers.ts';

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

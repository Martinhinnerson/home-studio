import { expect, test } from 'bun:test';
import { roomSummary } from '../src/app/room-list.ts';

test('room summary separates HA area from union area and respects reversed raw corners', () => {
  const room = { key: 'main_hall', area: 'hall', floor: null, rects: [[3,2,0,0],[1,1,4,3]] } as const;
  const raw = JSON.parse(JSON.stringify(room));
  expect(roomSummary(raw)).toEqual({ key: 'main_hall', name: 'Main hall', haArea: 'hall', measured: '10.00 m²', perimeter: '14.00 m', error: null });
  expect(raw).toEqual(room);
});

test('named outline wins over bounding rectangle', () => {
  const r = roomSummary({ name: 'Loft', points: [[0,0],[0,2],[3,0]], rects: [[0,0,3,2]] });
  expect(r.name).toBe('Loft');
  expect(r.measured).toBe('3.00 m²');
  expect(r.haArea).toBeNull();
});

test('invalid drafts remain identifiable for repair', () => {
  expect(roomSummary(null).error).toBeTruthy();
  const r = roomSummary({ key: 'broken', points: [[0,0],[2,2],[0,2],[2,0]] });
  expect(r.error).toContain('intersect');
  expect(r.key).toBe('broken');
  expect(r.measured).toBe('Check shape');
});

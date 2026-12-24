import { expect, test } from 'bun:test';
import { choiceForDate, seasonDate, seasonSpec } from '../src/app/render-season.ts';

test('a named season moves the date to its own day, unless the date is already in it', () => {
  expect(seasonDate('winter', '2026-06-20', 58)).toBe('2026-01-15');
  expect(seasonDate('summer', '2026-06-20', 58)).toBe('2026-06-20');
  expect(seasonDate('winter', '2026-06-20', -35)).toBe('2026-06-20');
  expect(seasonDate('date', '2026-06-20', 58)).toBe('2026-06-20');
  expect(seasonDate('off', '2026-06-20', 58)).toBe('2026-06-20');
});

test('a date picked in another season turns a named choice into "as the date"', () => {
  expect(choiceForDate('winter', '2026-12-20', 58)).toBe('winter');
  expect(choiceForDate('winter', '2026-06-01', 58)).toBe('date');
  expect(choiceForDate('off', '2026-06-01', 58)).toBe('off');
});

test('what the viewer is asked for', () => {
  const at = new Date(2026, 0, 15, 14);
  expect(seasonSpec('off', at)).toBeNull();
  expect(seasonSpec('date', at)).toEqual({ date: at });
  expect(seasonSpec('winter', at)).toEqual({ season: 'winter', date: at });
});

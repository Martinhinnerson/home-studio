import { expect, test } from 'bun:test';
import { nextSteps, fieldValue, listCommand, languageMessage } from '../src/app/panel-house.ts';
import { LANGUAGE_WARNING } from '../src/core/ops/settings.ts';

test('fieldValue: empty removes, numbers parse, unit text passes through', () => {
  expect(fieldValue('')).toBeNull();
  expect(fieldValue(' -0.8 ')).toBe(-0.8);
  expect(fieldValue('1.2 m')).toBe('1.2 m');
});

test('listCommand edits one coordinate and keeps the rest', () => {
  expect(listCommand('plot', [0, 0, 10, 8], 4, 2, '12')).toEqual({ op: 'site.set', plot: [0, 0, 12, 8] });
  expect(listCommand('center', undefined, 2, 1, '3')).toEqual({ op: 'site.set', center: [0, 3] });
  expect(listCommand('center', [1, 2], 2, 0, '')).toEqual({ op: 'site.set', center: null });
  expect(listCommand('center', undefined, 2, 0, '')).toBeNull();
});

test('the language prompt carries the ops warning', () => {
  expect(languageMessage('sv')).toContain(LANGUAGE_WARNING);
});

test('next steps name what a house still lacks (#572)', () => {
  expect(nextSteps({ floors: [{}] })).toEqual(['rooms', 'place']);
  expect(nextSteps({ floors: [{ rooms: [{}], walls: [{}] }] })).toEqual(['openings', 'furniture', 'place']);
  expect(nextSteps({ floors: [{ rooms: [{}], walls: [{ openings: [{}] }], furniture: [{}] }], site: { geo: { lat: 1, lon: 2 } } })).toEqual([]);
  // a flat is offered its building, which has the place on the map (#917)
  const flat = { above: 'closed', below: 'closed', rooms: [{}], walls: [{ openings: [{}] }], furniture: [{}] };
  expect(nextSteps({ floors: [flat] })).toEqual(['building']);
  expect(nextSteps({ floors: [flat], site: { within: {} } })).toEqual(['place']);
});

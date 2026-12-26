// #711: the editor said "Cottage 2 is 6.23 m above the ground level (-0.3 m) high, the most is 4 m."
import { expect, test } from 'bun:test';
import { words } from '../src/app/lang/sv.ts';
import { t } from '../src/app/i18n.ts';

test('a building over the height limit: the sentence reads as one, in English and Swedish', () => {
  const vars = { name: 'Cottage 2', height: t('{height} above the ground level ({level})', { height: '6.23 m', level: '-0.3 m' }), max: '4 m' };
  expect(t('{name} reaches {height}, the most is {max}.', vars)).toBe('Cottage 2 reaches 6.23 m above the ground level (-0.3 m), the most is 4 m.');
  expect(words['{name} reaches {height}, the most is {max}.']).toBe('{name} når {height}, högst {max} är tillåtet.');
  expect(words['W × D × H']).toBe('B × D × H');
});

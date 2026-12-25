// The inspector's sections (#216): their order, where a titled block goes, and what one field says for several things.
import { expect, test } from 'bun:test';
import { GROUP_ORDER, groupName, groupOfTitle } from '../src/app/panel-sections.ts';
import { sharedValue } from '../src/app/shared-value.ts';

test('the same five sections, in one order, with one name each', () => {
  expect(GROUP_ORDER.map(groupName)).toEqual(['Geometry', 'Appearance', 'Relationships', 'Home Assistant', 'Advanced']);
});

test('a titled block goes by its title, else it is geometry', () => {
  expect(['Home Assistant', 'Finish', 'Look', 'Covering', 'Doors & windows · 3', 'Size', 'Gates · 0'].map(groupOfTitle))
    .toEqual(['ha', 'appearance', 'appearance', 'appearance', 'relationships', 'geometry', 'geometry']);
});

test('one field over several things', () => {
  expect(sharedValue([2.4, 2.6])).toEqual({ set: 'all', mixed: true, value: 2.4 });
  expect(sharedValue([2.4, 2.4])).toEqual({ set: 'all', mixed: false, value: 2.4 });
  expect(sharedValue([undefined, 2.4])).toEqual({ set: 'some', mixed: true, value: undefined });
  expect(sharedValue([undefined, undefined])).toEqual({ set: 'none', mixed: false, value: undefined });
});

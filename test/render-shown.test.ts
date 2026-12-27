// #820: Render builds the alternative on show, or the house; the key never mixes the two up.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { HouseDocument } from '../src/app/document.ts';
import { rendered } from '../src/app/render-shown.ts';
import { buildId } from '../src/export/twin.ts';

const text = readFileSync(new URL('./fixtures/editor/house.yaml', import.meta.url), 'utf8');
const doc = HouseDocument.parse(text);

test('the house itself: its own text and house', () => {
  const r = rendered({ doc, shownAlternative: null })!;
  expect(r.alternative).toBeNull();
  expect(r.key).toBe(doc.toString());
  expect(buildId(r.house())).toBe(buildId(doc.house({ dir: '.' })));
  expect(rendered({ doc: null, shownAlternative: null })).toBeNull();
});

test('an alternative on show: its house, under a key of its own each time it is shown', () => {
  const other = HouseDocument.parse(text.replace(/^house: .*$/m, 'house: Other'));
  const house = other.house({ dir: '.' });
  const a = rendered({ doc, shownAlternative: { title: 'Dark', raw: other.raw(), house } })!;
  expect(a.alternative).toBe('Dark');
  expect(a.house()).toBe(house);
  expect(a.key).not.toBe(doc.toString());
  // the same one asked again: the same key; shown once more (a new house), another
  expect(rendered({ doc, shownAlternative: { title: 'Dark', raw: other.raw(), house } })!.key).toBe(a.key);
  const again = rendered({ doc, shownAlternative: { title: 'Dark', raw: other.raw(), house: other.house({ dir: '.' }) } })!;
  expect(again.key).not.toBe(a.key);
  // an alternative with the house's own text is still not the house
  const same = rendered({ doc, shownAlternative: { title: 'Same', raw: doc.raw(), house: doc.house({ dir: '.' }) } })!;
  expect(same.key).not.toBe(rendered({ doc, shownAlternative: null })!.key);
});

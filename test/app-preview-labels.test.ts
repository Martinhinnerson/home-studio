// #581: the names in the New house preview can be read.
import { expect, test } from 'bun:test';
import { tipParts } from '../src/app/display-tips.ts';
import { readableLabels } from '../src/app/preview-labels.ts';

const svg = '<svg viewBox="0 0 30 20" width="1000"><path stroke-width=".05"/><text font-size="0.4" stroke-width=".13">House</text></svg>';

test('a label in a small picture is enlarged to 11 px, and nothing else is', () => {
  const out = readableLabels(svg, 300, 300);                     // 10 px a metre: 0.4 m was 4 px
  expect(out).toContain('<text font-size="1.1" stroke-width="0.3575">');
  expect(out).toContain('<path stroke-width=".05"/>');
});

test('a label already large enough is left as it is', () => {
  expect(readableLabels(svg, 3000, 3000)).toBe(svg);
});

test('a display button tip has its name, keys and what it does', () => {
  expect(tipParts('Whole walls: full height instead of cut (H)', 'Whole walls')).toEqual({ name: 'Whole walls', keys: 'H', what: 'full height instead of cut' });
  expect(tipParts('Plan layers, labels and terrain', 'Plan layers, labels and terrain')).toEqual({ name: 'Plan layers, labels and terrain', keys: '', what: '' });
  expect(tipParts('Camera back: the previous view (⇧,)', 'Camera back')).toEqual({ name: 'Camera back', keys: '⇧,', what: 'the previous view' });
});

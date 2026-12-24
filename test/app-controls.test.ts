// #207: the pure parts of the shared controls and the theme choice.
import { expect, test } from 'bun:test';
import { MIXED, editRefusal, fieldState, filterItems, itemText, itemValue, readNumber } from '../src/app/controls.ts';
import { readThickness } from '../src/app/panel-buildup.ts';
import { resolveTheme, themeChoice } from '../src/app/theme.ts';

test('a mixed or absent value is an empty field with a placeholder', () => {
  expect(fieldState(MIXED, '2.5')).toEqual({ text: '', placeholder: 'Mixed', state: 'mixed' });
  expect(fieldState(undefined, '2.5')).toEqual({ text: '', placeholder: '2.5', state: 'absent' });
  expect(fieldState(0, '2.5')).toEqual({ text: '0', placeholder: '2.5', state: 'set' });
});

test('readNumber: units, decimal comma, empty, limits', () => {
  expect(readNumber('90 cm', { unit: 'm' })).toEqual({ ok: true, value: 0.9 });
  expect(readNumber('-0,8', { unit: 'm' })).toEqual({ ok: true, value: -0.8 });
  expect(readNumber('59,3°', { unit: '°' })).toEqual({ ok: true, value: 59.3 });
  expect(readNumber('  ', { unit: 'm' })).toEqual({ ok: true, value: null });
  expect(readNumber('', { required: true }).ok).toBe(false);
  expect(readNumber('wide', { unit: 'm' }).ok).toBe(false);
  expect(readNumber('12 m', { unit: '°' }).ok).toBe(false);
  expect(readNumber('0.1', { min: 0.2 })).toEqual({ ok: false, message: 'At least 0.2' });
  expect(readNumber('91', { unit: '°', max: 90 })).toEqual({ ok: false, message: 'At most 90°' });
});

test('editRefusal: a confirmed measurement puts the old value back, other refusals keep what was typed', () => {
  expect(editRefusal({ refusal: 'x' }, true)).toBeUndefined();
  expect(editRefusal({ refusal: 'Too thick' }, false)).toBe('Too thick');
  expect(editRefusal({ refusal: 'Wall w1 length is confirmed (4.20 m); unlock to change. Confirmed measurements would change: w1:length 4.20 m → 5.00 m.' }, false))
    .toEqual({ message: 'Wall w1 length is confirmed (4.20 m); unlock to change', revert: true });
});

test('readNumber: a coordinate may be over 50 m', () => {
  expect(readNumber('62', { unit: 'm' }).ok).toBe(false);
  expect(readNumber('62', { unit: 'm', ambiguousAbove: 1000 })).toEqual({ ok: true, value: 62 });
});

test('filterItems: every word, starts-with first', () => {
  const items = ['oak', 'white_oak', 'brick'].map((v) => ({ value: v, label: v }));
  expect(filterItems(items, 'oak').map((i) => i.value)).toEqual(['oak', 'white_oak']);
  expect(filterItems(items, 'white oak').map((i) => i.value)).toEqual(['white_oak']);
  expect(filterItems(items, 'zinc')).toEqual([]);
  expect(filterItems(items, ' ')).toHaveLength(3);
});

test('readThickness keeps the ways of writing a layer', () => {
  for (const [t, m] of [['5 cm', 0.05], ['50 mm', 0.05], ['5', 0.05], ['0,05', 0.05], ['0.2 m', 0.2]] as const)
    expect(readThickness(t)).toEqual({ ok: true, value: m });
  for (const t of ['', '0', 'thick', '-5 cm']) expect(readThickness(t).ok).toBe(false);
});

test('the theme follows the system unless one is chosen', () => {
  expect(resolveTheme(themeChoice(null), true)).toBe('dark');
  expect(resolveTheme(themeChoice('nonsense'), false)).toBe('light');
  expect(resolveTheme(themeChoice('light'), true)).toBe('light');
  expect(resolveTheme(themeChoice('dark'), false)).toBe('dark');
});

test('a named field shows labels and commits values (#417)', () => {
  const items = [
    { value: 'wood_floor', label: 'Wood floor' }, { value: 'oak', label: 'Oak' }, { value: 'oak_2', label: 'oak' },
    { value: 'mine', label: 'Oak_2' },
  ];
  expect(itemText(items, 'wood_floor')).toBe('Wood floor');
  expect(itemText(items, '#336699')).toBe('#336699');
  expect(itemText(items, '')).toBe('');
  // a shared name, or a name that is another's key, says which one it is
  expect(items.slice(1).map((i) => itemText(items, i.value))).toEqual(['Oak (oak)', 'oak (oak_2)', 'Oak_2 (mine)']);
  for (const i of items) expect(itemValue(items, itemText(items, i.value))).toBe(i.value);
  expect(itemValue(items, 'WOOD FLOOR')).toBe('wood_floor');
  expect(itemValue(items, 'wood_floor')).toBe('wood_floor');
  expect(itemValue(items, 'nope')).toBe('nope');
});

// Customizable shortcuts (#349): what a press is, what is refused, who has a combination and what is kept.
import { expect, test } from 'bun:test';
import { assign, claimed, comboFrom, effective, forId, matches, owners, parts, readKeys, refusal, reserved, reset, same, takers, writeKeys, type Combo, type Press } from '../src/app/keymap.ts';
import { DEFAULT_KEYS as D, shortcutFor } from '../src/app/shortcuts.ts';

const press = (key: string, code = '', mods: Partial<Press> = {}): Press => ({ key, code, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...mods });
const combo = (key: string, code = '', mods: Partial<Press> = {}) => comboFrom(press(key, code, mods))!;

test('a press becomes a combination: letters with their Shift, symbols as typed, Alt and AltGr', () => {
  expect(combo('j', 'KeyJ')).toEqual({ key: 'j', shift: false, at: 'KeyJ' });
  expect(combo('J', 'KeyJ', { shiftKey: true })).toEqual({ key: 'j', shift: true, at: 'KeyJ' });
  expect(combo('ö', 'Semicolon')).toEqual({ key: 'ö', shift: false, at: 'Semicolon' });
  expect(combo('?', 'Minus', { shiftKey: true })).toEqual({ key: '?', at: 'Minus' });
  expect(combo(';', 'Comma', { shiftKey: true })).toEqual({ code: 'Comma', shift: true });
  expect(combo('√', 'KeyV', { altKey: true })).toEqual({ key: 'v', shift: false, alt: true, at: 'KeyV' });
  expect(combo('e', 'KeyE', { metaKey: true, shiftKey: true })).toEqual({ key: 'e', shift: true, mod: true, at: 'KeyE' });
  const altGr = { ...press('[', 'Digit8', { ctrlKey: true, altKey: true }), getModifierState: (k: string) => k === 'AltGraph' };
  expect(comboFrom(altGr)).toEqual({ key: '[', at: 'Digit8' });
  expect(comboFrom(press('Shift', 'ShiftLeft', { shiftKey: true }))).toBeNull();
  expect(matches(combo('j', 'KeyJ'), press('J', 'KeyJ', { shiftKey: true }))).toBe(false);
  expect(matches(combo('j', 'KeyJ'), press('j', 'KeyJ', { ctrlKey: true }))).toBe(false);
});

test('keys the browser, the editor or basic use need are refused with a reason', () => {
  for (const [key, code, mods] of [
    ['Escape', 'Escape', {}], ['Enter', 'Enter', {}], ['Tab', 'Tab', {}], [' ', 'Space', {}], [' ', 'Space', { ctrlKey: true }],
    ['ArrowLeft', 'ArrowLeft', {}], ['ArrowUp', 'ArrowUp', { altKey: true }], ['Delete', 'Delete', {}], ['Backspace', 'Backspace', {}],
    ['F5', 'F5', {}], ['F11', 'F11', {}], ['F4', 'F4', { altKey: true }], ['Dead', 'BracketRight', {}], ['CapsLock', 'CapsLock', {}],
    ...['w', 't', 'n', 'q', 'l', 'r', 'c', 'v', 'x', 'z', 'a', 's', 'o', 'k', '1', '-'].map((k) => [k, '', { ctrlKey: true }] as [string, string, Partial<Press>]),
    ['Z', 'KeyZ', { metaKey: true, shiftKey: true }], ['w', 'KeyW', {}], ['W', 'KeyW', { shiftKey: true }], ['q', 'KeyQ', {}], ['r', 'KeyR', {}],
  ] as [string, string, Partial<Press>][]) expect([key, mods, reserved(combo(key, code, mods))]).toEqual([key, mods, expect.any(String)]);
  for (const [key, mods] of [['j', {}], ['x', {}], ['5', {}], ['F2', {}], ['Insert', {}], ['e', { ctrlKey: true, shiftKey: true }], ['v', { altKey: true }], ['y', { shiftKey: true }]] as [string, Partial<Press>][]) {
    expect([key, reserved(combo(key, '', mods))]).toEqual([key, null]);
  }
  // nothing in the table is something that could not have been chosen
  for (const list of Object.values(D)) for (const c of list) expect([c, reserved(c)]).toEqual([c, null]);
});

test('a key with another meaning somewhere is said, and X-ray, which is held and comes first, cannot have it', () => {
  for (const k of ['x', 'y', 'j', 'z', '4', ',']) expect(claimed(combo(k))).toBeString();
  expect(claimed(combo('n'))).toBeNull();
  expect(refusal('tool:walls', combo('x'))).toBeNull();
  expect(refusal('xray', combo('x'))).toBeString();
  expect(refusal('xray', combo('e', '', { ctrlKey: true, shiftKey: true }))).toBeString();
  expect(refusal('xray', combo('n', 'KeyN'))).toBeNull();
});

test('conflicts: moving a key leaves the other without one; a second key of theirs just goes', () => {
  expect(owners(D, {}, combo('l', 'KeyL'), 'tool:roof')).toEqual(['tool:walls']);
  const moved = assign(D, {}, 'tool:roof', combo('l', 'KeyL'));
  expect(effective(D, moved, 'tool:walls')).toEqual([]);
  expect(effective(D, moved, 'tool:roof')[0]).toMatchObject({ key: 'l' });
  // M is Select's old second key: taking it leaves V alone
  const m = assign(D, {}, 'tool:walls', combo('m', 'KeyM'));
  expect(effective(D, m, 'tool:select')).toEqual([{ key: 'v' }]);
  expect(m).not.toHaveProperty('tool:select');
  // Shift + a letter is not the plain letter, except where the table takes either
  expect(owners(D, {}, combo('F', 'KeyF', { shiftKey: true }), 'whole')).toEqual(['fit-selection']);
  expect(owners(D, {}, combo('O', 'KeyO', { shiftKey: true }), 'whole')).toEqual([]);
  // by place: Shift + comma is camera back on every layout
  expect(owners(D, {}, combo(';', 'Comma', { shiftKey: true }), 'whole')).toEqual(['view-back']);
  expect(owners(D, {}, combo(',', 'Comma'), 'whole')).toEqual(['look:back']);
  // the key left of 1 is X-ray's, whatever it types
  expect(owners(D, {}, combo('§', 'IntlBackslash'), 'whole')).toEqual(['xray']);
  // the same key again is no change
  expect(assign(D, {}, 'tool:walls', combo('l', 'KeyL'))).toEqual({});
});

test('X-ray goes by place without Shift, and meets a letter typed there', () => {
  const own = assign(D, {}, 'xray', forId('xray', combo('n', 'KeyN')));
  expect(own.xray).toEqual({ code: 'KeyN', key: 'n', shift: false });
  expect(own.task).toBeNull();                                        // N was "add a task"
  expect(effective(D, own, 'xray')).toHaveLength(1);
  expect(owners(D, own, combo('n', 'KeyN'), 'whole')).toEqual(['xray']);
  expect(owners(D, own, combo('N', 'KeyN', { shiftKey: true }), 'whole')).toEqual([]);
});

test('reset gives the usual key back, taking it from whoever has it', () => {
  const own = assign(D, assign(D, {}, 'tool:walls', null), 'tool:roof', combo('l', 'KeyL'));
  expect(takers(D, own, 'tool:walls')).toEqual(['tool:roof']);
  const back = reset(D, own, 'tool:walls');
  expect(back).toEqual({ 'tool:roof': null });
  expect(effective(D, back, 'tool:walls')).toEqual(D['tool:walls']!);
});

test('the stored value is read safely', () => {
  for (const raw of [null, '', '{', '7', 'null', '[]', '{"keys":7}', '{"keys":[1]}', '{"old":{"tool:walls":"j"}}']) expect(readKeys(D, raw)).toEqual({});
  const raw = JSON.stringify({ keys: {
    'tool:walls': { key: 'j', shift: false }, 'tool:roof': null, gone: { key: 'n' }, __proto__x: { key: 'n' },
    'tool:rooms': 'n', 'tool:stairs': { key: 'Escape' }, 'tool:paint': { key: 'w', mod: true }, 'tool:measure': { key: 7 },
    'tool:devices': { key: 'j', shift: false }, fit: { key: 'n', shift: 'yes' },
  } });
  expect(readKeys(D, raw)).toEqual({ 'tool:walls': { key: 'j', shift: false }, 'tool:roof': null, fit: { key: 'n' } });
  const own = assign(D, {}, 'tool:walls', combo('n', 'KeyN'));
  expect(readKeys(D, writeKeys(own))).toEqual(own);
});

test('a choice wins over a default another shortcut has, as after an update', () => {
  expect(effective(D, { whole: { key: 'l', shift: false } }, 'tool:walls')).toEqual([]);
});

test('keys are written for the computer', () => {
  const c: Combo = { key: 'e', mod: true, shift: true, alt: true };
  expect(parts(c, true)).toEqual(['⌘', '⌥', '⇧', 'E']);
  expect(parts(c, false)).toEqual(['Ctrl', 'Alt', 'Shift', 'E']);
  expect(parts({ code: 'Comma', shift: true }, false)).toEqual(['Shift', ',']);
  expect(same({ key: '-' }, { key: '-' })).toBe(true);
});

test('the table still runs its keys', () => {
  const run = (key: string, code = '', mods: Partial<Press> = {}) => shortcutFor(press(key, code, mods) as KeyboardEvent)?.id;
  expect(run('v')).toBe('tool:select');
  expect(run('m')).toBe('tool:select');
  expect(run('l')).toBe('tool:walls');
  expect(run('L', 'KeyL', { shiftKey: true })).toBe('sel:lock');
  expect(run('O', 'KeyO', { shiftKey: true })).toBe('tool:openings');
  expect(run(';', 'Comma', { shiftKey: true })).toBe('view-back');
  expect(run(',', 'Comma')).toBe('look:back');
  expect(run('=')).toBe('zoom-in');
  expect(run('?', '', { shiftKey: true })).toBe('help');
  expect(run('l', '', { ctrlKey: true })).toBeUndefined();
  expect(run('§', 'IntlBackslash')).toBeUndefined();                   // held: xray-ui.ts
});

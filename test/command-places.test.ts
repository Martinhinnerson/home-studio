// Where commands live and how the empty Search box groups them (#752), and when a command is taken elsewhere (#751).
import { expect, test } from 'bun:test';
import { away, interrupts, missingFor } from '../src/app/command-go.ts';
import { byKind, KINDS, placeOf } from '../src/app/command-places.ts';
import { SECTIONS } from '../src/app/command-panels.ts';
import { WORDS } from '../src/app/command-list.ts';

const at = (id: string, group = '') => placeOf({ id, group });

test('a row says where the thing is today; the id wins over the part before its colon, and that over the group', () => {
  expect(at('tool:walls', 'Tools')).toEqual({ kind: 'draw', home: 'Tools' });
  expect(at('light-levels', 'View')).toEqual({ kind: 'study', home: 'Studies' });
  expect(at('export-drawing', 'File')).toEqual({ kind: 'file', home: 'File ▸ Export' });
  expect(at('label:room-labels', 'Layers')).toEqual({ kind: 'see', home: 'Show ▸ Layers' });
  expect(at('label:terrain-runoff', 'View')).toEqual({ kind: 'study', home: 'Studies' });
  expect(at('whole', 'View')).toEqual({ kind: 'see', home: 'Show' });
  for (const id of ['realistic', 'around-ground:osm', 'map', 'xray', 'grid', 'drawing', 'sun-date', 'walls-hidden']) expect([id, at(id, 'View').home]).toEqual([id, 'Show']);
  expect(at('walk', 'View').home).toBe('Right edge of the drawing');
});

test('a new command without a line in the table still has a place, from its group', () => {
  expect(at('something-new', 'House')).toEqual({ kind: 'house', home: 'House tab' });
  expect(at('something-new', 'no such group')).toEqual({ kind: 'house', home: 'Several places' });
});

test('every command is in exactly one kind', () => {
  const list = Object.keys(WORDS).map((id) => ({ id, group: 'View' })), kinds = byKind(list);
  expect(kinds.reduce((n, k) => n + k.items.length, 0)).toBe(list.length);
  expect(kinds.map((k) => k.kind)).toEqual(Object.keys(KINDS) as (keyof typeof KINDS)[]);
  expect(byKind([list[0]!])).toHaveLength(1);
});

test('the sections of the House tab have names to search by', () => {
  expect(SECTIONS.filter((s) => !WORDS[s.id]).map((s) => s.id)).toEqual([]);
  expect(new Set(SECTIONS.map((s) => s.id)).size).toBe(SECTIONS.length);
});

test('what moved out of the House tab says where it is now (#868)', () => {
  for (const id of ['collections', 'circuits', 'inventory', 'ground-points']) expect([id, at(id, 'House').home]).toEqual([id, 'Contents']);
  for (const id of ['check-house', 'menu-quantities', 'menu-renovation', 'shopping-list']) expect([id, at(id, 'House').home]).toEqual([id, 'Studies']);
  expect(at('design-rules', 'House').home).toBe('House settings ▸ Rules and limits');
});

test('what is missing on screen for a command', () => {
  const plan = { site: false, roof: false, mode: 'plan', drawing: true }, site3d = { site: true, roof: false, mode: 'floor', drawing: true };
  expect(missingFor(plan, { level: 'floor', view: 'plan', drawn: true })).toEqual({});
  expect(missingFor(site3d, { level: 'floor', view: 'plan' })).toEqual({ level: 'floor', view: 'plan' });
  expect(missingFor(plan, { level: 'site' })).toEqual({ level: 'site' });
  expect(missingFor({ ...plan, roof: true }, { level: 'floor' })).toEqual({ level: 'floor' });
  expect(missingFor({ ...plan, drawing: false }, { drawn: true })).toEqual({ drawn: true });
  expect(away(plan, {})).toBe(false);
});

test('while something is drawn only what changes the look around it runs', () => {
  for (const id of ['zoom-in', 'fit', 'grid', 'whole', 'snap:0.1', 'theme:dark', 'help']) expect([id, interrupts(id)]).toEqual([id, false]);
  for (const id of ['tool:walls', 'view:plan', 'floor:upper', 'site', 'open', 'undo', 'language:sv', 'units:cm', 'a-new-one']) expect([id, interrupts(id)]).toEqual([id, true]);
});

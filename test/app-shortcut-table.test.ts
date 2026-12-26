// #575: one spelling for shortcuts, and one table for the `?` sheet and the tool buttons.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { claimed, reserved, same, writeKeysFor } from '../src/app/keymap.ts';
import { DEFAULT_KEYS, SHORTCUTS } from '../src/app/shortcuts.ts';

const html = readFileSync(join(import.meta.dir, '../src/app/index.html'), 'utf8');
const rail = html.slice(html.indexOf('<nav id="tools"'), html.indexOf('</nav>'));
/** The site level's tools have no key and no row. */
const SITE = ['building', 'paths', 'areas', 'fences', 'planting', 'terrain', 'parcel'];
const tools = [...rail.matchAll(/data-tool="([^"]+)"/g)].map((m) => m[1]!);
const entryOf = (tool: string) => SHORTCUTS.filter((s) => s.label && (s.id === 'tool:' + tool || s.id === tool));

test('a shortcut is written one way for the platform', () => {
  expect(writeKeysFor('Mod+S', true)).toBe('⌘S');
  expect(writeKeysFor('Mod+Shift+Z', true)).toBe('⇧⌘Z');
  expect(writeKeysFor('Mod+Alt+Shift+E', true)).toBe('⌥⇧⌘E');
  expect(writeKeysFor('Mod+S', false)).toBe('Ctrl+S');
  expect(writeKeysFor('Mod+Shift+Z', false)).toBe('Ctrl+Shift+Z');
  expect(writeKeysFor('Shift+F', false)).toBe('Shift+F');
  expect(writeKeysFor('+', true)).toBe('+');
});

test('every tool button has exactly one row in the sheet, and writes no key of its own', () => {
  expect(tools.length).toBeGreaterThan(10);
  for (const tool of tools.filter((x) => !SITE.includes(x))) expect([tool, entryOf(tool).length]).toEqual([tool, 1]);
  expect(rail).not.toMatch(/class="k"|<kbd/);                                  // key-labels.ts writes them from the table
  const MODES = ['railings'];      // #762: a mode in the Walls and Fences & hedges options, no rail button of its own
  for (const s of SHORTCUTS.filter((x) => x.id.startsWith('tool:') && !MODES.includes(x.id.slice(5)))) expect(tools).toContain(s.id.slice(5));
});

test('the table writes no platform of its own', () => {
  const source = readFileSync(join(import.meta.dir, '../src/app/shortcuts.ts'), 'utf8');
  const table = source.slice(source.indexOf('export const SHORTCUTS'), source.indexOf('const TOOL_NAMES'));
  expect(table).not.toMatch(/Ctrl|⌘|⇧|\] \[Shift\]/);
});

test('no two shortcuts share a key, and no tool has a key that something else takes first', () => {
  const all = Object.entries(DEFAULT_KEYS).flatMap(([id, combos]) => combos.map((c) => ({ id, c })));
  const doubles = all.flatMap((a, i) => all.slice(i + 1).filter((b) => b.id !== a.id && same(a.c, b.c)).map((b) => `${a.id} and ${b.id}`));
  expect(doubles).toEqual([]);
  for (const { id, c } of all.filter((x) => x.id.startsWith('tool:'))) expect([id, reserved(c), claimed(c)]).toEqual([id, null, null]);
});

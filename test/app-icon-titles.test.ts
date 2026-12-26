import { test, expect } from 'bun:test';
import { join } from 'node:path';

// Every icon-only button in the editor's toolbar and viewer controls must say what it does on hover (title).
// Parsed from index.html, where those controls are static. The tool buttons (data-tool) and the File menu items
// (role=menuitem) show their words at normal widths, so they are left out.
const html = await Bun.file(join(import.meta.dir, '../src/app/index.html')).text();

const buttons = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map(([, attrs, inner]) => ({
  attrs,
  inner,
  attr: (name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1] ?? '',
}));

// Icon-only: has an icon and no visible words. Text inside .txt (hidden by CSS in the display stack) and .k (key hints) does not count.
const iconOnly = buttons.filter((b) => {
  if (!b.inner.includes('<svg') || b.attr('data-tool') !== '' || b.attr('role') === 'menuitem') return false;
  const words = b.inner.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<span class="(txt|k)">[\s\S]*?<\/span>/g, '').replace(/<[^>]+>/g, '').trim();
  return words === '';
});

test('the parser finds the icon-only toolbar and viewer buttons', () => {
  const ids = iconOnly.map((b) => b.attr('id') || b.attr('data-view') || b.attr('data-tool'));
  expect(ids).toEqual(expect.arrayContaining(['undo', 'redo', 'help-button', 'camera-back', 'camera-forward', 'zoom-in', 'zoom-out', 'frame']));
});

test('every icon-only toolbar and viewer button has a non-empty title', () => {
  const missing = iconOnly
    .filter((b) => !b.attr('title').trim())
    .map((b) => b.attr('id') || b.attr('data-view') || b.attr('data-tool') || b.attrs.trim());
  expect(missing).toEqual([]);
});

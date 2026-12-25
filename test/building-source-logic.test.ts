// #641: the editor's side of a building linked to its file: reading the file through the house's reader, and the
// dialog's words for building.refresh's change.
import { expect, test } from 'bun:test';
import { readSource, refreshSummary } from '../src/app/building-source-logic.ts';
import { textHash } from '../src/core/ops/building-import.ts';

test('the file is current, changed, or unreadable (no reader, missing, not a house file)', async () => {
  const files: Record<string, string> = { 'parts/c.yaml': 'house: C\nfloors: []\n' };
  const read = async (p: string) => { if (!(p in files)) throw new Error('missing'); return new TextEncoder().encode(files[p]); };
  const link = { file: 'parts/c.yaml', hash: textHash(files['parts/c.yaml']!), ids: {} };
  expect((await readSource(read, link)).state).toBe('current');
  files['parts/c.yaml'] += '# changed\n';
  const s = await readSource(read, link);
  expect(s.state).toBe('changed');
  expect(s.state === 'changed' && s.text).toContain('# changed');
  expect((await readSource(undefined, link)).state).toBe('unreadable');
  expect((await readSource(read, { ...link, file: 'other.yaml' })).state).toBe('unreadable');
  expect((await readSource(read, { ...link, file: 'secret.txt' })).state).toBe('unreadable');
});

test('the summary names what comes, what goes, the conflicts and what is overwritten', () => {
  const lines = refreshSummary({ added: ['guest/rooms/nook'], removed: [], changed: ['guest/floor'], conflicts: [{ id: 'w1', quantity: 'length', here: '2.9 m', file: '2.2 m' }, { id: 'w2', removed_in_file: true }], overwritten: ['guest/rooms/kitchen'] });
  expect(lines.join('\n')).toContain('nook');
  expect(lines.join('\n')).toContain('guest');
  expect(lines.some((l) => l.includes('w1') && l.includes('2.9 m') && l.includes('2.2 m'))).toBe(true);
  expect(lines.some((l) => l.includes('w2') && l.includes('no longer'))).toBe(true);
  expect(lines.some((l) => l.includes('kitchen'))).toBe(true);
  expect(refreshSummary({ added: [], removed: [], changed: [], warning: 'x' }).length).toBe(2);
});

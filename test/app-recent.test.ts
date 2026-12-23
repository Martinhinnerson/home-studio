// #398: which draft is offered for an opened house, the recent list's order and limit, the browser's manifest
// reading, the camera's key.
import { expect, test } from 'bun:test';
import { baseHash, draftFor } from '../src/app/draft-match.ts';
import { DraftQueue, type Autosave } from '../src/app/files.ts';
import { readProjectManifest } from '../src/app/project-manifest.ts';
import { RECENT_MAX, recentAfter } from '../src/app/recent.ts';
import { cameraKey } from '../src/app/views-memory.ts';

const file = 'house: A\n', edited = 'house: B\n';
const draft = (over: Partial<Autosave> = {}): Autosave => ({ id: 'd', text: edited, name: 'house.yaml', label: 'x', time: 1, base: baseHash(file), ...over });
const project = { id: 'p1', house: 'house.yaml' };

test('a draft is offered only when it started from the opened text', () => {
  const opened = { text: file, name: 'house.yaml' };
  expect(draftFor([draft()], opened)?.id).toBe('d');
  expect(draftFor([draft({ base: baseHash('house: older\n') })], opened)).toBeNull();
  expect(draftFor([draft({ base: undefined })], opened)).toBeNull();          // a version 1 draft
  expect(draftFor([draft({ name: 'other.yaml' })], opened)).toBeNull();
  expect(draftFor([draft({ text: file })], opened)).toBeNull();               // nothing to restore
  expect(draftFor([draft(), draft({ id: 'new', time: 2 })], opened)?.id).toBe('new');
});

test('the project id finds candidates, the base decides', () => {
  const opened = { text: file, name: 'house.yaml', project };
  const mine = draft({ projectId: 'p1', house: 'house.yaml' });
  expect(draftFor([mine], opened)?.id).toBe('d');
  expect(draftFor([{ ...mine, base: baseHash('other') }], opened)).toBeNull();
  expect(draftFor([{ ...mine, projectId: 'p2' }], opened)).toBeNull();
  expect(draftFor([{ ...mine, house: 'annex.yaml' }], opened)).toBeNull();
  expect(draftFor([draft()], opened)).toBeNull();                             // a loose house's draft
  expect(draftFor([mine], { text: file, name: 'house.yaml' })).toBeNull();
});

test('a draft keeps the project, the house path and the base', async () => {
  const saved: Autosave[] = [];
  const queue = new DraftQueue({ async write(a) { saved.push(a); }, async clear() {} });
  queue.open();
  queue.update(edited, { name: 'house.yaml', label: 'Villa', readFile: async () => new Uint8Array(), project: { id: 'p1', name: 'Villa', house: 'sub/house.yaml' } }, 'b1');
  await queue.flush();
  expect(saved[0]).toMatchObject({ projectId: 'p1', house: 'sub/house.yaml', base: 'b1' });
});

test('the recent list: newest first, at most ten, one entry per place', () => {
  const list = Array.from({ length: RECENT_MAX }, (_, i) => ({ id: `e${i}`, opened: i }));
  const added = recentAfter(list, { id: 'new', opened: 100 }, new Set());
  expect(added.keep.map((e) => e.id).slice(0, 3)).toEqual(['new', 'e9', 'e8']);
  expect(added.keep.length).toBe(RECENT_MAX);
  expect(added.drop).toEqual(['e0']);
  const again = recentAfter(list, { id: 'new', opened: 100 }, new Set(['e4']));
  expect(again.drop).toEqual(['e4']);
  expect(again.keep.length).toBe(RECENT_MAX);
});

test('project.yaml in the browser: read, not a project, broken, newer', () => {
  const ok = 'format: home-studio-project\nversion: 1\nid: abc\n';
  expect(readProjectManifest(ok, 'Villa.hstudio')).toEqual({ id: 'abc', name: 'Villa', house: 'house.yaml' });
  expect(readProjectManifest(ok + 'name: Stugan\nhouse: a/h.yml\n', 'x')).toEqual({ id: 'abc', name: 'Stugan', house: 'a/h.yml' });
  expect(readProjectManifest('name: some other tool\n', 'x')).toBeNull();
  expect(readProjectManifest(': : [', 'x')).toBeNull();
  expect(() => readProjectManifest('format: home-studio-project\n: [', 'x')).toThrow(/cannot be read/);
  expect(() => readProjectManifest('format: home-studio-project\nversion: 9\nid: a\n', 'x')).toThrow(/newer Home Studio/);
  expect(() => readProjectManifest('format: home-studio-project\nversion: 1\n', 'x')).toThrow(/id is missing/);
  for (const house of ['../h.yaml', 'private/h.yaml', 'History/h.yaml', 'h.txt']) {
    expect(() => readProjectManifest(`${ok}house: ${house}\n`, 'x')).toThrow(/house file/);
  }
});

test('the camera is kept per project id, else as before', () => {
  expect(cameraKey({ name: 'house.yaml', project: { id: 'abc' } }, 'Villa')).toBe('home-studio:camera:project:abc');
  expect(cameraKey({ name: 'house.yaml' }, 'Villa')).toBe('home-studio:camera:house.yaml:Villa');
  expect(cameraKey({ example: 'small', name: 'house.yaml' }, 'Villa')).toBe('home-studio:camera:example:small');
});

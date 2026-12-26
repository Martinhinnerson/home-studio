// #714: houses kept in the browser. The store's rules on a memory backend (the browser's own is covered by the
// kept-houses browser suite), what is gathered with a house, and whose drafts are whose.
import { expect, test } from 'bun:test';
import { baseHash, draftFor } from '../src/app/draft-match.ts';
import { DraftQueue, type Autosave, type Source } from '../src/app/files.ts';
import { copyName, filesOf, sourceOf } from '../src/app/kept.ts';
import { KeptConflict, keptStore, type KeptBackend, type KeptHouse } from '../src/app/kept-db.ts';

function memory(): KeptBackend {
  const map = new Map<string, KeptHouse>();
  return {
    all: async () => [...map.values()],
    get: async (id) => map.get(id),
    change: async (id, fn) => { const next = fn(map.get(id)); if (next) map.set(id, next); else map.delete(id); },
  };
}
const house = (over: Partial<KeptHouse> = {}): KeptHouse => ({ id: 'a', name: 'Home', file: 'house.yaml', text: 'house: Home\n', saved: 1, ...over });

test('saving again updates the same house; two houses with one name stay two', async () => {
  const store = keptStore(memory());
  await store.write(house());
  await store.write(house({ text: 'house: Home\n# more\n', saved: 2 }), baseHash('house: Home\n'));
  await store.write(house({ id: 'b', saved: 3 }));
  expect((await store.list()).map((h) => [h.id, h.name, h.saved])).toEqual([['b', 'Home', 3], ['a', 'Home', 2]]);
});

test('a newer save from another tab is never written over', async () => {
  const store = keptStore(memory());
  await store.write(house({ text: 'theirs\n' }));
  const stale = house({ text: 'mine\n' });
  await expect(store.write(stale, baseHash('older\n'))).rejects.toBeInstanceOf(KeptConflict);
  await expect(store.write(stale)).rejects.toBeInstanceOf(KeptConflict);
  expect((await store.get('a'))!.text).toBe('theirs\n');
  await store.write(stale, baseHash('theirs\n'));                    // the person chose to overwrite
  expect((await store.get('a'))!.text).toBe('mine\n');
});

test('a downloaded copy counts only for the text that was downloaded', async () => {
  const store = keptStore(memory());
  await store.write(house());
  await store.copied('a', 'something else', 5);
  expect((await store.get('a'))!.downloaded).toBeUndefined();
  await store.copied('a', 'house: Home\n', 5);
  expect((await store.get('a'))!.downloaded).toBe(5);
  await store.write(house({ saved: 6 }));                            // the same text again: the copy is still good
  expect((await store.get('a'))!.downloaded).toBe(5);
  await store.write(house({ text: 'changed\n' }), baseHash('house: Home\n'));
  expect((await store.get('a'))!.downloaded).toBeUndefined();
  await store.copied('gone', 'x');
  await store.remove('a');
  expect(await store.list()).toEqual([]);
});

const source = (files: Record<string, string>, held: Record<string, string> = {}): Source => ({
  name: 'house.yaml', label: 'x', held,
  readFile: async (p) => { if (p in files) return new TextEncoder().encode(files[p]); throw new Error(`no ${p}`); },
});

test('the house takes its pictures and models along, and says which it cannot read', async () => {
  const text = 'house: H\nfloors:\n  - id: g\n    z: 0\n    underlay: {image: references/plan.png}\n    furniture:\n      - {id: c, model: models/gone.glb}\n';
  const got = await filesOf(source({ 'references/plan.png': 'png' }, { 'references/plan.png': 'My plan.png' }), text);
  expect(Object.keys(got.files!)).toEqual(['references/plan.png']);
  expect(got.files!['references/plan.png']!.name).toBe('My plan.png');
  expect(got.missing).toEqual(['models/gone.glb']);
  expect((await filesOf(source({}), 'house: H\n')).files).toBeUndefined();

  const back = await sourceOf(house({ text, files: got.files }));
  expect(new TextDecoder().decode(await back.source.readFile('references/plan.png'))).toBe('png');
  expect(await back.source.list!()).toEqual(['references/plan.png']);
  expect(back.source.kept).toEqual({ id: 'a', seen: baseHash(text) });
});

test('a file name from the house name', () => {
  expect(copyName('Sjövägen 3: ”stugan” / 2')).toBe('Sjövägen 3 ”stugan” 2');
  expect(copyName('..')).toBe('house');
  expect(copyName('  ')).toBe('house');
});

test('a draft belongs to its kept house and no other', async () => {
  const draft = (over: object) => ({ id: 'd', text: 'new', name: 'house.yaml', time: 1, base: baseHash('old'), ...over });
  const opened = { text: 'old', name: 'house.yaml' };
  expect(draftFor([draft({ kept: 'a' })], { ...opened, kept: 'a' })?.id).toBe('d');
  expect(draftFor([draft({ kept: 'a' })], { ...opened, kept: 'b' })).toBeNull();
  expect(draftFor([draft({ kept: 'a' })], opened)).toBeNull();               // another house.yaml from a file
  expect(draftFor([draft({})], { ...opened, kept: 'a' })).toBeNull();

  const written: Autosave[] = [];
  const queue = new DraftQueue({ write: async (a) => { written.push(a); }, clear: async () => {} });
  queue.open('q');
  queue.update('house: H\n', { ...source({}), kept: { id: 'a' } }, 'base');
  await queue.flush();
  expect(written[0]!.kept).toBe('a');
});

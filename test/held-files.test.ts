// A picture or model that is in no folder yet goes with the browser's draft and comes back with it (#709).
import { expect, test } from 'bun:test';
import { DraftQueue, FilesNotKept, type Autosave, type Source } from '../src/app/files.ts';
import { heldFiles, keep, restoreHeld } from '../src/app/house-files.ts';

const missing = async (p: string): Promise<Uint8Array> => { throw new Error(`no ${p}`); };
const bare = (): Source => ({ name: 'house.yaml', label: 'house.yaml', readFile: missing });
const png = new Uint8Array([1, 2, 3]), other = new Uint8Array([4]);

function setup() {
  const saved = new Map<string, Autosave>();
  return { saved, queue: new DraftQueue({ async write(a) { saved.set(a.id, a); }, async clear(id) { saved.delete(id); } }) };
}

test('the draft carries held files, also one held after the edit and before the write', async () => {
  const { saved, queue } = setup(), source = bare();
  queue.open('a');
  queue.update('house', source);
  await keep(source, 'models/chair.glb', png, 'chair.glb');
  await queue.flush();
  const files = saved.get('a')!.files!;
  expect(files['models/chair.glb']!.name).toBe('chair.glb');
  expect(new Uint8Array(await files['models/chair.glb']!.data.arrayBuffer())).toEqual(png);

  const restored = bare();                       // another page, no folder
  await restoreHeld(restored, files);
  expect(await restored.readFile('models/chair.glb')).toEqual(png);
  expect(restored.held).toEqual({ 'models/chair.glb': 'chair.glb' });
  expect(heldFiles(restored)).toBeDefined();     // and it stays in the draft from there
});

test('a draft without held files has none', async () => {
  const { saved, queue } = setup();
  queue.open('a');
  queue.update('house', bare());
  await queue.flush();
  expect('files' in saved.get('a')!).toBe(false);
});

test('restoring into an open folder writes the file, never over a different one', async () => {
  const from = bare();
  await keep(from, 'references/plan.png', png, 'plan.png');
  const folder = (disk: Map<string, Uint8Array>): Source => ({ ...bare(),
    readFile: async (p) => disk.get(p) ?? missing(p), writeFile: async (p, b) => { disk.set(p, b); } });

  const empty = new Map<string, Uint8Array>(), a = folder(empty);
  await restoreHeld(a, heldFiles(from));
  expect(empty.get('references/plan.png')).toEqual(png);
  expect(a.held?.['references/plan.png']).toBeUndefined();

  const taken = new Map([['references/plan.png', other]]), b = folder(taken);
  await restoreHeld(b, heldFiles(from));
  expect(taken.get('references/plan.png')).toEqual(other);
  expect(await b.readFile('references/plan.png')).toEqual(png);
  expect(b.held).toEqual({ 'references/plan.png': 'plan.png' });
});

test('the queue says a file is kept only when the draft has it', async () => {
  let fail: Error | null = null;
  const queue = new DraftQueue({ async write() { if (fail) throw fail; }, async clear() {} }, () => {});
  const source = bare(), path = 'references/plan.png';
  queue.open('a');
  await keep(source, path, png, 'plan.png');
  queue.update('house', source);
  expect(queue.keeps(path)).toBeUndefined();      // nothing is claimed before the write
  await queue.flush();
  expect(queue.keeps(path)).toBe(true);
  for (const e of [new Error('no storage'), new FilesNotKept()]) {
    fail = e;
    queue.update('house 2', source);
    await queue.flush();
    expect(queue.keeps(path)).toBe(false);
  }
  fail = null;
  queue.update('house 3', source);
  await queue.flush();
  expect(queue.keeps(path)).toBe(true);
  queue.update(null, source);                     // saved: the draft is removed, and the file with it
  expect(queue.keeps(path)).toBe(false);
  queue.open('b');
  queue.restored([path]);
  expect(queue.keeps(path)).toBe(true);
});

test('an example is not asked for a file its house does not name', async () => {
  const asked: string[] = [];
  const source: Source = { ...bare(), absent: (p) => p !== 'models/own.glb', readFile: async (p) => { asked.push(p); return missing(p); } };
  await keep(source, 'models/table.glb', png, 'table.glb');
  asked.length = 0;
  const other = { ...bare(), absent: () => true, readFile: async (p: string) => { asked.push(p); return missing(p); } };
  await restoreHeld(other, heldFiles(source));
  expect(asked).toEqual([]);
  expect(await other.readFile('models/table.glb')).toEqual(png);
});

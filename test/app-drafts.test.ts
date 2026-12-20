import { test, expect } from 'bun:test';
import { DraftQueue, type Autosave } from '../src/app/files.ts';

const source = { name: 'house.yaml', label: 'house.yaml', readFile: async () => new Uint8Array() };

function setup(beforeWrite = async () => {}) {
  const saved = new Map<string, Autosave>();
  const queue = new DraftQueue({
    async write(a) { await beforeWrite(); saved.set(a.id, a); },
    async clear(id) { saved.delete(id); },
  });
  return { saved, queue };
}

test('switch captures pending draft, same names have independent keys and clean opens create none', async () => {
  const { queue, saved } = setup();
  queue.open();
  queue.update('older', source);
  queue.update('A', source);
  queue.open();
  queue.update('B', source);
  queue.open();
  await queue.flush();
  expect([...saved.values()].map(a => a.text)).toEqual(['A','B']);
  const id = [...saved.keys()][0];
  queue.open(id);
  queue.update('restored', source);
  await queue.flush();
  expect(saved.get(id)?.text).toBe('restored');
  queue.update(null, source);
  await queue.flush();
  expect([...saved.values()].map(a => a.text)).toEqual(['B']);
});

test('a late write cannot resurrect a saved or undone draft', async () => {
  const gate = Promise.withResolvers<void>();
  const { queue, saved } = setup(() => gate.promise);
  queue.open();
  queue.update('stale', source);
  void queue.flush();
  queue.update('pending', source);
  queue.update(null, source);
  gate.resolve();
  await queue.flush();
  expect(saved.size).toBe(0);
});

test('storage failure surfaces and later writes still succeed', async () => {
  const calls: string[] = [];
  const queue = new DraftQueue({
    async write(a) { if (a.text === 'fail') throw Error('quota'); calls.push(a.text); },
    async clear() {},
  }, e => calls.push(String(e)));
  queue.open('working');
  queue.update('fail', source);
  await queue.flush();
  queue.update('retry', source);
  await queue.flush();
  expect(calls).toEqual(['Error: quota','retry']);
});

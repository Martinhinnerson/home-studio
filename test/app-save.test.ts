import { expect, test } from 'bun:test';
import { Editor } from '../src/app/editor.ts';
import { save, type Source } from '../src/app/files.ts';
import type { Viewport } from '../src/app/viewport.ts';

const source: Source = { label: 'a', name: 'a.yaml', readFile: async () => new Uint8Array() };
const initial = 'house: A\nfloors: []\n';
function editor() {
  // The overlay constructor needs a label container, but nothing here renders.
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
  try {
    const ed = new Editor({ el: { appendChild() {} }, clearModel() {}, reframe() {} } as unknown as Viewport);
    ed.rebuild = () => {};
    ed.load(initial, source);
    return ed;
  } finally {
    if (prev) Object.defineProperty(globalThis, 'document', prev);
    else Reflect.deleteProperty(globalThis, 'document');
  }
}
function handle(close = async () => {}) {
  return { name: 'b.yaml', createWritable: async () => ({ write: async () => {}, close }) } as unknown as FileSystemFileHandle;
}

test('cancel, denial and download are distinct from a completed write', async () => {
  const ed = editor();
  ed.edit(d => d.set(['house'], 'B'));
  const cancel = async () => { throw new DOMException('cancel', 'AbortError'); };
  expect(await ed.save(true, (s,t,a) => save(s,t,a,{ pick: cancel, download() {} }))).toBe('cancelled');
  await expect(ed.save(true, (s,t,a) => save(s,t,a,{ pick: async () => { throw new Error('denied'); }, download() {} }))).rejects.toThrow('denied');
  let downloaded = '';
  expect(await ed.save(true, (s,t,a) => save(s,t,a,{ download: (_,text) => { downloaded = text; } }))).toBe('downloaded');
  expect(downloaded).toBe(ed.doc!.toString());
  expect(ed.source).toBe(source);
  expect(ed.dirty).toBe(true);
});

test('save acknowledges only the exact written snapshot across undo and redo', async () => {
  const ed = editor();
  ed.edit(d => d.set(['house'], 'B'));
  ed.undo();
  expect(ed.dirty).toBe(false);
  ed.edit(() => {});
  ed.redo();
  expect(ed.dirty).toBe(true);
  const gate = Promise.withResolvers<void>();
  const pending = ed.save(true, (s,t,a) => save(s,t,a,{ pick: async () => handle(() => gate.promise), download() {} }));
  ed.edit(d => d.set(['house'], 'C'));
  expect(await ed.save()).toBe('busy');
  gate.resolve();
  expect(await pending).toBe('written');
  expect(ed.source?.name).toBe('b.yaml');
  expect(ed.dirty).toBe(true);
  ed.undo();
  expect(ed.dirty).toBe(false);
  ed.redo();
  expect(ed.dirty).toBe(true);
});

test('late Save As cannot attach a handle to another document', async () => {
  const ed = editor();
  const pending = ed.save(true, async () => ({ kind: 'written', handle: handle() }));
  ed.load(initial, source, { dirty: true });
  expect(await pending).toBe('obsolete');
  expect(ed.source).toBe(source);
  expect(ed.dirty).toBe(true);
});

test('existing handle survives picker cancel and failed close, then saves normally', async () => {
  const ed = editor();
  let fail = true;
  const existing = { ...source, handle: handle(async () => { if (fail) throw new Error('disk full'); }) };
  ed.load(initial, existing, { dirty: true });
  expect(await ed.save(true, async () => ({ kind: 'cancelled' }))).toBe('cancelled');
  expect(ed.source).toBe(existing);
  await expect(ed.save()).rejects.toThrow('disk full');
  expect(ed.dirty).toBe(true);
  fail = false;
  expect(await ed.save()).toBe('written');
  expect(ed.dirty).toBe(false);
});

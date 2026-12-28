// #806: a text that something else put in the house's file is kept in History before a save replaces it, however new the
// last version is, once; without that a save by itself writes nothing. In a folder; the local server: house-save-api.test.ts.
import { expect, test } from 'bun:test';
import { baseHash } from '../src/app/draft-match.ts';
import { DiskConflict, markOutside, outsideText, readHouse, save, type Source } from '../src/app/files.ts';
import { beforeSave, keepFirst } from '../src/app/versions-store.ts';

/** A folder in memory, as the browser's folder handles are. */
class Dir {
  readonly kind = 'directory';
  items = new Map<string, Dir | FileAt>();
  constructor(readonly name: string) {}
  private get(name: string, make: (() => Dir | FileAt) | false) {
    if (!this.items.has(name)) { if (!make) throw new DOMException(name, 'NotFoundError'); this.items.set(name, make()); }
    return this.items.get(name)!;
  }
  async getDirectoryHandle(name: string, o?: { create?: boolean }) { return this.get(name, !!o?.create && (() => new Dir(name))) as Dir; }
  async getFileHandle(name: string, o?: { create?: boolean }) { return this.get(name, !!o?.create && (() => new FileAt(name))) as FileAt; }
  async resolve(h: unknown) { const at = [...this.items].find(([, x]) => x === h); return at ? [at[0]] : null; }
  async *entries() { yield* this.items; }
}
class FileAt {
  readonly kind = 'file';
  text = '';
  onRead = () => {};
  constructor(readonly name: string) {}
  async getFile() { const f = new File([this.text], this.name); this.onRead(); return f; }
  async isSameEntry(o: unknown) { return o === this; }
  async createWritable() {
    const parts: BlobPart[] = [];
    return { write: async (p: BlobPart) => { parts.push(p); }, close: async () => { this.text = await new Blob(parts).text(); } };
  }
}

for (const project of [false, true]) {
  const made = async () => {
    const root = new Dir('cottage'), file = await root.getFileHandle('house.yaml', { create: true });
    file.text = 'house: A\n';
    const source = { name: 'house.yaml', label: 'cottage', handle: file as any, dir: root as any, writeFile: async () => {}, readFile: async () => { throw new Error('none'); },
      ...(project ? { project: { id: 'p', name: 'P', house: 'house.yaml', root: root as any } } : {}) } as unknown as Source;
    await readHouse(source.handle!);
    /** As main.ts saves. */
    const write = async (text: string, auto = true, overwriteVersion?: string) => {
      const later = beforeSave(source, overwriteVersion), first = keepFirst(source, { always: overwriteVersion !== undefined, auto });
      await save(source, text, false, { download: () => { throw new Error('no download'); }, overwriteVersion, replacing: first.replacing });
      if (!first.kept) later();
      await Bun.sleep(15);           // that one is written after the file
      return first;
    };
    const takeIn = async (text: string) => { file.text = text; await readHouse(source.handle!); markOutside(source); };
    const names = project ? { history: 'history' } : { history: 'house.history' };
    const kept = async (): Promise<string[]> => {
      const h = await root.getDirectoryHandle(names.history), index = JSON.parse((await h.getFileHandle('index.json')).text);
      return Promise.all(index.snapshots.map(async (s: { id: string }) => (await (await h.getDirectoryHandle('objects')).getFileHandle(JSON.parse((await h.getFileHandle(`${s.id}.json`)).text).house)).text));
    };
    return { root, file, source, write, takeIn, kept, names };
  };
  const where = project ? 'a project folder' : 'a folder';

  test(`${where}: kept however new the last version is, once`, async () => {
    const { file, source, write, takeIn, kept } = await made();
    await write('house: B\n');
    await write('house: C\n');
    expect(await kept()).toEqual(['house: A\n']);              // one in ten minutes, of the person's own
    await takeIn('house: Theirs\n');
    expect(outsideText(source)).toBe(baseHash('house: Theirs\n'));
    await write('house: C\n');                                  // undone
    expect([file.text, await kept(), outsideText(source)]).toEqual(['house: C\n', ['house: A\n', 'house: Theirs\n'], undefined]);
    await write('house: Theirs\n');                             // redone, and undone again
    await write('house: C\n');
    await takeIn('house: Theirs\n');
    await write('house: D\n');
    expect(await kept()).toEqual(['house: A\n', 'house: Theirs\n']);
    // Overwrite, for a text this page never took in
    file.text = 'house: Other\n';
    await expect(write('house: E\n')).rejects.toThrow(DiskConflict);
    await write('house: E\n', false, 'house: Other\n');
    expect([file.text, await kept()]).toEqual(['house: E\n', ['house: A\n', 'house: Theirs\n', 'house: Other\n']]);
  });

  test(`${where}: when it cannot be kept, a save by itself writes nothing, and the person's own says so`, async () => {
    const { root, file, write, takeIn, names } = await made();
    await write('house: B\n');
    (await (await root.getDirectoryHandle(names.history)).getFileHandle('index.json')).text = 'broken';
    await takeIn('house: Theirs\n');
    const { warn } = console;
    console.warn = () => {};
    try {
      await expect(write('house: B\n')).rejects.toThrow('could not be kept in History');
      expect(file.text).toBe('house: Theirs\n');
      expect((await write('house: B\n', false)).lost).toBe(true);
      expect(file.text).toBe('house: B\n');
    } finally { console.warn = warn; }
  });
}

test('the file is read again after its version was kept: a change made meanwhile is not replaced', async () => {
  const file = new FileAt('house.yaml'), source = { name: 'house.yaml', label: 'a', handle: file as any, readFile: async () => new Uint8Array() } as Source;
  file.text = 'house: A\n';
  await readHouse(source.handle!);
  await expect(save(source, 'house: B\n', false, { download() {}, replacing: async () => { file.text = 'house: Later\n'; return true; } })).rejects.toThrow(DiskConflict);
  expect(file.text).toBe('house: Later\n');
});

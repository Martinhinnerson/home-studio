// #896: what a person has saved can be found again, also when another program writes the whole file afterwards. A folder
// the browser writes to, a single file (this browser's storage), and the commands. The local server: house-save-api.test.ts.
import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { markOutside, readHouse, save, type Source } from '../src/app/files.ts';
import { beforeSave, keepFirst, keepHereIn, keepMine, savedWhen, versionsFor } from '../src/app/versions-store.ts';
import { KEEP_HERE, type HereDb, type HereFile } from '../src/app/versions-here.ts';
import { commitHouse } from '../src/cli/commit.ts';
import { emptyIndex, newEntry, pruneSelect, type SnapshotReason } from '../src/core/snapshots.ts';
import { createSnapshot, listSnapshots, loadManifest, pruneSnapshots, readObject } from '../src/io/snapshots.ts';

const G = globalThis as any, had = G.FileSystemHandle;
class Handle { constructor(readonly name: string) {} }
G.FileSystemHandle = Handle;
afterAll(() => { G.FileSystemHandle = had; });

class Dir extends Handle {
  readonly kind = 'directory';
  items = new Map<string, Dir | FileAt>();
  private get(name: string, make: (() => Dir | FileAt) | false) {
    if (!this.items.has(name)) { if (!make) throw new DOMException(name, 'NotFoundError'); this.items.set(name, make()); }
    return this.items.get(name)!;
  }
  async getDirectoryHandle(name: string, o?: { create?: boolean }) { return this.get(name, !!o?.create && (() => new Dir(name))) as Dir; }
  async getFileHandle(name: string, o?: { create?: boolean }) { return this.get(name, !!o?.create && (() => new FileAt(name))) as FileAt; }
  async resolve(h: unknown) { const at = [...this.items].find(([, x]) => x === h); return at ? [at[0]] : null; }
  async *entries() { yield* this.items; }
}
class FileAt extends Handle {
  readonly kind = 'file';
  text = '';
  same: unknown = this;
  async getFile() { return new File([this.text], this.name); }
  async isSameEntry(o: any) { return o?.same === this.same; }
  async createWritable() {
    const parts: BlobPart[] = [];
    return { write: async (p: BlobPart) => { parts.push(p); }, close: async () => { this.text = await new Blob(parts).text(); } };
  }
}
/** The browser's storage in memory. */
function memory() {
  const files = new Map<string, HereFile>(), texts = new Map<string, string>();
  const db: HereDb = {
    files: async () => [...files.values()], text: async (id, r) => texts.get(`${id}/${r}`),
    change: async (id, fn) => {
      const next = fn(files.get(id));
      if (!next) return;
      files.set(id, next.file);
      if (next.put) texts.set(`${id}/${next.put.revision}`, next.put.text);
      for (const r of next.drop) texts.delete(`${id}/${r}`);
    },
  };
  return { db, files, texts };
}
let mem: ReturnType<typeof memory>;
beforeEach(() => { mem = memory(); keepHereIn(mem.db); });

/** As main.ts saves. */
async function write(source: Source, text: string, o: { auto?: boolean; over?: string } = {}) {
  const auto = !!o.auto, later = beforeSave(source, o.over), first = keepFirst(source, { always: o.over !== undefined, auto });
  await save(source, text, false, { download: () => { throw new Error('no download'); }, overwriteVersion: o.over, replacing: first.replacing });
  return later({ hand: !auto, kept: first.kept });
}
const texts = async (source: Source): Promise<[string, string][]> => {
  const found = await versionsFor(source);
  if (!('store' in found)) throw new Error(found.why);
  return Promise.all((await found.store.list()).map(async (e) => [e.reason, (await found.store.load(e.id, '')).text] as [string, string]));
};

async function folder() {
  const root = new Dir('cottage'), file = await root.getFileHandle('house.yaml', { create: true });
  file.text = 'house: A\n';
  const reopen = async () => { const s = { name: 'house.yaml', label: 'cottage', handle: file as any, dir: root as any, writeFile: async () => {}, readFile: async () => { throw new Error('none'); } } as unknown as Source; await readHouse(s.handle!); return s; };
  return { root, file, source: await reopen(), reopen };
}
async function single() {
  const file = new FileAt('house.yaml');
  file.text = 'house: A\n';
  // after a reload the browser hands out another object for the same file
  const reopen = async () => { const h = new FileAt('house.yaml'); h.same = file.same; h.text = file.text; const s = { name: 'house.yaml', label: 'house.yaml', handle: h as any, readFile: async () => new Uint8Array() } as Source; await readHouse(s.handle!); return s; };
  const source = { name: 'house.yaml', label: 'house.yaml', handle: file as any, readFile: async () => new Uint8Array() } as Source;
  await readHouse(source.handle!);
  return { file, source, reopen };
}

for (const [what, make] of [['a folder', folder], ['a single file', single]] as const) describe(what, () => {
  test('each save by hand is there after the file was written over and the page loaded again', async () => {
    const { file, source, reopen } = await make();
    await write(source, 'house: B\n');
    await write(source, 'house: C\n');                 // well within ten minutes
    file.text = 'house: Script\n';
    const again = await reopen();
    expect(await texts(again)).toEqual([['saved', 'house: C\n'], ['saved', 'house: B\n'], ['before-save', 'house: A\n']]);
    expect(await savedWhen(again, 'house: C\n')).toBeNumber();
    expect(await savedWhen(again, 'house: Script\n')).toBeUndefined();
  });

  test('the same text saved again adds nothing; saves by themselves keep one in ten minutes, and what came between', async () => {
    const { source } = await make();
    await write(source, 'house: B\n');
    await write(source, 'house: B\n');
    expect((await texts(source)).length).toBe(2);
    for (let i = 0; i < 30; i++) await write(source, `house: auto ${i}\n`, { auto: true });
    expect((await texts(source)).length).toBe(2);
    await write(source, 'house: By hand\n');            // what saved itself last is kept as well
    expect((await texts(source)).slice(0, 2)).toEqual([['saved', 'house: By hand\n'], ['before-save', 'house: auto 29\n']]);
  });

  test('what was saved by itself, or never saved, is kept before the file’s version takes its place', async () => {
    const { file, source } = await make();
    await write(source, 'house: B\n', { auto: true });
    expect(await savedWhen(source, 'house: B\n')).toBeNumber();
    file.text = 'house: Script\n';
    expect(await keepMine(source, 'house: B\n')).toBe(true);
    expect(await keepMine(source, 'house: B\n')).toBe(true);
    await readHouse(source.handle!); markOutside(source);
    expect(await keepMine(source, 'house: Unsaved\n')).toBe(true);
    await write(source, 'house: B\n', { auto: true });         // undone: the file's text is kept too
    expect((await texts(source)).map(([, x]) => x)).toEqual(['house: Script\n', 'house: Unsaved\n', 'house: B\n', 'house: A\n']);
  });
});

test('a folder: a version that cannot be kept never stops the save, and is told', async () => {
  const { root, file, source } = await folder(), quiet = spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await (await (await root.getFileHandle('house.history', { create: true })).createWritable()).close();
    root.items.set('house.history', new FileAt('house.history'));
    (root as any).getDirectoryHandle = async () => { throw new DOMException('', 'NoModificationAllowedError'); };
    expect(await write(source, 'house: B\n')).toBe(false);
    expect(file.text).toBe('house: B\n');
  } finally { quiet.mockRestore(); }
});

test('single files: two of the same name are two houses, and the browser keeps the newest ones and those with a name', async () => {
  const one = await single(), two = await single();
  await write(one.source, 'house: One\n');
  await write(two.source, 'house: Two\n');
  expect(mem.files.size).toBe(2);
  expect((await texts(two.source)).map(([, x]) => x)).toEqual(['house: Two\n', 'house: A\n']);
  const found = await versionsFor(one.source) as { store: { create: Function }; here?: boolean };
  expect(found.here).toBe(true);
  await found.store.create('house: Named\n', { name: 'Keep', reason: 'manual' });
  for (let i = 0; i < KEEP_HERE + 5; i++) await write(one.source, `house: ${i}\n`);
  const kept = await texts(one.source);
  expect(kept.filter(([r]) => r === 'saved').length).toBe(KEEP_HERE);
  expect(kept.map(([, x]) => x)).toContain('house: Named\n');
  expect(kept[0]![1]).toBe(`house: ${KEEP_HERE + 4}\n`);
  expect(mem.texts.size).toBe(kept.length + 2);       // the texts nobody refers to are gone
});

test('prune: many automatic versions never push out what a person saved', () => {
  const index = emptyIndex(), add = (reason: SnapshotReason, m: number) => index.snapshots.push(newEntry(index, { reason, now: new Date(Date.UTC(2026, 0, 1, 0, m)), revision: `${reason}${m}`, manifest: { house: '', alts: {}, assets: {} } }));
  add('saved', 0); add('saved', 1); add('saved', 2);
  for (let m = 3; m < 20; m++) add('before-save', m);
  const gone = pruneSelect(index, 2);
  expect(gone.filter((s) => s.reason === 'saved').map((s) => s.revision)).toEqual(['saved0']);
  expect(gone.length).toBe(1 + 15);
});

describe('the commands', () => {
  let dir: string, house: string, said: ReturnType<typeof spyOn>;
  const HOUSE = 'house: Mine   # by hand\nfloors: []\n';
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'hs-saved-')); house = join(dir, 'house.yaml'); writeFileSync(house, HOUSE); said = spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { said.mockRestore(); rmSync(dir, { recursive: true, force: true }); });
  const run = (text: string) => commitHouse(house, readFileSync(house), text);
  const kept = () => listSnapshots(house).map((s) => readObject(house, loadManifest(house, s.id).house).toString());

  test('a person’s text is kept before it is replaced, however new the last version is; a script’s own text is not, each time', async () => {
    for (let i = 0; i < 20; i++) await run(`house: Script ${i}\nfloors: []\n`);
    expect(kept()).toEqual([HOUSE]);
    expect(readFileSync(house, 'utf8')).toBe('house: Script 19\nfloors: []\n');
    writeFileSync(house, 'house: By hand again\nfloors: []\n');
    await run('house: Script\nfloors: []\n');
    expect(kept()).toEqual(['house: By hand again\nfloors: []\n', HOUSE]);
    expect(pruneSnapshots(house, 5).removed).toEqual([]);
    expect(readdirSync(dir).sort()).toEqual(['house.history', 'house.yaml']);
  });
  test('nothing when a version holds it, when nothing changes, or when the caller has seen to it', async () => {
    createSnapshot(house, { name: 'Mine' });
    await run('house: Script\nfloors: []\n');
    expect(kept()).toEqual([HOUSE]);
    writeFileSync(house, 'house: X\nfloors: []\n');
    await run('house: X\nfloors: []\n');
    await commitHouse(house, readFileSync(house), 'house: Y\nfloors: []\n', { keep: false });
    expect(kept()).toEqual([HOUSE]);
  });
  test('a history that leads elsewhere or is broken: said, never written through, and the house is written', async () => {
    const away = mkdtempSync(join(tmpdir(), 'hs-away-'));
    try {
      symlinkSync(away, join(dir, 'house.history'));
      await run('house: Script\nfloors: []\n');
      expect(readdirSync(away)).toEqual([]);
      rmSync(join(dir, 'house.history'));
      mkdirSync(join(dir, 'house.history'));
      writeFileSync(join(dir, 'house.history/index.json'), 'broken');
      await run('house: Script 2\nfloors: []\n');
      expect(readFileSync(house, 'utf8')).toContain('Script 2');
      expect(readFileSync(join(dir, 'house.history/index.json'), 'utf8')).toBe('broken');
      expect(said).toHaveBeenCalledTimes(2);
    } finally { rmSync(away, { recursive: true, force: true }); }
  });
  test('private files and files outside are not kept, and an alternative is not taken for the project’s house', async () => {
    writeFileSync(house, `${HOUSE}site: {image: private/me.png, other: link.png}\n`);
    mkdirSync(join(dir, 'private')); writeFileSync(join(dir, 'private/me.png'), 'x');
    writeFileSync(join(tmpdir(), 'hs-outside.png'), 'x'); symlinkSync(join(tmpdir(), 'hs-outside.png'), join(dir, 'link.png'));
    await run(HOUSE);
    expect(listSnapshots(house)[0]!.assets).toBe(0);
    rmSync(join(tmpdir(), 'hs-outside.png'));
    const project = join(dir, 'P.hstudio'), alt = join(project, 'alts/a.yaml');
    mkdirSync(join(project, 'alts'), { recursive: true });
    writeFileSync(join(project, 'project.yaml'), 'format: home-studio-project\nversion: 1\nid: p\nname: P\nhouse: house.yaml\n');
    writeFileSync(join(project, 'house.yaml'), HOUSE); writeFileSync(alt, HOUSE);
    await commitHouse(alt, readFileSync(alt), 'house: Alt\nfloors: []\n');
    expect(existsSync(join(project, 'history'))).toBe(false);
    await commitHouse(join(project, 'house.yaml'), readFileSync(join(project, 'house.yaml')), 'house: Alt\nfloors: []\n');
    expect(existsSync(join(project, 'history/index.json'))).toBe(true);
  });
});

import { stringify } from 'yaml';
// #398: Save as project (what is copied, rollback), the project archive's private files, the read-only folder import.
import { expect, test } from 'bun:test';
import { unpackArchive } from '../src/io/archive.ts';
import { archiveSource, type Source } from '../src/app/files.ts';
import { folderSource } from '../src/app/folder-import.ts';
import { History } from '../src/app/history.ts';
import { exportArchive, exportable } from '../src/app/project-export.ts';
import { NameTaken, WriteFailed, folderName, gatherProject, newProjectFiles, relinker, writeNewProject } from '../src/app/save-project.ts';
import { underlayName } from '../src/app/underlay-files.ts';

const enc = new TextEncoder(), dec = new TextDecoder();
const source = (files: Record<string, string>, list = Object.keys(files)): Source => ({
  name: 'house.yaml', label: 'x', list: async () => list,
  readFile: async (p) => { if (!(p in files)) throw new Error(`no ${p}`); return enc.encode(files[p]); },
});
const house = 'house: A\nfloors:\n  - furniture:\n      - {model: models/a.glb} # keep\n      - {model: models/gone.glb}\n      - {model: ../out.glb}\n      - {model: "library:kenney/x.glb"}\n';

/** Just enough of a folder handle: `fail` makes writing that file name throw. */
function folder(fail = '', tree: Map<string, any> = new Map()): any {
  const err = (name: string) => Object.assign(new Error(name), { name });
  const dir = (at: Map<string, any>): any => ({
    at,
    async getDirectoryHandle(n: string, o?: { create?: boolean }) {
      if (!at.has(n)) { if (!o?.create) throw err('NotFoundError'); at.set(n, new Map()); }
      if (!(at.get(n) instanceof Map)) throw err('TypeMismatchError');
      return dir(at.get(n));
    },
    async getFileHandle(n: string, o?: { create?: boolean }) {
      if (!at.has(n)) { if (!o?.create) throw err('NotFoundError'); at.set(n, ''); }
      return { createWritable: async () => ({ write: async (b: Uint8Array) => { if (n === fail) throw new Error('disk full'); at.set(n, dec.decode(b)); }, close: async () => {}, abort: async () => {} }) };
    },
    async removeEntry(n: string) { if (at.get(n) instanceof Map && at.get(n).size) throw err('InvalidModificationError'); at.delete(n); },
  });
  return dir(tree);
}

test('what is copied: named files and the folders, never private ones; the rest is named', async () => {
  const s = source({ 'models/a.glb': 'a', 'textures/t.png': 't', 'house.records.yaml': 'secret', 'private/p.png': 'p', 'house.yaml': house });
  const found = await gatherProject(s, house);
  expect([...found.assets.keys()].sort()).toEqual(['models/a.glb', 'textures/t.png']);
  expect(found.missing.sort()).toEqual(['../out.glb', 'models/gone.glb']);
  const files = newProjectFiles('Stugan', house, found);
  expect(files.at(-1)!.path).toBe('house.yaml');
  const written = dec.decode(files.at(-1)!.bytes);
  expect(written).toContain('{model: assets/models/a.glb} # keep');
  expect(written).toContain('models/gone.glb');
  expect(written).toContain('library:kenney/x.glb');
  expect(relinker(found.assets.keys())(house)).toBe(written);
  const history = new History(); history.push(house); history.map(relinker(found.assets.keys()));
  expect(history.undo('now')).toBe(written);
});

test('a project keeps its alternatives where they were', async () => {
  const s = { ...source({ 'alts/b.yaml': 'house: B\n', 'assets/models/a.glb': 'a' }), project: { id: 'i', name: 'n', house: 'house.yaml' } };
  const files = newProjectFiles('n', 'house: A\n', await gatherProject(s, 'house: A\n'));
  expect(files.map((f) => f.path)).toContain('alts/b.yaml');
  expect(files.map((f) => f.path)).toContain('assets/models/a.glb');
  expect(files.at(-1)!.path).toBe('house.yaml');
});

test('a folder that is there is never written into; a failure removes only what was made', async () => {
  const files = newProjectFiles('N', house, await gatherProject(source({ 'models/a.glb': 'a' }), house));
  const tree = new Map<string, any>([['N.hstudio', new Map([['mine.txt', 'keep']])], ['other.txt', 'keep']]);
  await expect(writeNewProject(folder('', tree), 'N.hstudio', files)).rejects.toBeInstanceOf(NameTaken);
  expect([...tree.get('N.hstudio').keys()]).toEqual(['mine.txt']);
  for (const fail of ['house.yaml', 'a.glb', 'project.yaml']) {
    const e = await writeNewProject(folder(fail, tree), 'M.hstudio', files).then(() => null, (x) => x);
    expect(e).toBeInstanceOf(WriteFailed);
    expect(e.left).toEqual([]);
    expect([...tree.keys()].sort()).toEqual(['N.hstudio', 'other.txt']);
  }
  await writeNewProject(folder('', tree), 'M.hstudio', files);
  expect([...tree.get('M.hstudio').get('assets').get('models').keys()]).toEqual(['a.glb']);
});

test('names', () => {
  expect(folderName(' Villa: "Ek"/1.hstudio ')).toBe('Villa- -Ek--1');
  expect(folderName('..')).toBe('');
  expect(underlayName('Plan 1.png', 'png', 1, 'assets/')).toBe('assets/references/plan-1.png');
});

test('a project archive: dated, the folder layout, nothing private, and it opens again', async () => {
  for (const p of ['private/records.yaml', 'Private/x.png', 'history/h.yaml', 'out/x.glb', '.home-studio/p', 'assets/.DS_Store', 'house.records.yaml']) expect(exportable(p)).toBe(false);
  const read: string[] = [];
  const s = source({ 'assets/models/a.glb': 'a', 'private/records.yaml': 'secret', 'history/h.yaml': 'secret' });
  const readFile = s.readFile;
  s.readFile = async (p) => { read.push(p); return readFile(p); };
  s.project = { id: 'abc', name: 'Stu/gan', house: 'sub/house.yaml' };
  const text = 'house: A\nfloors:\n  - furniture: [{model: assets/models/a.glb}, {model: private/records.json}]\n';
  const out = await exportArchive(s, text, { now: new Date(2026, 0, 5, 23, 30) });
  expect(out.file).toBe('Stu-gan-2026-01-05.hstudio');
  expect(read).toEqual(['assets/models/a.glb']);
  const { manifest, files } = await unpackArchive(out.bytes);
  expect(manifest).toMatchObject({ house: 'sub/house.yaml', project: 'project.yaml' });
  expect([...files.keys()].sort()).toEqual(['hstudio.json', 'project.yaml', 'sub/assets/models/a.glb', 'sub/house.yaml']);
  const again = await archiveSource(out.bytes, out.file);
  expect(again.text).toBe(text);
  expect(again.source.project).toMatchObject({ id: 'abc', name: 'Stu/gan', house: 'sub/house.yaml' });
  expect(dec.decode(await again.source.readFile('assets/models/a.glb'))).toBe('a');
  expect(await again.source.list!()).toEqual(['assets/models/a.glb', 'house.yaml']);
});

test('the folder import never reads private files', async () => {
  const read: string[] = [];
  const file = (path: string, text = 'x') => ({ webkitRelativePath: `V.hstudio/${path}`, arrayBuffer: async () => { read.push(path); return enc.encode(text).buffer as ArrayBuffer; } });
  const { source: s, text } = await folderSource([
    file('project.yaml', 'format: home-studio-project\nversion: 1\nid: abc\n'), file('house.yaml', 'house: A\n'),
    file('private/records.yaml'), file('history/a.yaml'), file('.git/config'), file('assets/models/a.glb'),
  ]);
  expect([text, s.label, s.handle, !!s.writeFile]).toEqual(['house: A\n', 'V', null, false]);
  expect(await s.list!()).toEqual(['house.yaml', 'assets/models/a.glb']);
  for (const p of ['private/records.yaml', 'history/a.yaml', '.git/config']) await expect(s.readFile(p)).rejects.toThrow();
  await s.readFile('assets/models/a.glb');
  expect(read).toEqual(['project.yaml', 'house.yaml', 'assets/models/a.glb']);
});

test('where the house is stays out of an export unless asked, also in a loose house and its other files', async () => {
  const at = 'house: A\nsite:\n  geo: {lat: 48.8584, lon: 2.2945}\n  context: views/near.geojson\n  plot: [0, 0, 1, 1]\n';
  const s = source({ 'views/near.geojson': '{}', 'old.yaml': at, 'views/a.json': '{}' });
  for (const position of [false, true]) {
    const who = position ? 'me' : 'others';
    const { files } = await unpackArchive((await exportArchive(s, at, { who })).bytes);
    expect(files.has('views/near.geojson')).toBe(position);
    expect(dec.decode(files.get('house.yaml')).includes('48.8584')).toBe(position);
    expect(files.has('old.yaml')).toBe(position);      // another house beside it is not this one's (#819)
    expect(files.has('views/a.json')).toBe(true);
  }
});

test('an alternative holds whole houses: their position goes too, also when the house itself has none (#411)', async () => {
  const plain = 'house: A\nfloors: []\n', placed = 'house: A\nsite: {geo: {lat: 48.8584, lon: 2.2945}, context: views/near.geojson}\nfloors: []\n';
  const alt = stringify({ name: 'B', base: { rev: 'x', text: placed }, text: placed, ops: [{ op: 'site.set', geo: { lat: 48.8584, lon: 2.2945 } }] });
  for (const loose of [true, false]) {
    const s = { ...source({ 'alts/b.yaml': alt, 'views/near.geojson': '{}', 'alts/broken.yaml': 'a: [48.8584' }), ...(loose ? {} : { project: { id: 'i', name: 'n', house: 'house.yaml' } }) };
    const out = await exportArchive(s, plain), { files } = await unpackArchive(out.bytes);
    expect([out.left.has('position'), out.left.names('unreadable')]).toEqual([true, ['alts/broken.yaml']]);
    expect([...files.values()].some((b) => dec.decode(b).includes('48.8584'))).toBe(false);
    expect(files.has('alts/b.yaml')).toBe(true);
    expect(files.has('views/near.geojson')).toBe(false);
  }
});

test('site.context (#740): the neighbours file is copied beside house.yaml, not under assets/', async () => {
  const text = 'house: A\nsite: {geo: {lat: 59.3, lon: 18.0}, context: n.context.geojson}\n';
  const files = newProjectFiles('n', text, await gatherProject(source({ 'n.context.geojson': '{}' }), text));
  expect(files.map((f) => f.path)).toContain('n.context.geojson');
  expect(files.map((f) => f.path).some((p) => p.startsWith('assets/') && p.includes('context'))).toBe(false);
  expect(files.at(-1)!.path).toBe('house.yaml');
  const gone = await gatherProject(source({}), text);
  expect(gone.missing).toContain('n.context.geojson');
});

// The house's files in Home Assistant, as the editor in its panel reads and sends them (#813), and which editor built
// what is published (#814). src/ha/panel-files.ts, without a page.
import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { carryFiles, heldFiles, inMemory, keep, letGo } from '../src/app/house-files.ts';
import type { Source } from '../src/app/files.ts';
import { sha256 } from '../src/core/sha256.ts';
import { buildWords, cleanList, FileStore, hashOf, NO_SUPPORT, panelBuiltBy, sameBuild, sendFiles, supportOf, wantedFiles, type FileList } from '../src/ha/panel-files.ts';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const bytes = (s: string) => new TextEncoder().encode(s);
const entry = (b: Uint8Array) => ({ sha256: sha(b), size: b.length });

/** Home Assistant's side, in memory. */
function shelf(...there: Uint8Array[]) {
  const kept = new Map(there.map((b) => [sha(b), b])), log: string[] = [];
  let running = 0, most = 0, refuse = '';
  const io = {
    get: async (h: string) => {
      most = Math.max(most, ++running);
      await Bun.sleep(1);
      running--;
      log.push(`get ${h}`);
      const b = kept.get(h);
      if (!b) throw new Error('not there');
      return b.slice().buffer as ArrayBuffer;
    },
    put: async (h: string, b: Uint8Array) => {
      if (refuse) throw new Error(refuse);
      log.push(`put ${h}`);
      kept.set(h, b.slice());
      return { sha256: h, size: b.length };
    },
    have: async (hs: string[]) => { log.push(`have ${hs.length}`); return hs.filter((h) => !kept.has(h)); },
  };
  return { kept, log, store: new FileStore(io), most: () => most, refuse: (why: string) => { refuse = why; } };
}
const none = () => undefined;
const cannot = async (p: string): Promise<Uint8Array> => { throw new Error(`no ${p}`); };

test('what Home Assistant can do: the integration and its panel page together', () => {
  const info = { features: ['files', 'built_by'], editor: { version: '0.9', commit: 'a1b2c3d4', at: 'x' }, limits: { file: 10, total: 20, count: 3 } };
  expect(supportOf(info, ['watch', 'files'])).toEqual({ files: true, builtBy: true, editor: { version: '0.9', commit: 'a1b2c3d4' }, limits: { file: 10, total: 20, count: 3 } });
  expect(supportOf(info, ['watch']).files).toBe(false);          // an older panel page cannot carry them
  expect(supportOf(info, ['watch']).builtBy).toBe(true);
  expect(supportOf({}, ['files'])).toEqual(NO_SUPPORT);
  expect(supportOf({ features: ['files'], editor: null, limits: { file: 'x' } }, ['files']).limits).toEqual(NO_SUPPORT.limits);
});

test('a list from outside keeps only files of a house', () => {
  const good = entry(bytes('a'));
  expect(cleanList({ 'models/a.glb': good, '../a.glb': good, '/a.glb': good, 'a.exe': good, 'b.png': { sha256: 'x', size: 1 }, 'c.png': { ...good, size: -1 }, 'd.png': null }))
    .toEqual({ 'models/a.glb': good });
  expect(cleanList(undefined)).toEqual({});
  expect(cleanList([good])).toEqual({});
});

test('the files the house refers to, without the neighbours and private ones', () => {
  expect(wantedFiles({ site: { context: 'near.json' }, floors: [{ underlay: { image: './references/plan.png' }, furniture: [{ model: 'models/a.glb' }, { model: 'lib:sofa' }, { model: '../out.glb' }, { model: 'private/x.glb' }] }] }))
    .toEqual(['models/a.glb', 'references/plan.png']);
});

test('the hash is the same without crypto.subtle, as over plain http', () => {
  const b = bytes('hello'.repeat(100));
  expect(Buffer.from(sha256(b)).toString('hex')).toBe(sha(b));
});

test('a file is read once, checked, and a few at a time; a failed read is made again', async () => {
  const all = Array.from({ length: 9 }, (_, i) => bytes(`file ${i}`)), ha = shelf(...all);
  await Promise.all([...all, ...all].map((b, i) => ha.store.read(`${i}.png`, entry(b))));
  expect(ha.log.length).toBe(9);
  expect(ha.most()).toBeLessThanOrEqual(3);
  const lost = bytes('later');
  expect(ha.store.read('l.png', entry(lost))).rejects.toThrow('not there');
  await Bun.sleep(5);
  ha.kept.set(sha(lost), lost);
  expect(await ha.store.read('l.png', entry(lost))).toEqual(lost);
  // other bytes, or another length, than the list says
  const bad = bytes('good');
  ha.kept.set(sha(bad), bytes('evil'));
  expect(ha.store.read('b.png', entry(bad))).rejects.toThrow('damaged');
  expect(ha.store.read('b2.png', { sha256: sha(all[0]!), size: 99 })).resolves.toBeDefined();       // read and checked before: the same bytes
});

test('a save sends what is missing and lists every file; one known there is not read', async () => {
  const old = bytes('old'), fresh = bytes('fresh'), ha = shelf(old), steps: string[] = [];
  const r = await sendFiles(ha.store, { paths: ['a.png', 'b.glb', 'copy.glb', 'gone.glb'], limits: NO_SUPPORT.limits,
    known: (p) => (p === 'a.png' ? entry(old) : undefined),
    read: async (p) => { if (p === 'gone.glb') throw new Error('gone'); return fresh; }, progress: (n, of) => steps.push(`${n}/${of}`) });
  expect(r).toEqual({ files: { 'a.png': entry(old), 'b.glb': entry(fresh), 'copy.glb': entry(fresh) }, missing: ['gone.glb'] });
  expect(ha.log).toEqual(['have 2', `put ${sha(fresh)}`]);
  expect(steps).toEqual(['0/1', '1/1']);
  expect(await ha.store.read('b.glb', entry(fresh))).toEqual(fresh);       // from memory
  expect(ha.log.length).toBe(2);
  // nothing named: nothing asked
  expect(await sendFiles(ha.store, { paths: [], limits: NO_SUPPORT.limits, known: none, read: cannot })).toEqual({ files: {}, missing: [] });
  expect(ha.log.length).toBe(2);
});

test('a listed file that Home Assistant has cleaned away is sent again from memory, else said to be missing', async () => {
  const seen = bytes('seen'), never = bytes('never'), ha = shelf(seen);
  await ha.store.read('seen.png', entry(seen));
  ha.kept.clear();
  const list: FileList = { 'seen.png': entry(seen), 'never.png': entry(never) };
  const r = await sendFiles(ha.store, { paths: Object.keys(list), limits: NO_SUPPORT.limits, known: (p) => list[p], read: cannot });
  expect(r).toEqual({ files: { 'seen.png': entry(seen) }, missing: ['never.png'] });
  expect(ha.kept.has(sha(seen))).toBe(true);
});

test('a refused upload and a file or house that is too big stop the save, in words', async () => {
  const ha = shelf(), b = bytes('0123456789');
  const send = (limits: Partial<typeof NO_SUPPORT.limits>, paths = ['a.png']) => sendFiles(ha.store, { paths, limits: { ...NO_SUPPORT.limits, ...limits }, known: none, read: async (p) => bytes(`0123456789${p}`) });
  ha.refuse('no room left');
  expect(send({})).rejects.toThrow('a.png could not be sent to Home Assistant (no room left)');
  await Bun.sleep(1);
  ha.refuse('');
  expect(send({ file: 5 })).rejects.toThrow('a.png is 1 MB');
  expect(send({ total: 20 }, ['a.png', 'b.png'])).rejects.toThrow('together');
  expect(send({ count: 1 }, ['a.png', 'b.png'])).rejects.toThrow('uses 2 files');
  await Bun.sleep(1);
  expect(ha.log.filter((l) => l.startsWith('put'))).toEqual([]);
  expect((await send({})).files['a.png']!.size).toBe(b.length + 5);
});

test('a source replaced by another object keeps the files this page holds', async () => {
  const from: Source = { name: 'house.yaml', label: '', readFile: cannot }, b = bytes('x');
  await keep(from, 'models/a.glb', b, 'A.glb');
  const to: Source = { ...from, readFile: async (p) => (p === 'models/a.glb' ? bytes('other') : cannot(p)) };
  carryFiles(from, to);
  expect(await to.readFile('models/a.glb')).toBe(b);
  expect(Object.keys(heldFiles(to)!)).toEqual(['models/a.glb']);
  letGo(to, 'models/a.glb');
  expect(inMemory(to, 'models/a.glb')).toBe(false);
  expect(heldFiles(to)).toBeUndefined();
  expect(await to.readFile('models/a.glb')).toEqual(bytes('other'));
});

test('who built it: said by the panel, shown short, and compared', () => {
  expect(panelBuiltBy({ version: '0.9', commit: 'a1b2c3d4e5' })).toEqual({ app: 'home-studio', version: '0.9', commit: 'a1b2c3d4e5', where: 'panel' });
  expect(panelBuiltBy(null)).toBeNull();
  expect(buildWords({ app: 'home-studio', version: '0.9', commit: 'a1b2c3d4e5' })).toBe('Home Studio 0.9 (a1b2c3d)');
  expect(buildWords({ version: '0.9', commit: '' })).toBe('Home Studio 0.9');
  expect(sameBuild({ version: '0.9', commit: 'a1b2c3d' }, { version: '0.9', commit: 'a1b2c3d4e5' })).toBe(true);
  expect(sameBuild({ version: '0.9', commit: 'a1b2c3d' }, { version: '0.9', commit: 'ffff' })).toBe(false);
  expect(sameBuild({ version: '0.9', commit: '' }, { version: '0.9', commit: 'ffff' })).toBe(true);
  expect(sameBuild({ version: '0.8', commit: '' }, { version: '0.9', commit: '' })).toBe(false);
});

test('hashOf gives what Home Assistant names the file by', async () => {
  const b = bytes('a file');
  expect(await hashOf(b)).toBe(sha(b));
});

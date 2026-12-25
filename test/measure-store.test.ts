// Where the editor keeps the measuring session (src/app/measure-store.ts): in the opened folder, beside the house or in a
// project's private/, as the CLI reads it; else in this browser, one log per house.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { parseLog, type Entry } from '../src/core/measure-session.ts';
import { measureStoreFor } from '../src/app/measure-store.ts';
import type { Source } from '../src/app/files.ts';

const at = '2026-01-01T00:00:00.000Z';
const reading = (target: string, value: number): Entry => ({ k: 'measure', target, what: 'wall.length', value, unit: 'm', input: String(value), span: 'left', source: 'laser', taken_at: at });
const values = (log: string) => parseLog(log).measurements.map((m) => [m.target, m.value, m.span]);

/** An opened folder in memory: only what the store uses of the File System Access API. */
class Dir {
  files = new Map<string, string>(); dirs = new Map<string, Dir>(); full = false;
  async getDirectoryHandle(name: string, o: { create?: boolean } = {}): Promise<Dir> {
    if (!this.dirs.has(name)) { if (!o.create) throw new DOMException('no such folder', 'NotFoundError'); this.dirs.set(name, new Dir()); }
    return this.dirs.get(name)!;
  }
  async getFileHandle(name: string, o: { create?: boolean } = {}) {
    if (!this.files.has(name)) { if (!o.create) throw new DOMException('no such file', 'NotFoundError'); this.files.set(name, ''); }
    return {
      name,
      getFile: async () => ({ text: async () => this.files.get(name)! }),
      createWritable: async () => {
        let text = '';
        if (this.full) throw new DOMException('the disk is full', 'QuotaExceededError');
        return { write: async (s: string) => { text += s; }, close: async () => { this.files.set(name, text); } };
      },
    };
  }
  async resolve(handle: { name: string }) { return this.files.has(handle.name) ? [handle.name] : null; }
}
const opened = (dir: Dir, more: Partial<Source> = {}): Source =>
  ({ name: 'home.yaml', label: '', handle: { name: 'home.yaml' }, dir, writeFile: async () => {}, readFile: async () => { throw new Error('no'); }, ...more }) as unknown as Source;

describe('the log in an opened folder', () => {
  test('an empty session makes no file; entries go beside the house and are read again; the house is not touched', async () => {
    const dir = new Dir(); dir.files.set('home.yaml', 'house: Home\n');
    const s = await measureStoreFor(opened(dir), 'Home');
    expect([s.local, s.where]).toEqual([false, 'Kept in home.measure.yaml, beside the house.']);
    expect(await s.load()).toBe('');
    expect([...dir.files.keys()]).toEqual(['home.yaml']);
    await s.append([reading('south', 7.7)]);
    await s.append([reading('east', 5.7)]);
    const again = await measureStoreFor(opened(dir), 'Home');
    expect(values(await again.load())).toEqual([['south', 7.7, 'left'], ['east', 5.7, 'left']]);
    expect(dir.files.get('home.yaml')).toBe('house: Home\n');
  });
  test('what another program added meanwhile stays, and a line cut off by a crash is dropped', async () => {
    const dir = new Dir(); dir.files.set('home.yaml', '');
    const s = await measureStoreFor(opened(dir), 'Home');
    await s.append([reading('south', 7.7)]);
    dir.files.set('home.measure.yaml', dir.files.get('home.measure.yaml')! + `- ${JSON.stringify(reading('west', 5.7))}\n- {"k":"measure","tar`);
    const log = await s.append([reading('east', 5.6)]);
    expect(values(log).map((v) => v[0])).toEqual(['south', 'west', 'east']);
    expect(parseLog(dir.files.get('home.measure.yaml')!).dropped).toBe(0);
  });
  test('a project keeps it in private/', async () => {
    const root = new Dir(); root.files.set('home.yaml', '');
    const s = await measureStoreFor(opened(root, { project: { root } as any }), 'Home');
    expect(await s.load()).toBe('');
    expect(root.dirs.size).toBe(0);
    await s.append([reading('south', 7.7)]);
    expect(values(root.dirs.get('private')!.files.get('measure.yaml')!)).toEqual([['south', 7.7, 'left']]);
    expect(s.where).toContain('private/measure.yaml');
  });
  test('a write that fails is an error and keeps what was there', async () => {
    const dir = new Dir(); dir.files.set('home.yaml', '');
    const s = await measureStoreFor(opened(dir), 'Home');
    await s.append([reading('south', 7.7)]);
    dir.full = true;
    await expect(s.append([reading('east', 5.7)])).rejects.toThrow('the disk is full');
    expect(values(await s.load())).toEqual([['south', 7.7, 'left']]);
  });
});

describe('the log kept in this browser', () => {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let kept: Map<string, string>;
  beforeEach(() => {
    kept = new Map();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } } });
  });
  afterEach(() => { if (had) Object.defineProperty(globalThis, 'localStorage', had); else delete (globalThis as any).localStorage; });
  const single = (name = 'house.yaml'): Source => ({ name, label: '', readFile: async () => { throw new Error('no'); } }) as Source;

  test('a single file: kept here, said so, and read again', async () => {
    const s = await measureStoreFor(single(), 'Home');
    expect([s.local, s.where]).toEqual([true, 'Kept only in this browser. Copy the log to move it to the computer.']);
    await s.append([reading('south', 7.7)]);
    await s.append([{ k: 'drop', target: 'south', what: 'wall.length', at }, reading('south', 7.6)]);
    expect(values(await (await measureStoreFor(single(), 'Home')).load())).toEqual([['south', 7.6, 'left']]);
  });
  test('two houses in files of one name do not share a log', async () => {
    await (await measureStoreFor(single(), 'Home')).append([reading('south', 7.7)]);
    expect(await (await measureStoreFor(single(), 'Cabin')).load()).toBe('');
  });
  test('full storage is an error, not a lost value', async () => {
    const s = await measureStoreFor(single(), 'Home');
    await s.append([reading('south', 7.7)]);
    (globalThis as any).localStorage.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
    await expect(s.append([reading('east', 5.7)])).rejects.toThrow('full');
    expect(values(await s.load())).toHaveLength(1);
  });
});

// #802, #803, #818: where a house lives and whether it is saved there, in words; which file a restored draft goes back
// to; and what a save compares with then.
import { expect, test } from 'bun:test';
import { baseHash } from '../src/app/draft-match.ts';
import { DiskConflict, DraftQueue, NotAllowed, readHouse, save, startedFrom, type Autosave, type Home, type HomeAt, type Source } from '../src/app/files.ts';
import { findHome, placesFor, type Opened } from '../src/app/home-find.ts';
import { homeLine, homeMore, homeState, lostWords, placeWords, savedWords, type HomeFacts } from '../src/app/home-words.ts';

const inCottage: Home = { file: 'house.yaml', folder: 'cottage', kind: 'folder' }, single: Home = { file: 'villa.yaml', kind: 'file' };
const handle = {} as FileSystemFileHandle;
const facts = (source: Partial<Source>, dirty = false, ha = false): HomeFacts => ({ source: { name: 'house.yaml', handle: null, ...source }, dirty, ha });

test('each place and state has its words', () => {
  const says = (f: HomeFacts, time?: string) => [homeState(f), homeLine(f, time)];
  expect(says(facts({ handle, home: inCottage }), '14:32')).toEqual(['saved', 'Saved to house.yaml in cottage · 14:32']);
  expect(says(facts({ handle, home: { ...inCottage, kind: 'server' } }))).toEqual(['saved', 'Saved to house.yaml in cottage']);
  expect(says(facts({ handle, home: single }))).toEqual(['saved', 'Saved to villa.yaml']);
  expect(says(facts({ handle, home: inCottage }, true), '14:32')).toEqual(['changed', 'Changes not saved yet · house.yaml in cottage']);
  for (const kind of ['folder', 'file', 'server'] as const) expect(says(facts({ home: { ...inCottage, kind } }, true))).toEqual(['lost', 'Not connected to its file']);
  expect(says(facts({ kept: { id: 'k' }, home: { ...inCottage, kind: 'browser' } }))).toEqual(['browser', 'Only in this browser']);
  expect(says(facts({ kept: { id: 'k' } }, true))).toEqual(['changed', 'Changes not saved yet']);
  expect(says(facts({ home: { ...inCottage, kind: 'browser' } }))).toEqual(['read', 'Opened from house.yaml in cottage, which this browser cannot change']);
  for (const dirty of [false, true]) expect(says(facts({}, dirty))).toEqual(['none', 'Not saved anywhere yet']);
  expect(says(facts({ handle, home: { file: 'house.yaml', kind: 'ha' } }, false, true), '14:32')).toEqual(['saved', 'Saved as the draft in Home Assistant · 14:32']);
  expect(says(facts({ handle, home: { file: 'house.yaml', kind: 'ha' } }, true, true))).toEqual(['changed', 'Changes not saved yet · the draft in Home Assistant']);
  expect(says(facts({ handle }, false, true))).toEqual(['none', 'Not saved as a draft in Home Assistant yet']);
  expect(says(facts({ handle }))).toEqual(['saved', 'Saved to house.yaml']);      // a host page's own file
});

test('only a house at its home is ever called saved', () => {
  const sources: Partial<Source>[] = [{}, { home: inCottage }, { home: single }, { kept: { id: 'k' } }, { home: { ...inCottage, kind: 'browser' } }];
  for (const s of sources) for (const dirty of [false, true]) expect(homeLine(facts(s, dirty), '14:32')).not.toMatch(/^Saved/);
  for (const s of [{ handle, home: inCottage }, { handle, home: single }]) expect(homeLine(facts(s, true))).not.toMatch(/^Saved/);
  expect(homeMore(facts({}))).toContain('kept as a draft');
});

test('a save names the place, and says when the house has moved there', () => {
  expect(savedWords(inCottage)).toBe('Saved to house.yaml in cottage');
  expect(savedWords(single, { moved: true })).toBe('Saved to villa.yaml. This house now lives there.');
  expect(savedWords(inCottage, { newer: true })).toBe('Saved to house.yaml in cottage. Newer edits are not saved yet.');
  expect(savedWords({ file: 'house.yaml', kind: 'ha' })).toBe('Saved as the draft in Home Assistant');
  expect(placeWords(single)).toBe('villa.yaml');
});

const at: HomeAt = { kind: 'folder', handle: {} as FileSystemDirectoryHandle, file: 'house.yaml' };
test('what connects a lost house again', () => {
  expect(lostWords(inCottage, { why: 'refused', at })).toMatchObject({ title: 'This house lives in house.yaml in cottage', act: 'Reconnect to cottage', pick: false });
  expect(lostWords(inCottage, { why: 'refused', at, again: true })).toMatchObject({ act: 'Choose the folder again…', pick: true });
  expect(lostWords(inCottage, { why: 'gone', at })).toMatchObject({ act: 'Choose the folder again…', pick: true });
  expect(lostWords(single, { why: 'gone', at: { ...at, kind: 'file' } })).toMatchObject({ act: 'Choose the file again…', pick: true });
  expect(lostWords(inCottage, { why: 'unsure' })).toMatchObject({ act: 'Reconnect to cottage', pick: true });
});

// --- which file a draft goes back to -----------------------------------------------------------------
const text = 'house: A\n', base = baseHash(text);
const draft = (o: Partial<Autosave> = {}): Autosave => ({ id: 'd', text: 'house: B\n', name: 'house.yaml', label: 'cottage/house.yaml', time: 1, base, ...o });
/** A folder whose permission is `now`, and `then` once asked. */
function dir(now: string, then = now) {
  const asked: string[] = [];
  return { asked, handle: { queryPermission: async () => now, requestPermission: async (o: { mode: string }) => { asked.push(o.mode); return now = then; } } as unknown as FileSystemDirectoryHandle };
}
const opens = (now: string | Error, project?: string) => async (): Promise<Opened> => {
  if (now instanceof Error) throw now;
  return { text: now, source: { name: 'house.yaml', label: 'x', handle, readFile: async () => new Uint8Array(), ...(project ? { project: { id: project, name: 'P', house: 'house.yaml' } } : {}) } };
};
const none = async () => [];
const entry = (folder: string, h: FileSystemDirectoryHandle, projectId?: string) => ({ kind: 'folder' as const, handle: h, folder, file: 'house.yaml', ...(projectId ? { projectId } : {}) });

test('a draft goes back to the folder it remembers, asked for writing on the click', async () => {
  const d = dir('prompt', 'granted'), mine = draft({ home: inCottage, at: { ...at, handle: d.handle } });
  expect(await findHome(mine, false, none, opens(text))).toMatchObject({ kind: 'lost', lost: { why: 'refused' } });
  expect(d.asked).toEqual([]);                    // looking never asks
  expect(await findHome(mine, true, none, opens(text))).toMatchObject({ kind: 'home', exact: true });
  expect(d.asked).toEqual(['readwrite']);
});

test('changed, refused, gone and unreadable are told apart', async () => {
  const mine = (h: FileSystemDirectoryHandle) => draft({ home: inCottage, at: { ...at, handle: h } });
  expect(await findHome(mine(dir('granted').handle), true, none, opens('house: C\n'))).toMatchObject({ kind: 'home', exact: false });
  expect(await findHome(mine(dir('prompt', 'denied').handle), true, none, opens(text))).toMatchObject({ kind: 'lost', home: inCottage, lost: { why: 'refused', at: { file: 'house.yaml' } } });
  expect(await findHome(mine(dir('granted').handle), true, none, opens(new DOMException('', 'NotFoundError')))).toMatchObject({ kind: 'lost', lost: { why: 'gone' } });
  expect(await findHome(mine(dir('granted').handle), true, none, opens(new Error('broken manifest')))).toMatchObject({ kind: 'lost', lost: { why: 'unsure' } });
  // another project stands there now
  expect(await findHome({ ...mine(dir('granted').handle), projectId: 'p1' }, true, none, opens('house: C\n', 'p2'))).toMatchObject({ kind: 'lost' });
});

test('older drafts are looked for in Open recent, by name; two of a name are never guessed between', async () => {
  const a = dir('prompt', 'granted'), b = dir('prompt', 'granted'), other = dir('prompt', 'granted');
  expect(await findHome(draft(), true, async () => [entry('barn', other.handle), entry('cottage', a.handle)], opens('house: C\n'))).toMatchObject({ kind: 'home', exact: false });
  expect(other.asked).toEqual([]);                // another folder's name: not asked for
  const two = async () => [entry('cottage', a.handle), entry('cottage', b.handle)];
  expect(await findHome(draft(), true, two, opens('house: C\n'))).toMatchObject({ kind: 'lost', home: inCottage, lost: { why: 'unsure' } });
  expect(await findHome(draft(), true, two, opens(text))).toMatchObject({ kind: 'home', exact: true });
  expect(await findHome(draft(), true, none, opens(text))).toEqual({ kind: 'lost', home: inCottage, lost: { why: 'unsure' } });
  expect(await findHome(draft({ label: 'Villa', projectId: 'p1' }), true, async () => [entry('cottage', a.handle, 'p1')], opens(text, 'p1'))).toMatchObject({ kind: 'home' });
  expect((await findHome(draft({ label: 'house.yaml' }), true, none, opens(text)))).toMatchObject({ kind: 'lost', home: { file: 'house.yaml', kind: 'file' } });
});

test('a draft that never had a file has no home to lose', async () => {
  for (const d of [draft({ base: undefined }), draft({ home: null }), draft({ label: 'new house' }), draft({ label: 'example: villa' }), draft({ kept: 'k', home: inCottage }), draft({ home: { ...inCottage, kind: 'browser' } }), draft({ home: { file: 'house.yaml', kind: 'ha' } })]) {
    expect(await findHome(d, true, none, opens(text))).toEqual({ kind: 'none' });
  }
  expect(placesFor(draft({ home: null }), [entry('cottage', dir('granted').handle)])).toEqual({ ask: [], quiet: [] });
});

test("a house of the local server is never looked for in Open recent, nor asked about", async () => {
  const d = dir('prompt', 'granted'), served = { house: 'cottage', place: 'p' };
  expect(await findHome(draft({ served }), true, async () => [entry('cottage', d.handle)], opens(text))).toEqual({ kind: 'lost', home: { file: 'house.yaml', folder: 'cottage', kind: 'server' }, lost: { why: 'server', served } });
  expect(d.asked).toEqual([]);
  expect(lostWords({ ...inCottage, kind: 'server' }, { why: 'server', served })).toMatchObject({ act: 'Reconnect to cottage', pick: false, text: expect.stringContaining('Start the server') });
});

// --- what a save compares with ------------------------------------------------------------------------
function disk(now: string) {
  const file = { now, name: 'house.yaml', getFile: async () => ({ text: async () => file.now }),
    createWritable: async () => { let next = ''; return { write: async (x: string) => { next += x; }, close: async () => { file.now = next; } }; } };
  return { file, handle: file as unknown as FileSystemFileHandle, source: { name: 'house.yaml', label: 'x', handle: file, readFile: async () => new Uint8Array() } as unknown as Source };
}

test('a restored draft is compared with what it started from, not with what the file holds now', async () => {
  for (const baseText of [text, undefined]) {
    const d = disk('house: changed elsewhere\n');
    await readHouse(d.handle);
    expect(startedFrom(d.handle, base, baseText)).toBe(false);
    const refused = await save(d.source, 'house: B\n').catch((e) => e);
    expect(refused).toBeInstanceOf(DiskConflict);
    expect(refused.diskText).toBe('house: changed elsewhere\n');
    expect(d.file.now).toBe('house: changed elsewhere\n');
    // back as it was: nothing to ask
    d.file.now = text;
    expect((await save(d.source, 'house: B\n')).kind).toBe('written');
    expect(d.file.now).toBe('house: B\n');
    expect((await save(d.source, 'house: C\n')).kind).toBe('written');
  }
  const same = disk(text);
  await readHouse(same.handle);
  expect(startedFrom(same.handle, base, undefined)).toBe(true);
  // a stored text that is not the draft's start is not believed
  const odd = disk('house: X\n');
  expect(startedFrom(odd.handle, base, 'house: X\n')).toBe(false);
  expect(await save(odd.source, 'house: B\n').catch((e) => e)).toBeInstanceOf(DiskConflict);
});

test('a refusal says what to do next', async () => {
  const d = disk(text);
  Object.assign(d.file, { queryPermission: async () => 'prompt', requestPermission: async () => 'denied' });
  const e = await save(d.source, 'house: B\n').catch((x) => x);
  expect(e).toBeInstanceOf(NotAllowed);
  expect(e.message).toContain('Press Save again');
  expect(d.file.now).toBe(text);
});

test('the draft remembers its home, and a lost one keeps it', async () => {
  const saved: Autosave[] = [];
  const q = new DraftQueue({ async write(a) { saved.push(a); }, async clear() {} });
  q.open();
  const readFile = async () => new Uint8Array();
  q.update('house: B\n', { name: 'house.yaml', label: 'x', handle: null, readFile, home: inCottage, lost: { why: 'refused', at } }, base, text);
  await q.flush();
  q.update('house: C\n', { name: 'house.yaml', label: 'new house', readFile });
  await q.flush();
  const served = { house: 'cottage', place: 'p' };
  q.update('house: D\n', { name: 'house.yaml', label: 'x', handle: null, readFile, home: { ...inCottage, kind: 'server' }, lost: { why: 'server', served } }, base, text);
  await q.flush();
  expect(saved.map((a) => [a.home, a.at, a.served])).toEqual([[inCottage, at, undefined], [null, undefined, undefined], [{ ...inCottage, kind: 'server' }, undefined, served]]);
});

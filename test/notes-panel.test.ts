// #396: the editor's Wishes list: one wish at a time over the same register as `home-studio notes`, never written over
// another program's change, about the right thing of the house, and left out of everything that is shared.
import { expect, test } from 'bun:test';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runNotes } from '../src/cli/notes.ts';
import { looseToProject } from '../src/cli/archive.ts';
import { handleWishes } from '../src/app/wishes-api.ts';
import { servedHouseFile } from '../src/app/server.ts';
import { twinElements } from '../src/build.ts';
import { HouseDocument } from '../src/core/document.ts';
import { editedWish, newWish, openWishes, swapWish } from '../src/core/notes.ts';
import { selectionTarget, wishTarget, type Lookup, type TwinElement } from '../src/core/wish-targets.ts';
import { isPrivateName } from '../src/io/project-deps.ts';
import { isPrivatePath, openProject } from '../src/io/project.ts';
import { registerOf, updateRegister } from '../src/io/register-file.ts';

const fixture = join(import.meta.dir, 'fixtures/notes/register.json');
const temp = () => mkdtempSync(join(tmpdir(), 'hs-wishes-'));
const house = (d: string) => writeFileSync(join(d, 'house.yaml'), 'house: Demo\nfloors: []\n');
const server = { requestIP: () => ({ address: '127.0.0.1', family: 'IPv4', port: 1 }) } as never;
const api = async (dir: string, body?: unknown) => {
  const own = { host: 'localhost:1', origin: 'http://localhost:1' };
  const r = await handleWishes(new Request('http://localhost:1/api/wishes?house=demo', body === undefined ? { headers: own }
    : { method: 'POST', headers: { ...own, 'content-type': 'application/json' }, body: JSON.stringify(body) }), server, dir);
  return { status: r.status, data: await r.json() as any };
};

test('one wish at a time: unknown fields kept, a changed one refused, undo swaps back', () => {
  const reg = JSON.parse(readFileSync(fixture, 'utf8'));
  const front = reg.items['door:ground:front'].requests[0];
  const done = editedWish(front, { reply: ' Black it is ', done: true });
  const next = swapWish(reg, 'door:ground:front', front, done) as any;
  expect(next.items['door:ground:front'].requests[0]).toEqual({ ...front, replies: ['Black it is'], status: 'done' });
  expect(next.custom).toEqual({ kept: true });
  expect(openWishes(next).map((w) => w.el)).toEqual(['wall:ground:3']);
  expect(swapWish(next, 'door:ground:front', done, front)).toEqual(reg);
  expect(() => swapWish(next, 'door:ground:front', front, done)).toThrow(/changed/);
  expect(() => swapWish(reg, '__proto__', null, front)).toThrow();
  const added = swapWish(null, 'floor:ground:hall', null, newWish('A hook', [1, 2, 0], '2026-12-25T10:00'));
  expect(added).toEqual({ version: 1, items: { 'floor:ground:hall': { requests: [{ text: 'A hook', at: [1, 2, 0], created: '2026-12-25T10:00', status: 'open' }] } } });
  expect(swapWish(added, 'floor:ground:hall', (added.items as any)['floor:ground:hall'].requests[0], null)).toEqual({ version: 1, items: {} });
});

test('the editor and the command line read each other, and neither writes over the other', async () => {
  const d = temp(); house(d);
  try {
    expect((await api(d)).data).toEqual({ wishes: [], file: 'register.json', exists: false });
    copyFileSync(fixture, join(d, 'register.json'));
    const seen = (await api(d)).data.wishes;
    expect(seen.map((w: any) => w.text)).toEqual(['The door is black with a glass strip', 'Make the wall brick red']);
    // the command line asks a question after the editor read the list
    expect(await runNotes(['ask', 'r1', 'Which side?', '--register', join(d, 'house.yaml')], { print: () => {} })).toBe(0);
    const stale = await api(d, { op: 'done', el: seen[0].el, wish: seen[0].wish });
    expect(stale.status).toBe(409);
    expect(stale.data.wishes[0].replies).toEqual(['Agent: Which side?']);
    const now = stale.data.wishes[0];
    const replied = await api(d, { op: 'reply', el: now.el, wish: now.wish, text: 'The left' });
    expect(replied.data.wishes[0].replies).toEqual(['Agent: Which side?', 'The left']);
    // another program changes another wish: undo still goes through and keeps it
    expect(await runNotes(['done', 'r2', 'Set', '--register', d], { print: () => {} })).toBe(0);
    const undone = await api(d, { op: 'undo', ...replied.data.undo });
    expect(undone.status).toBe(200);
    expect(undone.data.wishes.map((w: any) => w.replies)).toEqual([['Agent: Which side?']]);
    const added = await api(d, { op: 'add', el: 'floor:ground:hall', text: 'A hook', at: [1, 2, 0] });
    expect(added.data.wishes.map((w: any) => w.text)).toContain('A hook');
    expect((await api(d, { op: 'undo', ...added.data.undo })).data.wishes).toHaveLength(1);
    const after = JSON.parse(readFileSync(join(d, 'register.json'), 'utf8'));
    expect(after.custom).toEqual({ kept: true });
    expect(after.items['wall:ground:3'].requests[0]).toMatchObject({ status: 'done', replies: ['Agent: Set'] });
    writeFileSync(join(d, 'register.json'), 'not json');
    expect((await api(d)).status).toBe(422);
    expect((await api(d, { op: 'add', el: 'x', text: 'y' })).status).toBe(422);
    expect(readFileSync(join(d, 'register.json'), 'utf8')).toBe('not json');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('a change made while the register is being written is read again, not written over', () => {
  const d = temp(), path = join(d, 'register.json');
  try {
    writeFileSync(path, '{"items":{}}');
    let times = 0;
    updateRegister(path, (now: any) => {
      if (!times++) writeFileSync(path, '{"items":{},"other":1}');
      return { ...now, mine: 2 };
    });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ items: {}, other: 1, mine: 2 });
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('only this computer and this editor may read or write them', async () => {
  const d = temp(); house(d);
  try {
    const ask = (headers: Record<string, string>, ip = '127.0.0.1') => handleWishes(new Request('http://localhost:1/api/wishes?house=demo', { headers }),
      { requestIP: () => ({ address: ip }) } as never, d);
    expect((await ask({ host: 'localhost:1' }, '192.168.1.9')).status).toBe(403);
    expect((await ask({ host: 'localhost:1', origin: 'http://elsewhere.example' })).status).toBe(403);
    expect((await ask({ host: 'localhost:1' })).status).toBe(200);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('the register is private: not served, not exported, kept private in a project', () => {
  const d = temp(); house(d);
  try {
    copyFileSync(fixture, join(d, 'register.json'));
    expect(registerOf(d)).toEqual({ path: join(d, 'register.json'), name: 'register.json' });
    for (const p of ['register.json', 'out/register.json', 'private/register.json']) expect(isPrivateName(p)).toBe(true);
    expect(isPrivateName('models/register.json.png')).toBe(false);
    expect(isPrivatePath(openProject(d), 'register.json')).toBe(true);
    expect(servedHouseFile('demo/register.json', new Map([['demo', d]]))).toBeNull();
    expect(servedHouseFile('demo/house.yaml', new Map([['demo', d]]))).not.toBeNull();
    const files = new Map([['hstudio.json', new Uint8Array()], ['house.yaml', new TextEncoder().encode('house: Demo\n')], ['register.json', new Uint8Array([1])]]);
    const out = looseToProject('Demo', 'house.yaml', files).map((f) => f.path);
    expect(out).toContain('private/register.json');
    expect(out).not.toContain('assets/register.json');
    const two = looseToProject('Demo', 'house.yaml', new Map([...files, ['out/register.json', new Uint8Array([2])]]));
    const got = (path: string) => [...two.find((f) => f.path === path)!.bytes];
    expect([got('private/register.json'), got('private/register-out.json')]).toEqual([[1], [2]]);
    mkdirSync(join(d, 'p.hstudio/private'), { recursive: true });
    writeFileSync(join(d, 'p.hstudio/project.yaml'), 'format: home-studio-project\nversion: 1\nid: p\n');
    writeFileSync(join(d, 'p.hstudio/house.yaml'), 'house: Demo\n');
    expect(registerOf(join(d, 'p.hstudio')).name).toBe('private/register.json');
    expect(existsSync(registerOf(join(d, 'p.hstudio')).path)).toBe(false);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('a wish is about the door, window, room or thing its id names, and a selection gives the same id', () => {
  const doc = HouseDocument.parse(readFileSync(join(import.meta.dir, '../examples/small-villa/house.yaml'), 'utf8'));
  const l: Lookup = { raw: doc.raw(), elements: twinElements(doc.house()) as unknown as TwinElement[], findItem: (uid) => doc.findItem(uid) };
  const kitchen = l.elements.find((e) => e.id === 'window:ground:kitchen:e1')!;
  const win = wishTarget(l, kitchen.id)!;
  expect(win.ref).toMatch(/^ground\.walls\[3\]\.openings\[\d+\]$/);
  const [, wall, index] = /^(.*)\.openings\[(\d+)\]$/.exec(win.ref)!;
  expect(selectionTarget(l, { kind: 'opening', wall, index: Number(index) })!.id).toBe(kitchen.id);
  const door = wishTarget(l, 'door:front-door')!;
  expect(door.ref).toBe('ground.walls[4].openings[0]');
  expect(selectionTarget(l, { kind: 'opening', wall: 'ground.walls[4]', index: 0 })!.id).toBe('door:front-door');
  const room = wishTarget(l, l.elements.find((e) => e.kind === 'floor')!.id)!;
  expect(selectionTarget(l, { kind: 'room', src: room.ref })!.id).toBe(room.id);
  const uid = String((doc.house().floors[0]!.furniture[0] as any).uid);
  expect(wishTarget(l, uid)!.floor).toBe(doc.house().floors[0]!.id);
  expect(selectionTarget(l, { kind: 'item', uid })!.id).toBe(uid);
  expect(wishTarget(l, 'door:no-such-door')).toBeNull();
  expect(selectionTarget(l, { kind: 'wall', src: 'ground.walls[0]' })).toBeNull();
});

test('a new register is the owner\'s alone and stays so; one that is there keeps the access it has', () => {
  const d = temp(), path = join(d, 'register.json'), mode = () => statSync(path).mode & 0o777;
  try {
    const add = () => updateRegister(path, (now) => swapWish(now, 'floor:g:hall', null, newWish('A darker floor', null, '2026-12-25T10:00')));
    add(); expect(mode()).toBe(0o600);
    add(); expect(mode()).toBe(0o600);
    chmodSync(path, 0o640);
    add(); expect(mode()).toBe(0o640);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

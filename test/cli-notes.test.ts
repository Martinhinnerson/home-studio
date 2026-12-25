// #396: `notes` works through the wishes left in the viewer: register wishes (local) and a fake HA to-do list.
import { expect, test } from 'bun:test';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runNotes } from '../src/cli/notes.ts';
import { noteMeta, openWishes } from '../src/core/notes.ts';

const fixture = join(import.meta.dir, 'fixtures/notes/register.json');
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'hs-notes-')); copyFileSync(fixture, join(d, 'register.json')); return d; };
const run = async (argv: string[], deps = {}) => { const out: string[] = []; const code = await runNotes(argv, { print: s => out.push(s), ...deps }); return { code, out: out.join('\n') }; };

test('register wishes: listed in element order, answered, closed; unknown fields survive', async () => {
  const d = temp(), reg = join(d, 'register.json');
  try {
    const l = await run(['list', '--register', reg, '--json']);
    expect(l.code).toBe(0);
    const { wishes } = JSON.parse(l.out);
    expect(wishes.map((w: any) => [w.n, w.el, w.text])).toEqual([
      ['r1', 'door:ground:front', 'The door is black with a glass strip'], ['r2', 'wall:ground:3', 'Make the wall brick red']]);
    expect((await run(['ask', 'r1', 'Which', 'side', 'is', 'the', 'strip?', '--register', reg])).out).toBe('asked on: The door is black with a glass strip');
    expect((await run(['done', 'r2', 'Façade set to brick', '--register', reg])).code).toBe(0);
    const after = JSON.parse(readFileSync(reg, 'utf8'));
    expect(after.custom).toEqual({ kept: true });
    expect(after.items['wall:ground:3'].props).toEqual({ Paint: 'white' });
    expect(after.items['door:ground:front'].requests[0]).toMatchObject({ status: 'open', flag: 7, replies: ['Agent: Which side is the strip?'] });
    expect(after.items['wall:ground:3'].requests[0]).toMatchObject({ status: 'done', replies: ['Agent: Façade set to brick'] });
    expect(openWishes(after).map(w => w.n)).toEqual(['r1']);
    expect((await run(['done', 'r5', 'x', '--register', reg])).code).toBe(4);
    expect((await run(['done', '1', 'x', '--register', reg])).code).toBe(2);   // a to-do note without --todo
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('Home Assistant to-do notes: only get_items and update_item, with the machine line kept', async () => {
  const calls: { url: string; body: any; auth: string | null }[] = [];
  const items = [
    { uid: 'a1', summary: 'Black front door', status: 'needs_action', description: 'el=door:ground:front obj=Front_door src=- floor=ground room=hall at=4,0,1 view=ground cam=0,0,0,0,0,0' },
    { uid: 'b2', summary: 'Added by hand', status: 'needs_action', description: '' },
  ];
  const fake = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)), auth: new Headers(init.headers).get('authorization') });
    if (url.includes('get_items')) return new Response(JSON.stringify({ service_response: { 'todo.house_model': { items } } }));
    return new Response('[]');
  }) as unknown as typeof fetch;
  const deps = { fetch: fake, ha: { url: 'http://ha.test:8123', token: 'secret', source: 'env' as const } };
  const l = await run(['list', '--todo', 'todo.house_model'], deps);
  expect(l.out).toContain('1. Black front door\n   el=door:ground:front obj=Front_door src=- room=hall floor=ground at=4,0,1');
  expect(l.out).toContain('2. Added by hand\n   (no place');
  expect(l.out).not.toContain('secret');
  expect((await run(['done', '1', 'Door made black', '--todo', 'todo.house_model'], deps)).code).toBe(0);
  const upd = calls.at(-1)!;
  expect(upd.url).toBe('http://ha.test:8123/api/services/todo/update_item');
  expect(upd.auth).toBe('Bearer secret');
  expect(upd.body).toEqual({ entity_id: 'todo.house_model', item: 'a1', status: 'completed', description: `${items[0].description}\nAgent: Door made black` });
  expect(noteMeta(upd.body.description).el).toBe('door:ground:front');
  expect(calls.every(c => /\/api\/services\/todo\/(get_items\?return_response|update_item)$/.test(c.url))).toBe(true);
  expect((await run(['list', '--todo', 'todo.house_model'], { ha: null })).code).toBe(1);
  expect((await run(['list', '--todo', 'light.x'], deps)).code).toBe(2);
});

test('list --shots: a picture per register wish, never without a house or a register', async () => {
  const d = temp(), reg = join(d, 'register.json'), asked: any[] = [];
  const draw = async (wishes: any[], o: any) => { asked.push([wishes.map((w) => w.n), o]); return wishes.map((w, i) => ({ picture: join(o.dir, `${w.n}.png`), shows: i ? 'house' as const : 'spot' as const })); };
  try {
    copyFileSync(join(import.meta.dir, 'fixtures/viewer/small-villa/house.yaml'), join(d, 'house.yaml'));
    const l = await run(['list', '--register', join(d, 'house.yaml'), '--shots', join(d, 'p'), '--states', 's.yaml'], { draw });
    expect(l.code).toBe(0);
    expect(l.out).toContain(`picture: ${join(d, 'p', 'r1.png')}\n`);
    expect(l.out).toContain('r2.png (the whole house');
    expect(asked).toEqual([[['r1', 'r2'], { house: join(d, 'house.yaml'), dir: join(d, 'p'), states: 's.yaml' }]]);
    const j = JSON.parse((await run(['list', '--register', reg, '--house', join(d, 'house.yaml'), '--shots', d, '--json'], { draw })).out);
    expect(j.wishes[0]).toMatchObject({ n: 'r1', picture: join(d, 'r1.png'), shows: 'spot' });
    expect((await run(['list', '--register', reg, '--shots', d], { draw })).code).toBe(2);                    // which house?
    expect((await run(['list', '--todo', 'todo.x', '--shots', d], { draw })).code).toBe(2);
    expect((await run(['done', 'r1', 'x', '--register', reg, '--shots', d], { draw })).code).toBe(2);
    expect((await run(['list', '--register', reg, '--states', 's.yaml'], { draw })).code).toBe(2);
    expect(asked.length).toBe(2);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

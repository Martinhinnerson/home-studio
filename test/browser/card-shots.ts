// Pictures of the card on made-up states (#396): bun test/browser/card-shots.ts (installed Chrome or CHROME_PATH). A lamp
// lit, a door open and a blind half down must show in the pixels, the same states must give the same picture, and a
// Home Assistant that is configured is never asked anything. KEEP_PNG=<folder> keeps the pictures.
import { strict as assert } from 'node:assert';
import { mkdtemp, readFile, rm, stat, writeFile, copyFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deadline, track } from './guard.ts';   // the command starts and closes its own Chrome through src/cli/chrome.ts
deadline(280_000);
import { readPng } from '../../src/io/png-read.ts';
import { runNotes } from '../../src/cli/notes.ts';
import { runPreview } from '../../src/cli/preview.ts';

const dir = await mkdtemp(join(tmpdir(), 'card-shots-')), house = join(dir, 'house.yaml');
const asked: string[] = [];
const ha = track(Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(req) { asked.push(new URL(req.url).pathname); return new Response('{}'); } }));
process.env.HA_URL = `http://127.0.0.1:${ha.port}`; process.env.HA_TOKEN = 'not-to-be-read';

// the coverings room with a lamp, and a door with a contact in the wall the camera looks at
const source = await readFile(join(import.meta.dir, '../fixtures/coverings/house.yaml'), 'utf8');
await writeFile(house, source.replace('{from: [10, 4], to: [10, 0], outer: true}', '{from: [10, 4], to: [10, 0], outer: true, openings: [{type: door, id: side, offset: 2.4, width: 0.9, entity: binary_sensor.test_door}]}')
  + '    lamps:\n      - {id: ceiling, type: pendant, at: [5, 2], entity: light.test_lamp}\n'
  + 'views:\n  - {id: north, floor: main, camera: {position: [5, -9, 8], target: [5, 3.5, 1.2]}}\n');

type Picture = ReturnType<typeof readPng> & { bytes: Buffer };
const picture = async (f: string): Promise<Picture> => { const bytes = await readFile(f); return { ...readPng(bytes), bytes }; };
/** How many pixels differ clearly, and how much brighter `b` is on average (0..255). */
function compare(a: Picture, b: Picture) {
  assert.deepEqual([a.width, a.height], [b.width, b.height]);
  const n = a.width * a.height, step = 4;
  let changed = 0, sum = 0;
  for (let i = 0; i < n; i++) {
    let d = 0;
    for (let c = 0; c < 3; c++) { const x = b.rgba[i * step + c]! - a.rgba[i * step + c]!; d = Math.max(d, Math.abs(x)); sum += x / 3; }
    if (d > 24) changed++;
  }
  return { changed, brighter: sum / n };
}

try {
  let run = 0;
  const shoot = async (states: string, shots: string[], start = '12:00') => {
    const f = join(dir, `s${++run}.yaml`), out = join(dir, `p${run}`);
    await writeFile(f, `date: 2026-06-21\nstart: "${start}"\nstates: {${states}}\n`);
    let summary: any;
    const from = Date.now();
    await runPreview([house, '--states', f, '--out', out, '--width', '640', '--profile', 'draft', ...shots.flatMap((s) => ['--shot', s])], (s) => { summary = s; });
    console.log(`  ${states || 'nothing on'}: ${shots.length} in ${((Date.now() - from) / 1000).toFixed(1)}s`);
    assert.deepEqual(summary.shots.map((s: any) => s.settled ?? true), shots.map(() => true), 'the pictures came to rest');
    return { summary, pictures: await Promise.all(summary.shots.map((s: any) => picture(s.file))) as Picture[] };
  };
  const shots = ['view:north', 'door=item:main.walls[1]', 'whole=floor:main'];
  const day = await shoot('', shots), again = await shoot('', [...shots].reverse());
  assert.deepEqual(day.summary.shots.map((s: any) => s.name), ['view-north', 'door', 'whole']);
  assert.deepEqual([day.summary.states.date, day.summary.states.time], ['2026-06-21', '12:00']);
  assert.deepEqual([day.pictures[0]!.width, day.pictures[0]!.height], [640, 480]);
  for (let i = 0; i < 3; i++) assert(day.pictures[i]!.bytes.equals(again.pictures[2 - i]!.bytes), `${shots[i]}: the same states and shot give the same picture, whatever was drawn before it`);

  const world = await shoot('binary_sensor.test_door: on, cover.test_roller: {state: open, attributes: {current_position: 50}}, cover.test_curtain: closed, light.nowhere: on', shots);
  assert.deepEqual(world.summary.states.unknown, ['light.nowhere']);
  const blinds = compare(day.pictures[0]!, world.pictures[0]!), door = compare(day.pictures[1]!, world.pictures[1]!);
  assert(blinds.changed > 500, `a blind half down and a curtain drawn show: ${JSON.stringify(blinds)}`);
  assert(door.changed > 500, `the open door shows: ${JSON.stringify(door)}`);

  const dark = await shoot('', ['whole=floor:main'], '23:30'), lit = await shoot('light.test_lamp: on', ['whole=floor:main'], '23:30');
  const lamp = compare(dark.pictures[0]!, lit.pictures[0]!);
  assert(lamp.changed > 5000 && lamp.brighter > 3, `the lit lamp lights the room: ${JSON.stringify(lamp)}`);

  // a place and a lens of one's own (#931): the room whole, with its ceiling over it, and more of it the wider the lens
  const mean = (p: Picture, y0: number, y1: number) => { let r = 0, b = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = 200; x < 440; x++) { const i = (y * p.width + x) * 4; r += p.rgba[i]!; b += p.rgba[i + 2]!; n++; } return { r: r / n, b: b / n }; };
  const stood = await shoot('', ['in=camera:main:5,2,1.5,5,3.9,2.4,90', 'near=camera:outdoor:5,-9,1.6,5,2,1.4,25', 'far=camera:outdoor:5,-9,1.6,5,2,1.4,60']);
  assert.deepEqual(stood.summary.shots.map((s: any) => [s.name, s.floor, s.inside, s.camera.fov]), [['in', 'main', true, 90], ['near', 'outdoor', false, 25], ['far', 'outdoor', false, 60]]);
  const lid = mean(stood.pictures[0]!, 0, 60), sky = mean(stood.pictures[2]!, 0, 60);
  assert(lid.r > 120 && lid.b - lid.r < 25, `the ceiling is over it: ${JSON.stringify(lid)}`); assert(sky.b - sky.r > 25, `the sky is over the garden: ${JSON.stringify(sky)}`);
  assert(compare(stood.pictures[1]!, stood.pictures[2]!).changed > 50_000, 'the lens shows');
  let alone: any;
  await runPreview([house, '--camera', '5,-9,1.6', '--target', '5,2,1.4', '--fov', '60', '--width', '640', '--profile', 'draft', '--out', join(dir, 'alone.png')], (s) => { alone = s; });
  assert.deepEqual([alone.states.date, alone.shots[0].camera], ['2026-06-21', { position: [5, -9, 1.6], target: [5, 2, 1.4], fov: 60 }]);

  // a picture per wish, for the owner alone
  const register = join(dir, 'register.json'), wishes = join(dir, 'wishes');
  await writeFile(register, JSON.stringify({ items: { 'floor:main:studio': { requests: [{ text: 'A lighter floor', status: 'open' }, { text: 'Old', status: 'done' }] }, 'window:x': { requests: [{ text: 'Wider', at: [1, 4, 1.4], status: 'open' }] } } }));
  const lines: string[] = [];
  const notes = () => runNotes(['list', '--register', house, '--shots', wishes, '--json'], { print: (s) => lines.push(s) });
  assert.equal(await notes(), 0);
  const listed = JSON.parse(lines[0]!).wishes;
  assert.deepEqual(listed.map((w: any) => [w.n, w.shows]), [['r1', 'thing'], ['r2', 'spot']]);
  const [r1, r2] = await Promise.all(listed.map((w: any) => picture(w.picture))) as [Picture, Picture];
  assert(compare(r1, r2).changed > 50_000, 'each wish has its own view');
  assert.equal((await stat(listed[0].picture)).mode & 0o777, 0o600);
  const quiet = console.error; console.error = () => {};
  try { assert.equal(await notes(), 1, 'never over a picture that is there'); } finally { console.error = quiet; }

  assert.deepEqual(asked, [], 'Home Assistant was never asked');
  if (process.env.KEEP_PNG) {
    await mkdir(process.env.KEEP_PNG, { recursive: true });
    for (const [n, f] of [['day', 'p1/view-north'], ['blinds', 'p3/view-north'], ['door-shut', 'p1/door'], ['door-open', 'p3/door'], ['dark', 'p4/whole'], ['lit', 'p5/whole'], ['stood-in', `p${run}/in`], ['stood-near', `p${run}/near`], ['stood-far', `p${run}/far`], ['r1', 'wishes/r1'], ['r2', 'wishes/r2']]) await copyFile(join(dir, f + '.png'), join(process.env.KEEP_PNG, n + '.png'));
  }
  console.log(`card-shots: ok (blinds ${blinds.changed} px, door ${door.changed} px, lamp ${lamp.changed} px)`);
} finally { ha.stop(true); await rm(dir, { recursive: true, force: true }); }

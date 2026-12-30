// #396: made-up states for pictures of the card, and what each picture shows; without Chrome (test/browser/card-shots.ts
// draws them). The states never come from, or go to, Home Assistant.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { readScenario } from '../src/core/scenario.ts';
import { loadHouse } from '../src/core/index.ts';
import type { Twin } from '../src/viewer/contract.ts';
import { cardWorld, freshFiles, parseShot, wishShots, writeNew } from '../src/cli/card-shots.ts';
import { cardSource, CardStatesError, readCardStates } from '../src/cli/card-states.ts';
import { runPreview } from '../src/cli/preview.ts';
import { viewerFixture } from './fixtures/viewer/build.ts';

const ROOT = resolve(import.meta.dir, '..');
const HOUSE = join(import.meta.dir, 'fixtures/viewer/small-villa/house.yaml');
const dir = mkdtempSync(join(tmpdir(), 'hs-card-shots-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const place = { latitude: 55, longitude: 13, timeZone: 'UTC' }, day = new Date('2026-06-21T12:00:00Z');
const twin = { floors: {}, lamps: [{ entity: 'light.hall', floor: 'g' }], devices: [{ entity: 'cover.blind', kind: 'covering', floor: 'g' }, { entity: 'binary_sensor.door', kind: 'door', floor: 'g', object: 'Door' }],
  rooms: [{ key: 'hall', floor: 'g', temperature: 'sensor.hall_temperature' }] } as unknown as Twin;
const bound = ['light.hall', 'cover.blind', 'binary_sensor.door', 'sensor.hall_temperature', 'media_player.tv', 'sensor.mode'];
const source = (states: Record<string, unknown>, more = {}) => cardSource(twin, bound, place, readCardStates({ states, ...more }, 'f'), 'f', day);
const refusal = (f: () => unknown): string => { try { f(); } catch (e) { expect(e).toBeInstanceOf(CardStatesError); return (e as Error).message; } throw new Error('not refused'); };

describe('a states file', () => {
  test('is a scenario file: plain states, states with attributes, YAML booleans', () => {
    const text = 'states:\n  light.hall: {state: on, attributes: {brightness: 90}}\n  binary_sensor.door: true\ndate: 2026-10-10\nstart: "20:30"\nweather: rain\ntimeline: [{at: "20:40", set: {light.hall: off}}]\n';
    const f = readCardStates(parse(text), 'f');
    expect(f).toEqual({ states: { 'light.hall': { state: 'on', attributes: { brightness: 90 } }, 'binary_sensor.door': { state: 'on' } }, date: '2026-10-10', minutes: 1230, weather: 'rain', ignored: ['timeline'] });
    // and the simulator reads the same file
    expect(readScenario(parse(text), 'f').states).toEqual({ 'light.hall': 'on', 'binary_sensor.door': 'on' });
  });

  test('says what is wrong with it, every state by name', () => {
    expect(refusal(() => readCardStates(['x'], 'f'))).toContain('states: {entity: state}');
    expect(refusal(() => readCardStates({ 'light.hall': 'on' }, 'f'))).toContain('entities go under states:');
    expect(refusal(() => readCardStates({ weather: 'hot' }, 'f'))).toContain('clear, cloudy, rain, snow');
    expect(refusal(() => readCardStates({ date: '2026-02-30' }, 'f'))).toContain('no date 2026-02-30');
    expect(refusal(() => readCardStates({ start: '25:10' }, 'f'))).toContain('25:10');
    const m = refusal(() => readCardStates({ states: { Hall: 'on', 'light.a': null, 'light.b': { brightness: 3, state: 'on' } } }, 'f'));
    expect(m).toContain('Hall not an entity id'); expect(m).toContain('light.a has no state'); expect(m).toContain('light.b takes state and attributes, not brightness');
  });

  test('values the viewer could not show are refused together, by name', () => {
    const m = refusal(() => source({ 'light.hall': 'bright', 'cover.blind': 50, 'sensor.hall_temperature': 'warm', 'binary_sensor.door': 'open' }));
    for (const e of ["light.hall cannot be 'bright'", "cover.blind cannot be '50'", 'current_position: 50', 'sensor.hall_temperature is measured', "binary_sensor.door cannot be 'open'"]) expect(m).toContain(e);
    expect(refusal(() => source({ 'cover.blind': { state: 'open', attributes: { current_position: 120 } } }))).toContain('0 to 100');
    expect(refusal(() => source({ 'cover.blind': { state: 'closed', attributes: { current_position: 40 } } }))).toContain('is closed at current_position 40');
    expect(refusal(() => source({ 'light.hall': { state: 'on', attributes: { rgb_color: 'red' } } }))).toContain('rgb_color');
    expect(refusal(() => source({ 'light.hall': { state: 'on', attributes: { rgbww_color: [0, 0, 0, 255] } } }))).toContain('rgbww_color');
    expect(source({ 'light.hall': 'unavailable', 'sensor.hall_temperature': 'unknown', 'sensor.mode': 'eco' }).unknown).toEqual([]);
  });

  test("what the house does not use is named and left out; the rest is Render's own start", () => {
    const { sim, unknown } = source({ 'light.hall': 'on', 'light.nowhere': 'on' });
    expect(unknown).toEqual(['light.nowhere']);
    const s = sim.snapshot();
    expect(s['light.nowhere']).toBeUndefined();
    expect([s['light.hall']!.state, s['binary_sensor.door']!.state, s['cover.blind']!.attributes.current_position, s['sensor.hall_temperature']!.state, s['media_player.tv']!.state]).toEqual(['on', 'off', 100, '21', 'off']);
    expect(sim.status).toBe('simulated');
  });

  test('a blind half down, a playing TV without its picture, and the time of day', () => {
    const { sim, ignored } = source({ 'cover.blind': { state: 'open', attributes: { current_position: 50 } }, 'media_player.tv': { state: 'playing', attributes: { media_title: 'News', entity_picture: 'http://ha.example/x' } } }, { date: '2026-12-21', start: '23:00', weather: 'snow' });
    const s = sim.snapshot();
    expect(s['cover.blind']!.attributes).toMatchObject({ current_position: 50, current_tilt_position: 50 });
    expect(s['media_player.tv']!.attributes).toEqual({ media_title: 'News' });
    expect(ignored).toEqual(['media_player.tv entity_picture']);
    expect(sim.now().toISOString()).toBe('2026-12-21T23:00:00.000Z');
    expect(s['sun.sun']!.state).toBe('below_horizon');
    expect(s['weather.forecast_home']!.state).toBe('snowy');
    // every state is as fresh as the simulated clock, or the layers would call it old
    expect(new Set(Object.values(s).map((x) => x.last_updated))).toEqual(new Set(['2026-12-21T23:00:00.000Z']));
    expect(source({ 'cover.blind': 'closed' }).sim.snapshot()['cover.blind']!.attributes.current_position).toBe(0);
  });

  test("the file's own weather entity replaces the simulated one", () => {
    const s = source({ 'weather.home': { state: 'pouring', attributes: { temperature: 4 } } }).sim.snapshot();
    expect(Object.keys(s).filter((e) => e.startsWith('weather.'))).toEqual(['weather.home']);
    expect(s['weather.home']!.attributes.temperature).toBe(4);
  });
});

describe('shots', async () => {
  const raw = parse(readFileSync(HOUSE, 'utf8'));
  raw.views = [{ id: 'evening', camera: { position: [4, -12, 9], target: [4, 3, 0] }, floor: 'ground', cutaway: true, layers: ['temperature'] }];
  const { house, document } = loadHouse(JSON.stringify(raw), { dir, lenient: true }), { twin } = await viewerFixture('small-villa');
  const shot = (s: string) => parseShot(s, house, twin, 4 / 3);

  test('a floor, a room, an item, a saved view and a camera', () => {
    expect(shot('all')).toEqual({ name: 'all', of: 'all', floor: 'all' });
    expect(shot('floor:upper')).toEqual({ name: 'floor-upper', of: 'floor:upper', floor: 'upper' });
    const k = shot('cook=room:ground/kitchen');
    expect([k.name, k.floor]).toEqual(['cook', 'ground']);
    expect(k.camera!.target[0]).toBeGreaterThan(6);                 // the kitchen is the east half
    expect(shot('item:ground:sofa:sofa').camera!.distance).toBeLessThan(k.camera!.distance);
    expect(shot('view:evening')).toMatchObject({ name: 'view-evening', floor: 'ground', cutaway: true, layers: ['temperature'], camera: { target: [4, 3, 0], azimuth: 180 } });
    expect(shot('camera:upper:4,-12,9,4,3,0')).toMatchObject({ floor: 'upper', camera: { target: [4, 3, 0], azimuth: 180 } });
  });

  test('what the house does not have is refused with what it has', () => {
    expect(() => shot('floor:attic')).toThrow('ground, upper');
    expect(() => shot('room:cellar')).toThrow('ground/kitchen');
    expect(() => shot('view:morning')).toThrow('evening');
    expect(() => shot('camera:ground:1,2')).toThrow('x,y,z,tx,ty,tz');
    expect(() => shot('kitchen')).toThrow('room:KEY');
    expect(() => shot('../x=all')).toThrow();                       // never a path
  });

  test('a wish: its spot, else the thing it is about, else the whole house', () => {
    const w = (el: string, at: number[] | null) => ({ n: 'r1', el, index: 0, text: 'x', at, created: null, replies: [] });
    const got = wishShots([w('window:ground:kitchen:e1', [10, 2.1, 1.5]), w('floor:upper:landing', [0, 0, 0]), w('ground:sofa:sofa', null), w('gone:thing', null), w('gone:thing', [3, 3, 3.5])],
      { house, twin, raw, findItem: (id) => document.findItem(id) ?? null }, 4 / 3);
    expect(got.map((s) => [s.floor, s.place])).toEqual([['ground', 'spot'], ['upper', 'thing'], ['ground', 'thing'], ['all', 'house'], ['upper', 'spot']]);
    expect(got[0]!.camera!.target).toEqual([10, 2.1, 1.5]);
  });

  test("the house's entities are known, and the clock is the house's", async () => {
    const f = join(dir, 'states.yaml');
    writeFileSync(f, 'date: 2026-10-10\nstart: "20:30"\nstates: {light.kitchen_spots: on, light.nope: on}\n');
    const world = await cardWorld({ house, raw, twin }, f);
    expect(world).toMatchObject({ date: '2026-10-10', time: '20:30', set: 1, unknown: ['light.nope'] });
    expect(world.states['light.kitchen_spots']!.state).toBe('on');
  });
});

describe('the command', () => {
  test('refuses what does not go together, before Chrome', async () => {
    const f = join(dir, 'ok.yaml'), out = join(dir, 'x.png');
    writeFileSync(f, 'states: {}\n');
    const run = (...a: string[]) => runPreview([HOUSE, ...a], () => {});
    await expect(run('--shot', 'all', '--out', out)).rejects.toThrow('--shot needs --states');
    await expect(run('--states', f, '--marks', '--out', out)).rejects.toThrow('--marks');
    await expect(run('--states', f, '--view', 'plan', '--out', out)).rejects.toThrow('--view');
    await expect(run('--states', f, '--shot', 'all', '--shot', 'outdoor', '--out', out)).rejects.toThrow('--out FOLDER');
    await expect(run('--states', f, '--out', join(dir, 'x.svg'))).rejects.toThrow('.png');
    await expect(run('--states', f, '--layers', 'walls', '--out', out)).rejects.toThrow('lighting, temperature');
    await expect(run('--states', f, '--shot', 'all', '--shot', 'all', '--out', dir)).rejects.toThrow('two pictures');
    writeFileSync(out, 'mine');
    await expect(run('--states', f, '--out', out)).rejects.toThrow('EEXIST');
    expect(readFileSync(out, 'utf8')).toBe('mine');
  });

  test('secret pictures are the owner’s alone and never replace a file', async () => {
    const path = join(dir, 'shots', 'r1.png');
    await writeNew([{ path, data: new Uint8Array([1]) }], true);
    expect([statSync(path).mode & 0o777, statSync(join(dir, 'shots')).mode & 0o777]).toEqual([0o600, 0o700]);
    await expect(freshFiles([path])).rejects.toThrow('EEXIST');
    await expect(writeNew([{ path, data: new Uint8Array([2]) }], true)).rejects.toThrow('EEXIST');
    expect([...readFileSync(path)]).toEqual([1]);
  });

  test('loads nothing that reaches Home Assistant or reads the saved connection', () => {
    const r = Bun.spawnSync([process.execPath, '-e', "for (const f of ['preview', 'card-shots', 'card-states', 'chrome']) await import(`./src/cli/${f}.ts`); console.log(JSON.stringify(Object.keys(require.cache)))"], { cwd: ROOT });
    const loaded: string[] = JSON.parse(r.stdout.toString());
    expect(loaded.some((f) => f.endsWith('src/cli/card-shots.ts'))).toBe(true);
    expect(loaded.filter((f) => f.includes('/src/ha/')).map((f) => f.slice(f.indexOf('/src/ha/')))).toEqual(['/src/ha/match.ts']);   // which entities a file names: text only
    expect(readFileSync(join(ROOT, 'src/ha/match.ts'), 'utf8')).not.toMatch(/\bfetch\(|WebSocket|node:|config\.ts/);
    expect(loaded.filter((f) => f.endsWith('src/app/server.ts'))).toEqual([]);
  });
});

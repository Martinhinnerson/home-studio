// `home-studio film` (#936): the way of the camera, its doors, scenes, light and words, the folder that lets it go on, and
// how frames are joined. No renderer, no ffmpeg and no Chrome.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from '../src/build.ts';
import { loadHouse } from '../src/core/index.ts';
import { pathsOf, viewsOf } from '../src/core/views.ts';
import { doorsOnTheWay, moveOf, openDoors } from '../src/film/doors.ts';
import { byHand, encoderIn, ffmpegArgs, findFfmpeg, JoinError } from '../src/film/join.ts';
import { pictureName, Pictures } from '../src/film/pictures.ts';
import { ask, baseOf, filmSeconds, framesOf, lightOf, openFloor, pathMoments, roomNames, scenesOf, shotsOf, spell, tourMoments, unease, viewNames, workOf, type Moment } from '../src/film/plan.ts';
import { middle } from '../src/film/worker.ts';
import { lay, lines, wordsSvg } from '../src/film/words.ts';
import { readPng } from '../src/io/png-read.ts';
import { writePng } from '../src/photo/image.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const HOUSE = `
house: Two rooms
site: {ground: false}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 4], outer: true}
      - {from: [8, 4], to: [0, 4], outer: true}
      - from: [0, 4]
        to: [0, 0]
        outer: true
        openings: [{type: door, offset: 1.5, width: 1, door: {name: Front door, hinge: start, opens: e}}]
      - from: [4, 0]
        to: [4, 4]
        openings:
          - {type: door, offset: 1.5, width: 1, style: pocket, door: {name: Middle door, hinge: start, opens: e}}
          - {type: door, offset: 3, width: 0.8, door: {name: Other door, hinge: start, opens: e}}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 4, 4]]}
      - {key: den, name: Den, rects: [[4, 0, 8, 4]]}
views:
  - {id: out, name: Outside, floor: all, camera: {position: [-6, 2, 1.6], target: [0, 2, 1.6], fov: 50}}
  - {id: hall, name: The hall, floor: ground, camera: {position: [2, 2, 1.6], target: [6, 2, 1.6], fov: 60}}
  - {id: den, name: The den, floor: ground, camera: {position: [6, 2, 1.6], target: [6, 3.5, 1.4]}}
  - {id: top, name: From above, floor: ground, camera: {position: [4, -6, 9], target: [4, 2, 0]}}
paths:
  - {id: walk, name: Walk in, duration: 10, views: [out, hall, den]}
  - {id: keys, keyframes: [{at: 0, camera: {position: [2, 1, 1.6], target: [2, 3, 1.6]}}, {at: 6, camera: {position: [3, 1, 1.6], target: [3, 3, 1.6]}}, {at: 8, camera: {position: [3, 3, 1.6], target: [3, 5, 1.6]}}]}
`;
const { house } = loadHouse(HOUSE), views = house.views!, [walk, keys] = house.paths!;
const at = (m: Moment) => m.camera.position, gap = (a: Moment, b: Moment) => Math.hypot(...[0, 1, 2].map((c) => at(a)[c]! - at(b)[c]!));
const root = mkdtempSync(join(tmpdir(), 'film-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('the way', () => {
  test('an eased leg can be undone', () => { for (const p of [0, 0.1, 0.5, 0.8, 1]) { const u = unease(p); expect(u * u * (3 - 2 * u)).toBeCloseTo(p); } });

  test('a walkthrough starts and ends at its views, at their eye height, and does not stop at one in the middle', () => {
    const m = pathMoments(house, walk!, 10);
    expect(m.length).toBe(100); expect(m.filter((x) => at(x)[0] > 0).every((x) => Math.abs(at(x)[1] - 2) < 1e-6)).toBe(true);      // straight through both doors
    [-6, 2, 1.6].forEach((v, c) => expect(at(m[0]!)[c]).toBeCloseTo(v)); [6, 2, 1.6].forEach((v, c) => expect(at(m.at(-1)!)[c]).toBeCloseTo(v));
    for (const x of m) expect(at(x)[2]).toBeCloseTo(1.6);
    const steps = m.slice(1).map((x, i) => gap(x, m[i]!)), straight = steps.slice(12, 48);
    expect(Math.max(...straight) / Math.min(...straight)).toBeLessThan(1.05);            // one speed on the straight
    expect(steps[0]!).toBeLessThan(straight[0]! / 3); expect(steps.at(-1)!).toBeLessThan(straight[0]! / 3);
  });
  test('no jerk where it turns', () => {
    const m = pathMoments(house, walk!, 30), way = (x: Moment) => Math.atan2(x.camera.target[1] - at(x)[1], x.camera.target[0] - at(x)[0]), speed = m.slice(1).map((x, i) => way(x) - way(m[i]!));
    expect(Math.max(...speed.slice(1).map((v, i) => Math.abs(v - speed[i]!)))).toBeLessThan(0.02);
  });
  test('it can be made longer; keyframes keep their own times', () => {
    expect(pathMoments(house, walk!, 10, 20).length).toBe(200);
    const m = pathMoments(house, keys!, 10);
    expect(m.length).toBe(80);
    expect(at(m[30]!)[0]).toBeCloseTo(2.5, 1);                                       // half the first leg after 3 of its 6 seconds
  });
  test('a path of one view stands still for a second', () => {
    const one = pathsOf([{ id: 'one', views: ['hall'] }], viewsOf(views))[0]!;
    expect(pathMoments(house, one, 5).map(at)).toEqual(Array(5).fill([2, 2, 1.6]));
  });
  test('the tour pauses, flies, and cuts to another floor', () => {
    const m = tourMoments(house, 10);
    expect(new Set(m.map((x) => x.take))).toEqual(new Set([0, 1]));                  // all -> ground is a cut
    expect(m.filter((x) => x.take === 0).every((x) => at(x)[0] === -6)).toBe(true);
    expect(m[0]!.view).toBe('out'); expect(m.at(-1)!.view).toBe('top');
  });
  test('what a view says comes along', () => expect(pathMoments(house, walk!, 10)[60]).toMatchObject({ floor: 'ground', view: 'hall' }));
});

describe('doors', () => {
  const m = pathMoments(house, walk!, 10);
  test('those the camera goes through, and no others', () => expect(doorsOnTheWay(house, m).map((d) => d.name).sort()).toEqual(['Front door', 'Middle door']));
  test('also with few frames, not across a cut, not from above', () => {
    expect(doorsOnTheWay(house, pathMoments(house, walk!, 1, 3)).length).toBe(2);
    const jump = [{ ...m[0]!, take: 0 }, { ...m.at(-1)!, take: 1 }];
    expect(doorsOnTheWay(house, jump)).toEqual([]);
    expect(doorsOnTheWay(house, m.map((x) => ({ ...x, camera: { ...x.camera, position: [at(x)[0], at(x)[1], 8] as [number, number, number] } })))).toEqual([]);
  });
  test('they stand open in what is built; the rest and the house stay as they were', async () => {
    const { nodes } = await build(house, { readFile: async () => { throw new Error('no models'); }, lenient: true, modelOnly: true }), before = JSON.stringify(house), doors = doorsOnTheWay(house, m), open = openDoors(nodes, doors);
    const find = (list: readonly SceneNode[], name: string): SceneNode[] => list.flatMap((n) => [...(n.extras?.role === 'door' && n.name.includes(name) ? [n] : []), ...find(n.children ?? [], name)]);
    const turned = (name: string) => (find(open, name)[0]!.rot ?? 0) - (find(nodes, name)[0]!.rot ?? 0);
    const front = doors.find((d) => d.name === 'Front door')!, leaf = ((find(open, 'Front door')[0]!.rot ?? 0) * Math.PI) / 180;
    expect(Math.abs(turned('Front door'))).toBeCloseTo(front.swing);
    expect(Math.cos(leaf)).toBeGreaterThan(0.9);                                     // the free end points east, into the hall
    expect(find(open, 'Middle door')[0]!.loc![0] - find(nodes, 'Middle door')[0]!.loc![0]).toBeLessThan(-0.7);
    expect(turned('Other door')).toBe(0);
    expect(JSON.stringify(house)).toBe(before);
  });
  test('one drawn ajar opens the rest of the way, an overhead one is out of sight', () => {
    const d = doorsOnTheWay(house, m).find((x) => x.name === 'Front door')!;
    expect(moveOf({ ...d, open: d.swing / 2 }, { role: 'door', swing: 80 })).toEqual({ turn: 40 });
    expect(moveOf({ ...d, overhead: true }, { role: 'door' })).toEqual({ away: true });
    expect(moveOf(d, { role: 'trim' })).toBeNull();
  });
});

describe('scenes, light and names', () => {
  const m = pathMoments(house, walk!, 10), tour = tourMoments(house, 10);
  test('a walkthrough is one scene; a floor seen from above its ceiling is another', () => {
    expect(scenesOf(house, m)).toMatchObject([{ open: null }]);
    expect(scenesOf(house, tour).map((s) => s.open)).toEqual([null, 'ground']);
    expect(openFloor(house, tour.at(-1)!)).toBe('ground');
    expect(scenesOf(house, tour).flatMap((s) => s.moments).sort((a, b) => a - b)).toEqual(tour.map((_, i) => i));
  });
  test('cuts to far away start a scene of their own', () => {
    const far = { ...m[0]!, take: 1, camera: { ...m[0]!.camera, position: [90, 0, 2] as [number, number, number] } };
    expect(scenesOf(house, [m[0]!, far]).length).toBe(2);
    expect(scenesOf(house, [m[0]!, { ...far, take: 0 }]).length).toBe(1);
  });
  test('the move asked of the renderer lands on the camera', () => {
    const s = scenesOf(house, m)[0]!, base = baseOf(s);
    for (const x of [m[0]!, m[50]!, m[99]!]) {
      // as the renderer does it (Camera3D.reframe): y up, the arm turned and scaled, the target moved
      const a = ask(base, x.camera), up = (v: readonly number[]) => [v[0]!, v[2]!, -v[1]!], t = up(base.target), e = up(base.position), arm = e.map((v, i) => v - t[i]!), r = Math.PI / 180;
      const az = Math.atan2(arm[0]!, arm[2]!) + a.yaw * r, el = Math.atan2(arm[1]!, Math.hypot(arm[0]!, arm[2]!)) + a.elevation * r, l = Math.hypot(...arm) * a.distance, to = [t[0]! + a.pan_x, t[1]! + a.pan_y, t[2]! + a.pan_z];
      const eye = [to[0]! + Math.sin(az) * Math.cos(el) * l, to[1]! + Math.sin(el) * l, to[2]! + Math.cos(az) * Math.cos(el) * l];
      up(x.camera.position).forEach((v, i) => expect(eye[i]).toBeCloseTo(v, 3)); up(x.camera.target).forEach((v, i) => expect(to[i]).toBeCloseTo(v, 3));
    }
  });
  test('more light indoors, coming on softly at the door', () => {
    const rooms = roomNames(house, m), light = lightOf(house, m, rooms, 6);
    expect(rooms[0]).toBeNull(); expect(rooms).toContain('Hall'); expect(rooms.at(-1)).toBe('Den');
    expect(light[0]).toBe(1); expect(light.at(-1)).toBe(6);
    expect(Math.max(...light.slice(1).map((v, i) => v / light[i]!))).toBeLessThan(1.4);
    expect(lightOf(house, tour, roomNames(house, tour), 6).at(-1)).toBe(1);          // an open floor has daylight
  });
  test('the renderer starts again only a few times while light and lens change', () => {
    const light = lightOf(house, m, roomNames(house, m), 6), shots = [...shotsOf(scenesOf(house, m)[0]!, m, light, 1280, 720).values()], starts = new Set(shots.map((x) => JSON.stringify(x.start)));
    expect(starts.size).toBeLessThan(m.length / 3);
    shots.forEach((x, i) => {
      expect(x.start.light * x.gain).toBeCloseTo(light[i]!, 1); expect(x.gain).toBeGreaterThan(0.92); expect(x.gain).toBeLessThan(1.08);
      expect(x.start.fov).toBeGreaterThanOrEqual(Math.floor(m[i]!.camera.fov * 100) / 100); expect(x.w).toBeLessThan(1280 * 1.15); expect(x.w % 2 + x.h % 2).toBe(0);
    });
    const still = tour.filter((x) => x.take === 0), s = scenesOf(house, still)[0]!;
    expect([...shotsOf(s, still, still.map(() => 1), 1280, 720).values()][0]).toMatchObject({ w: 1280, h: 720, gain: 1, start: { light: 1, fov: 50 } });
  });
  test('the middle of the sheet is kept', () => {
    const raw = new Uint8Array(4 * 4 * 4); for (let i = 0; i < 16; i++) raw.set([i, 100, 200, 255], i * 4);
    const p = readPng(middle(raw, 4, 4, 2, 2)); expect([0, 1, 2, 3].map((i) => p.rgba[i * 4 + 2])).toEqual([5, 6, 9, 10]); expect([...p.rgba.slice(0, 2)]).toEqual([200, 100]);
    expect(readPng(middle(raw, 4, 4, 2, 2, 1.07)).rgba[0]).toBe(206);
  });
  test('names of views', () => { expect(new Set(viewNames(views, walk!, m))).toEqual(new Set(['Outside', 'The hall', 'The den'])); expect(viewNames(views, keys!, pathMoments(house, keys!, 5))[0]).toBeNull(); });
  test('what stands still is one picture, and the time follows the work', () => {
    const w = workOf(scenesOf(house, tour), tour, tour.map(() => 1));
    expect(w.pictures).toBeLessThan(tour.length); expect(w.scenes).toBe(2);
    expect(filmSeconds(w, 1920, 1080, 8, false)).toBeGreaterThan(filmSeconds(w, 640, 360, 8, false));
    expect(filmSeconds(w, 640, 360, 8, false, 10)).toBeGreaterThan(w.pictures * 10);
    expect([spell(3), spell(600), spell(7200)]).toEqual(['3 s', '10 min', '2 h']);
  });
});

describe('words', () => {
  test('a card first, fading into the first picture; captions come and go', () => {
    const names = [...Array(20).fill('Hall'), ...Array(5).fill('Den'), ...Array(40).fill(null)], f = framesOf(65, 10, { card: { title: 'A house', text: '', seconds: 2 }, names });
    expect(f.length).toBe(85);
    expect(f[0]).toEqual({ moment: null, words: { card: { title: 'A house', text: '' }, alpha: 1 } });
    expect(f[19]!.moment).toBe(0); expect(f[19]!.words!.alpha).toBeLessThan(0.3);
    expect(f.slice(20).map((x) => x.moment)).toEqual(Array.from({ length: 65 }, (_, i) => i));
    expect(f[30]!.words).toMatchObject({ caption: 'Hall', alpha: 1 }); expect(f[20]!.words!.alpha).toBeLessThan(0.5);
    expect(f.some((x) => x.words?.caption === 'Den')).toBe(false);                    // half a second is too short to read
    expect(framesOf(3, 10)).toEqual([0, 1, 2].map((moment) => ({ moment, words: null })));
  });
  test('text is escaped, broken and made to fit', () => {
    expect(lines('one two three', 7)).toEqual(['one two', 'three']);
    const svg = wordsSvg({ card: { title: 'Å & <B> ' + 'very '.repeat(20), text: 'x' }, alpha: 1 }, 320, 180, 'Sans');
    expect(svg).toContain('Å &amp; &lt;B&gt;'); expect(svg.match(/<text/g)!.length).toBe(3);
    expect(wordsSvg({ card: null, caption: 'Kitchen', alpha: 1 }, 320, 180, 'Sans')).toContain('>Kitchen</text>');
  });
  test('laid over a picture by their opacity', () => {
    const red = writePng(2, 1, Uint8Array.of(200, 0, 0, 200, 0, 0)), white = writePng(2, 1, new Uint8Array(6).fill(255));
    expect([...readPng(lay(red, white, 0.5)).rgba.slice(0, 3)]).toEqual([228, 128, 128]);
    expect([...readPng(lay(null, white, 1)).rgba.slice(0, 3)]).toEqual([255, 255, 255]);
    expect(() => lay(writePng(1, 1, new Uint8Array(3)), white, 1)).toThrow('2x1');
  });
});

describe('the folder', () => {
  test('is taken up again, tells how long is left, and drops what is not of this film at the end', async () => {
    let clock = 0;
    const dir = join(root, 'a.frames'), said: string[] = [], p = new Pictures(dir, (s) => said.push(s), () => clock);
    await p.open(); p.scene(1, 1); p.expect(4, 0);
    const names = [1, 2, 3].map((i) => pictureName({ i }));
    for (const n of names) { clock += 2000; await p.put(n, Uint8Array.of(1)); }
    expect(said.at(-1)).toBe('2 pictures left, 2.0 s each: about 4 s');
    await p.keepPace('photo 8 320x180');
    const q = new Pictures(dir); await q.open();
    expect(await q.has(names[0]!)).toBe(true); expect(await q.has(pictureName({ i: 9 }))).toBe(false); expect(await q.paceOf('photo 8 320x180')).toBe(2); expect(await q.paceOf('else')).toBeNull();
    writeFileSync(join(dir, 'mine.png'), '');
    await q.tidy(new Set([names[0]!]));
    expect(readdirSync(dir).sort()).toEqual([names[0]!, 'film.json', 'mine.png'].sort());
  });
  test('one with other things in it is left alone', async () => {
    writeFileSync(join(root, 'x.txt'), 'x');
    await expect(new Pictures(root).open()).rejects.toThrow('--frames');
    expect(readFileSync(join(root, 'x.txt'), 'utf8')).toBe('x');
  });
  test('a picture is named by all that is in it', () => {
    const m = pathMoments(house, walk!, 10), base = baseOf(scenesOf(house, m)[0]!), name = (scene: string, i: number, w = 320) => pictureName([scene, w, ask(base, m[i]!.camera)]);
    expect(name('a', 3)).toBe(name('a', 3));
    expect(new Set([name('a', 3), name('b', 3), name('a', 4), name('a', 3, 640)]).size).toBe(4);
  });
});

describe('joining', () => {
  test('ffmpeg is looked for, or where it is said to be', () => {
    expect(findFfmpeg(undefined, () => '/x/ffmpeg', () => false)).toBe('/x/ffmpeg');
    expect(findFfmpeg(undefined, () => null, (p) => p === '/usr/local/bin/ffmpeg')).toBe('/usr/local/bin/ffmpeg');
    expect(findFfmpeg(undefined, () => null, () => false)).toBeNull();
    expect(() => findFfmpeg('/no', () => '/x/ffmpeg', () => false)).toThrow(JoinError);
  });
  test('with an encoder it has', () => {
    expect(encoderIn(' V....D h264_videotoolbox    VideoToolbox\n V....D libx264              x\n')).toContain('libx264');
    expect(encoderIn(' V....D h264_videotoolbox    VideoToolbox\n')).toContain('h264_videotoolbox');
    expect(encoderIn(' A....D aac  x\n V..... mpeg4 x\n')).toBeNull();
    const a = ffmpegArgs(24, ['-c:v', 'libx264'], 'o.mp4.part');
    expect(a[a.indexOf('-framerate') + 1]).toBe('24'); expect(a.at(-1)).toBe('o.mp4.part');
  });
  test('by hand, with names a shell takes', () => expect(byHand("/a/it's", 30, 'f.mp4')).toBe(`ffmpeg -framerate 30 -i '/a/it'\\''s/frame-%05d.png' -c:v libx264 -crf 18 -pix_fmt yuv420p 'f.mp4'`));
});

describe('the command', () => {
  const file = join(root, 'house.yaml');
  writeFileSync(file, HOUSE);
  const film = async (...args: string[]) => { const p = Bun.spawn([process.execPath, join(import.meta.dir, '../src/cli/main.ts'), 'film', file, ...args], { stdout: 'pipe', stderr: 'pipe' }); const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]); return { out, err, code }; };
  test('a dry run tells the length and the work, and writes nothing', async () => {
    const before = readdirSync(root), { out, code } = await film('--path', 'walk', '--dry-run', '--fps', '10', '--title', 'Hi', '--out', join(root, 'f.mp4'));
    expect(code).toBe(0);
    expect(JSON.parse(out)).toMatchObject({ way: 'walk', frames: 130, seconds: 13, pictures: 100, scenes: 1, doors: ['Front door', 'Middle door'], through: [] });
    expect(JSON.parse(out).lights[0]).toBeGreaterThan(1);
    expect(readdirSync(root)).toEqual(before);
  });
  test('a choice of lights it does not know, and lights for the quick look, are refused', async () => {
    for (const [args, say] of [[['--lights', 'bright'], 'auto, on, off'], [['--quick', '--lights', 'on'], '--quick takes no --lights']] as const) { const { err, code } = await film('--path', 'walk', '--dry-run', ...args); expect(code).toBe(2); expect(err).toContain(say); }
  });
  test('says which walkthroughs there are', async () => {
    const { err, code } = await film('--dry-run');
    expect(code).toBe(2); expect(err).toContain('--path walk, keys, or --tour');
  });
});

// Saved views and paths (#258): format, tween maths, device store, CLI export.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { loadHouse } from '../src/core/index.ts';
import { pathsOf, resolvePath, viewsOf } from '../src/core/views.ts';
import { ease, fromOrbit, lerpCamera, pathAt, samplePath, slerp, toOrbit, transitionMs, tweenCamera } from '../src/viewer/view-tween.ts';
import { deleteDeviceView, loadDeviceViews, mergeViews, saveDeviceView } from '../src/viewer/view-store.ts';
import { runViews } from '../src/cli/views.ts';

const TEXT = readFileSync(new URL('./fixtures/editor/house.yaml', import.meta.url), 'utf8');
const VIEWS = `views:
  - {id: hall, name: Hall, camera: {position: [0, -8, 5], target: [0, 0, 1]}, floor: ground, cutaway: true, layers: [temperature, lighting]}
  - {id: roof, camera: {position: [10, 10, 12], target: [0, 0, 1], fov: 50}, floor: all, layers: []}
paths:
  - {id: tour, name: Tour, duration: 6, views: [hall, roof]}
  - {id: kf, keyframes: [{at: 0, camera: {position: [0, -8, 5], target: [0, 0, 1]}}, {at: 2, camera: {position: [8, 0, 5], target: [0, 0, 1]}, floor: upper}]}
`;
const load = (extra = VIEWS) => loadHouse(TEXT.replace(/^floors:/m, extra + 'floors:')).house;
const cam = (p: number[], t = [0, 0, 1]) => ({ position: p as [number, number, number], target: t as [number, number, number] });

describe('format', () => {
  test('views and paths normalize', () => {
    const h = load();
    expect(h.views!.map((v) => v.id)).toEqual(['hall', 'roof']);
    expect(h.views![0].layers).toEqual(['lighting', 'temperature']);
    expect(h.paths![0]).toMatchObject({ id: 'tour', duration: 6, views: ['hall', 'roof'] });
    expect(h.paths![1].duration).toBe(2);
    expect(loadHouse(TEXT).house.views).toBeUndefined();
  });
  test('a view may say how the building round the home is shown (#924)', () => {
    const v = (building?: unknown) => ({ id: 'a', camera: cam([1, 1, 1]), ...(building !== undefined && { building }) });
    for (const m of ['whole', 'through', 'cut', 'off']) expect(viewsOf([v(m)])[0]!.building).toBe(m as never);
    expect(viewsOf([v()])[0]).not.toHaveProperty('building');
    expect(() => viewsOf([v('half')])).toThrow('views[0].building must be whole, through, cut, off');
    // it switches halfway like the floor, and stays where the next view says nothing of it
    const way = resolvePath({ id: 'p', name: 'p', duration: 2, views: ['a', 'b', 'c'] }, viewsOf([v('cut'), { ...v('off'), id: 'b' }, { ...v(), id: 'c', camera: cam([5, 5, 5]) }]));
    expect([0, 0.4, 0.6, 1.4].map((t) => pathAt(way, t).building)).toEqual(['cut', 'cut', 'off', 'off']);
    expect(pathAt(way, 1.6).building).toBe('off');
  });
  test('bad input is refused with where', () => {
    expect(() => load('views: [{id: a, camera: {position: [1,1,1], target: [1,1,1]}}]\n')).toThrow(/differ/);
    expect(() => load('views: [{id: a, camera: {position: [1,1,1], target: [0,0,0]}, layers: [x]}]\n')).toThrow();
    expect(() => viewsOf([{ id: 'a', camera: cam([1, 1, 1]) }, { id: 'a', camera: cam([1, 1, 1]) }])).toThrow(/twice/);
    expect(() => pathsOf([{ id: 'p', views: ['nope'] }], [])).toThrow(/no view/);
    expect(() => pathsOf([{ id: 'p', views: ['a'], keyframes: [] }], [])).toThrow(/not both/);
    expect(() => pathsOf([{ id: 'p', keyframes: [{ at: 1, camera: cam([1, 1, 1]) }, { at: 1, camera: cam([2, 1, 1]) }] }], [])).toThrow(/later/);
  });
  test('resolvePath spaces views over the duration', () => {
    const h = load();
    expect(resolvePath(h.paths![0], h.views!).map((w) => w.at)).toEqual([0, 6]);
    expect(resolvePath(h.paths![1], h.views!).map((w) => w.at)).toEqual([0, 2]);
  });
});

describe('tween', () => {
  test('ease: exact ends, monotonic', () => {
    expect(ease(0)).toBe(0); expect(ease(1)).toBe(1); expect(ease(-3)).toBe(0); expect(ease(7)).toBe(1);
    let prev = -1;
    for (let i = 0; i <= 100; i++) { const e = ease(i / 100); expect(e).toBeGreaterThanOrEqual(prev); prev = e; }
  });
  test('reduced motion and bad durations are 0', () => {
    expect(transitionMs(800, true)).toBe(0);
    expect(transitionMs(800, false)).toBe(800);
    expect(transitionMs(undefined, false)).toBe(0); expect(transitionMs(-5, false)).toBe(0); expect(transitionMs(NaN, false)).toBe(0);
  });
  test('endpoints are exact', () => {
    const a = cam([0, -8, 5]), b = { ...cam([8, 3, 2], [1, 1, 1]), fov: 40 };
    expect(tweenCamera(a, b, 0)).toEqual(a);
    expect(tweenCamera(a, b, 1)).toEqual(b);
  });
  test('distance to the target stays between the ends and the camera never flips', () => {
    const a = cam([0, -8, 1]), b = cam([0, 8, 1]);      // opposite sides, level: half a turn about the target
    const da = 8, steps = 40;
    let prevAz = toOrbit(a).azimuth, travelled = 0;
    for (let i = 1; i <= steps; i++) {
      const c = lerpCamera(a, b, i / steps), o = toOrbit(c);
      expect(o.distance).toBeGreaterThan(da - 0.1); expect(o.distance).toBeLessThan(da + 0.1);   // no cut through the target
      const d = Math.abs(o.azimuth - prevAz); travelled += Math.min(d, 360 - d); prevAz = o.azimuth;
      expect(o.polar).toBeCloseTo(toOrbit(a).polar, 3);
    }
    expect(travelled).toBeCloseTo(180, 0);                 // one arc, not a back and forth
  });
  test('azimuth takes the short way round north', () => {
    const a = fromOrbit({ target: [0, 0, 1], distance: 8, azimuth: 350, polar: 60 }), b = fromOrbit({ target: [0, 0, 1], distance: 8, azimuth: 10, polar: 60 });
    const az = toOrbit(lerpCamera(a, b, 0.5)).azimuth; expect(Math.min(az, 360 - az)).toBeCloseTo(0, 3);
  });
  test('slerp stays a unit vector', () => {
    for (const [a, b] of [[[1, 0, 0], [0, 1, 0]], [[1, 0, 0], [-1, 0, 0]], [[0, 0, 1], [0, 0, -1]]] as [number[], number[]][])
      for (const t of [0.1, 0.5, 0.9]) { const v = slerp(a as any, b as any, t); expect(Math.hypot(...v)).toBeCloseTo(1, 6); }
  });
  test('orbit round trip', () => {
    const c = cam([3, -4, 7], [1, 2, 0.5]), r = fromOrbit(toOrbit(c));
    r.position.forEach((x, i) => expect(x).toBeCloseTo(c.position[i], 6));
  });
});

describe('path sampling', () => {
  const h = load();
  const way = resolvePath(h.paths![0], h.views!);
  test('frames, endpoints, discrete switch at the middle', () => {
    const s = samplePath(way, 10);
    expect(s).toHaveLength(61);
    expect(s[0].camera).toEqual(h.views![0].camera);
    expect(s[60].camera).toEqual(h.views![1].camera);
    expect(s[0].floor).toBe('ground'); expect(s[60].floor).toBe('all');
    expect(s[29].floor).toBe('ground'); expect(s[31].floor).toBe('all');
    expect(s[0].layers).toEqual(['lighting', 'temperature']);
  });
  test('pathAt clamps outside the path', () => {
    expect(pathAt(way, -1).view).toBe('hall'); expect(pathAt(way, 99).view).toBe('roof');
  });
  test('a single waypoint is one frame', () => { expect(samplePath([way[0]], 30)).toHaveLength(1); });
});

describe('device store', () => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
  const v = (id: string, name?: string) => ({ id, name, camera: cam([5, 5, 5]) });
  test('save, load, replace, delete, per project', () => {
    const s = mem();
    expect(saveDeviceView(s, 'a', v('x'))).toBe(true); saveDeviceView(s, 'a', { ...v('x'), floor: 'upper' }); saveDeviceView(s, 'b', v('y'));
    expect(loadDeviceViews(s, 'a')).toHaveLength(1); expect(loadDeviceViews(s, 'a')[0].floor).toBe('upper');
    expect(loadDeviceViews(s, 'b')[0].id).toBe('y');
    expect(deleteDeviceView(s, 'a', 'x')).toBe(true); expect(loadDeviceViews(s, 'a')).toEqual([]);
  });
  test('garbage and refusing storage never throw', () => {
    const s = mem(); s.setItem('home-studio-views:a', '{nope'); expect(loadDeviceViews(s, 'a')).toEqual([]);
    s.setItem('home-studio-views:a', JSON.stringify([{ id: 'ok', camera: cam([1, 1, 1]) }, { id: 'bad' }])); expect(loadDeviceViews(s, 'a')).toHaveLength(1);
    expect(saveDeviceView({ ...s, setItem() { throw new Error('full'); } }, 'a', v('z'))).toBe(false);
    expect(loadDeviceViews(null, 'a')).toEqual([]);
  });
  test('project wins a clash unless the device view is marked', () => {
    const p = [v('hall', 'Hall')];
    expect(mergeViews(p, [v('h2', 'hall')]).map((m) => m.scope)).toEqual(['project']);
    expect(mergeViews(p, [{ ...v('h2', 'HALL'), override: true }]).map((m) => m.scope)).toEqual(['device']);
    expect(mergeViews(p, [v('mine', 'Mine')]).map((m) => m.scope)).toEqual(['project', 'device']);
  });
});

describe('cli', () => {
  test('list and export-path', async () => {
    const file = `${import.meta.dir}/.views-test-${process.pid}.yaml`;
    await Bun.write(file, TEXT.replace(/^floors:/m, VIEWS + 'floors:'));
    const out: string[] = [], log = console.log; console.log = (s: string) => void out.push(s);
    try {
      expect(await runViews([file, 'list', '--json'])).toBe(0);
      expect(JSON.parse(out[0]).paths).toHaveLength(2);
      expect(await runViews([file, 'export-path', 'tour', '--fps', '5'])).toBe(0);
      const r = JSON.parse(out[1]);
      expect(r).toMatchObject({ path: 'tour', fps: 5, duration: 6, frames: 31 });
      expect(r.keyframes[30].camera.position).toEqual([10, 10, 12]);
      const err = console.error; console.error = () => {};
      expect(await runViews([file, 'export-path', 'nope'])).toBe(4);
      expect(await runViews([file, 'export-path', 'tour', '--fps', '0'])).toBe(2);
      console.error = err;
    } finally { console.log = log; await Bun.file(file).delete?.().catch(() => {}); }
  });
});

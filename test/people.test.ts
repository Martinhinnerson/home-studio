// People in rooms (#967): a radar's targets on the floor, a person's room from a sensor, and what may never be written.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { build, writeHouseGlb } from '../src/build.ts';
import { applyCommands } from '../src/app/commands.ts';
import { hasRealPeople } from '../src/app/sim-people.ts';
import { roundIn, Walker, withSimPerson } from '../src/app/sim-walker.ts';
import { pairOf } from '../src/app/panel-people.ts';
import { HouseDocument } from '../src/core/document.ts';
import { toSite } from '../src/core/frame.ts';
import { loadHouse as load } from '../src/core/index.ts';
import { clearIn, houseRadars, metresOf, OUTSIDE, outsideBy, radarPoint, radarProblems, stampOf, targetFrom, targetPlace, toRadar, zoneCorners, zoneOn, type TwinRadar } from '../src/core/radar.ts';
import { unrecognized } from '../src/core/unrecognized.ts';
import { peopleProblem, roomNamed, twinPeople, type PlaceRoom } from '../src/core/whereabouts.ts';
import { fit, haFieldFor, rankEntities, usedEntities } from '../src/ha/match.ts';
import { shareModel } from '../src/share/model.ts';
import { entityState, FakeStateSource } from '../src/viewer/fakes.ts';
import { PeopleLayer, peopleAtStart } from '../src/viewer/people-layer.ts';

const FILE = readFileSync(new URL('./fixtures/people/house.yaml', import.meta.url), 'utf8');
const loadHouse = (text: string) => load(text).house;
const house = () => loadHouse(FILE);
const readFile = async (path: string) => new Uint8Array(readFileSync(new URL(`../library/${path.replace('library:', '')}`, import.meta.url)));
const near = (p: readonly number[] | null, q: readonly number[]) => { expect(p).not.toBeNull(); q.forEach((v, i) => expect(p![i]).toBeCloseTo(v, 6)); };
const wide: TwinRadar = { floor: 'g', room: 'r', at: [2, 0], facing: 90, shape: { rects: [[-10, -10, 10, 10]] } };
const mm = (v: number | string, unit: string | undefined = 'mm') => ({ state: String(v), attributes: unit ? { unit_of_measurement: unit } : {} });

describe('where a target is', () => {
  test('a sensor at [2, 0] facing north, x 500 and y 2000: [2.5, 2]; facing east the same is turned', () => {
    near(targetFrom(wide, mm(500), mm(2000)), [2.5, 2]);
    near(targetFrom({ ...wide, facing: 0 }, mm(500), mm(2000)), [4, -0.5]);
    near(targetFrom({ ...wide, facing: 180 }, mm(500), mm(2000)), [0, 0.5]);
    near(targetFrom({ ...wide, facing: -90 }, mm(500), mm(2000)), [1.5, -2]);
    near(targetFrom({ ...wide, facing: 45 }, mm(0), mm(1000)), [2 + Math.SQRT1_2, Math.SQRT1_2]);
    near(toRadar([2, 0], 37, radarPoint([2, 0], 37, 0.5, 2)), [0.5, 2]);
  });
  test('0, 0 is no target; missing, wrong or not a length is none either', () => {
    expect(targetFrom(wide, mm(0), mm(0))).toBeNull();
    near(targetFrom(wide, mm(0), mm(1500)), [2, 1.5]);          // straight ahead is somebody
    for (const bad of ['unavailable', 'unknown', '', 'x']) expect(targetFrom(wide, mm(500), mm(bad))).toBeNull();
    expect(targetFrom(wide, undefined, mm(5))).toBeNull();
    expect(targetFrom(wide, mm(500, '°'), mm(2000))).toBeNull();
    expect(targetFrom(wide, mm(500, ''), mm(2000))).toBeNull();
  });
  test('the unit is each sensor\'s own', () => {
    near(targetFrom(wide, mm(0.5, 'm'), mm(2, 'm')), [2.5, 2]);
    near(targetFrom(wide, mm(50, 'cm'), mm(2000)), [2.5, 2]);
    expect(metresOf('10', 'in')).toBeCloseTo(0.254);
    expect(metresOf('10', 'ft')).toBeCloseTo(3.048);
  });
  test('more than half a metre outside the room is dropped', () => {
    const r = { ...wide, shape: { rects: [[0, 0, 4, 3]] as [number, number, number, number][] } };
    expect(OUTSIDE).toBe(0.5);
    near(targetPlace(r, 0, 3.5), [2, 3.5]);
    expect(targetPlace(r, 0, 3.51)).toBeNull();
    const l = { points: [[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]] as [number, number][] };
    expect([outsideBy([1, 3], l), outsideBy([3, 3], l), outsideBy([5, 1], l)]).toEqual([0, 1, 1]);
    expect(clearIn([1, 1], l)).toBeCloseTo(1);
  });
  test('zones turn with the radar, and are lit by on or by a count', () => {
    zoneCorners(wide, [-1, 1, 1, 2]).forEach((c, i) => near(c, [[1, 1], [3, 1], [3, 2], [1, 2]][i]!));
    zoneCorners({ ...wide, facing: 0 }, [-1, 1, 1, 2]).forEach((c, i) => near(c, [[3, 1], [3, -1], [4, -1], [4, 1]][i]!));
    expect(['on', '2', '0', 'off', 'unavailable', '', null].map(zoneOn)).toEqual([true, true, false, false, false, false, false]);
  });
});

describe('the room somebody is in', () => {
  const rooms: PlaceRoom[] = [{ key: 'kok', floor: 'g', name: 'Köket', area: 'kitchen', at: [1, 1] }, { key: 'hall', floor: 'g', name: 'Hall', at: [2, 2] }, { key: 'hall_2', floor: 'u', name: 'Hall', at: [3, 3] },
    { key: 'sofa', floor: 'g', name: 'Sofa corner', area: 'living_room', at: [4, 4] }, { key: 'tv', floor: 'g', name: 'TV', area: 'living_room', at: [5, 5] }];
  const key = (s: unknown, areas = {}) => roomNamed(s, rooms, areas)?.key ?? null;
  test('by area, by the area\'s name in Home Assistant, by its own name', () => {
    expect(key('kitchen')).toBe('kok');
    expect(key('Matlagning', { kitchen: { name: 'Matlagning' } })).toBe('kok');
    expect([key('Köket'), key('koket'), key('TV')]).toEqual(['kok', 'kok', 'tv']);
  });
  test('nowhere, elsewhere, or one of two with the same name: none', () => {
    for (const s of ['unknown', 'unavailable', 'not_home', '', null, 'garage', 'Hall', 'hall', 'Living room']) expect([s, key(s)]).toEqual([s, null]);
  });
});

describe('the house file', () => {
  test('check says what is wrong', () => {
    const at = { at: [1, 1], facing: 90 }, x = { x: 'sensor.a', y: 'sensor.b' };
    expect(radarProblems({ ...at, targets: [x], zones: [{ rect: [0, 0, 1, 1] }] })).toEqual([]);
    const says = (m: object) => radarProblems({ ...at, ...m }).join();
    expect(says({ targets: [{ ...x, z: 'sensor.c' }] })).toContain("no key 'z'");
    expect(says({ targets: [{ x: 'sensor.a' }] })).toContain('needs y');
    expect(says({ targets: Array(11).fill(x) })).toContain('at most 10');
    expect(says({ zones: [{ rect: [0, 0, 1] }] })).toContain('needs rect');
    expect(says({ zones: [{ rect: [0, 0, 0, 1] }] })).toContain('no rectangle');
    expect(says({ zones: [{ rect: [0, 0, 1500, 2000] }] })).toContain('not millimetres');
    expect(radarProblems({ targets: [x] }).join()).toContain('need at and facing');
    expect(peopleProblem([{ where: 'sensor.a', name: 'A' }])).toContain("no key 'name'");
    expect(peopleProblem([{ entity: 'person.a' }])).toContain('needs where');
    const d = HouseDocument.parse(FILE).raw() as any;
    expect(unrecognized(d)).toEqual([]);
    d.floors[0].motion[0].zones[0].rect = [1, 1, 1, 2];
    d.people.push({ where: 'light.x' });
    expect(unrecognized(d).map((s) => s.split(':')[0])).toEqual(['floors[0].motion[0]', 'people[2] needs where, the sensor that says which room, like sensor.anna_phone_area']);
  });
  test('what cannot be used is left out, never guessed', () => {
    const h = loadHouse(FILE.replace(', facing: 90', '').replace(', y: sensor.work_y', ''));
    expect(houseRadars(h)).toEqual([]);
  });
  test('sensor.set, sensor.add and people.set write it, comments stay', () => {
    const doc = HouseDocument.parse(FILE);
    applyCommands(doc, [
      { op: 'sensor.set', sensor: 'studio.motion[0]', zones: [{ rect: [-1, 1, 1, 2], entity: 'binary_sensor.bench' }] },
      { op: 'sensor.add', floor: 'ground', kind: 'motion', at: [6, 1], facing: 90, targets: [{ x: 'sensor.k_x', y: 'sensor.k_y' }] },
      { op: 'people.set', people: [{ entity: 'person.anna', where: 'sensor.anna_watch_area' }, { where: 'sensor.keys_area' }] },
    ] as any);
    const raw = doc.raw() as any;
    expect(raw.floors[1].motion[0].zones).toEqual([{ rect: [-1, 1, 1, 2], entity: 'binary_sensor.bench' }]);
    expect(raw.floors[0].motion[1]).toMatchObject({ room: 'kitchen', targets: [{ x: 'sensor.k_x', y: 'sensor.k_y' }] });
    expect(doc.toString()).toContain('# a tag without a person');
    expect(raw.people[0].where).toBe('sensor.anna_watch_area');
    applyCommands(doc, [{ op: 'sensor.set', sensor: 'ground.motion[1]', targets: null }, { op: 'people.set', people: null }] as any);
    expect((doc.raw() as any).floors[0].motion[1].targets).toBeUndefined();
    expect((doc.raw() as any).people).toBeUndefined();
    const refused = (c: object) => { try { applyCommands(HouseDocument.parse(FILE), [c] as any); return ''; } catch (e) { return (e as Error).message; } };
    expect(refused({ op: 'sensor.set', sensor: 'ground.motion[0]', zones: [{ rect: [1, 1, 1, 2] }] })).toContain('no rectangle');
    expect(refused({ op: 'people.set', people: [{ where: 'light.a' }] })).toContain('needs where');
  });
  test('the pickers offer length sensors for x and y, sensors for the room', () => {
    const raw = HouseDocument.parse(FILE).raw(), field = (...p: (string | number)[]) => haFieldFor(raw, p)?.kind;
    expect(field('floors', 0, 'motion', 0, 'targets', 0, 'x')).toBe('distance');
    expect(field('floors', 0, 'motion', 0, 'zones', 0, 'entity')).toBe('sensor');
    expect(field('floors', 0, 'motion', 0, 'entity')).toBe('motion');
    expect([field('people', 0, 'where'), field('people', 0, 'entity')]).toEqual(['where', 'person']);
    expect(fit('distance', { domain: 'sensor', device_class: 'distance' })).toBe(0);
    const e = (id: string, dc: string | null) => ({ entity_id: id, name: id, domain: id.split('.')[0]!, device_class: dc, area_id: null, area: null, device: null, state: '0' });
    expect(rankEntities([e('sensor.temp', 'temperature'), e('sensor.t_x', 'distance'), e('light.a', null)], '', { kind: 'distance' }).map((r) => r.entity.entity_id)).toEqual(['sensor.t_x', 'sensor.temp']);
    expect(pairOf('sensor.radar_x_target_1_x', 'y')).toBe('sensor.radar_x_target_1_y');
    expect(pairOf('sensor.target_1_x_2', 'y')).toBe('sensor.target_1_y_2');
    expect(pairOf('sensor.exit', 'y')).toBe('');
  });
});

describe('privacy', () => {
  test('twin.json has names of sensors, zones and rooms; a house without any has no key', async () => {
    const built = await build(house(), { readFile } as any), glb = writeHouseGlb(built), p = built.twin.people as any;
    expect(Object.keys(p).sort()).toEqual(['radars', 'rooms', 'who']);
    for (const r of p.radars) expect(Object.keys(r).every((k) => ['floor', 'room', 'at', 'facing', 'shape', 'targets', 'zones'].includes(k))).toBe(true);
    expect(p.who).toEqual([{ entity: 'person.anna', where: 'sensor.anna_phone_area' }, { where: 'sensor.keys_area' }]);
    expect([...usedEntities({ people: p }).keys()].sort()).toEqual(['binary_sensor.sofa_zone', 'person.anna', 'sensor.anna_phone_area', 'sensor.desk_count', 'sensor.keys_area', 'sensor.living_target_1_x', 'sensor.living_target_1_y',
      'sensor.living_target_2_x', 'sensor.living_target_2_y', 'sensor.work_x', 'sensor.work_y']);
    expect(Buffer.from(glb).includes('living_target_1_x')).toBe(false);
    expect(twinPeople(loadHouse(FILE.replace(/^people:\n.*\n.*\n/m, '').replace(/targets: \[.*?\}\](, )?/g, '').replace(/zones: \[.*?\}\]/g, '')))).toBeNull();
  });
  test('a shared house has nothing of it', async () => {
    const shared = await shareModel(house(), { readFile } as any);
    const text = JSON.stringify(shared.twin) + Buffer.from(shared.glb).toString('latin1');
    for (const word of ['people', 'target_', 'phone_area', 'person.', 'sofa_zone', 'radars']) expect([word, text.includes(word)]).toEqual([word, false]);
  });
});

// ---- the viewer's layer, without a browser ---------------------------------------------------------------------------
function core(states: FakeStateSource, over: object = {}) {
  const tags: any[] = [], floor = (z: number) => ({ z, node: new THREE.Object3D() });
  const c: any = { _twin: { people: twinPeople(house()), floors: { ground: { z: 0 }, studio: { z: 0, frame: { at: [12, 1], rot: 30 } } } }, _floors: { ground: floor(0), studio: floor(0) }, _ready: true, _scene: new THREE.Scene(), _status: states.status, _floor: 'ground',
    _tags: tags, _wrap: { appendChild() {}, clientHeight: 800 }, _camera: new THREE.PerspectiveCamera(), drawn: 0, _invalidate() { c.drawn++; }, _shows: () => true, _now: () => new Date('2026-01-01T12:00:00Z'),
    _addTag: (_: string, f: string, pos: THREE.Vector3) => { const t = { floor: f, pos, text: '', el: { remove() {} } }; tags.push(t); return t; }, _setTag: (t: any, text: string) => { t.text = text; }, ...over };
  c._hass = { states: states.snapshot(), areas: {} };
  c.tell = () => { c._hass = { states: states.snapshot(), areas: {} }; c._status = states.status; c.layer.apply(); };
  c.layer = new PeopleLayer(c);
  return c;
}
const withDocument = (f: () => void) => { const g = globalThis as any, had = g.document; g.document = { createElement: () => ({ remove() {} }) }; try { f(); } finally { if (had) g.document = had; else delete g.document; } };
const at = (c: any) => c._scene.children.filter((o: any) => o.name === 'person').map((o: any) => [Math.round(o.position.x * 1000) / 1000, Math.round(-o.position.z * 1000) / 1000]);
const len = { unit_of_measurement: 'mm' }, NOW = '2026-01-01T11:59:30.000Z';
const put = (s: FakeStateSource, x: string, y: string, p: [number, number], when = NOW) => { s.set(x, p[0], len, when); s.set(y, p[1], len, when); };

describe('the layer', () => {
  test('dots, zones and badges from the states of now, also in a turned building', () => withDocument(() => {
    const s = new FakeStateSource({}, { status: 'live' }), c = core(s);
    put(s, 'sensor.living_target_1_x', 'sensor.living_target_1_y', [500, 2000]);
    put(s, 'sensor.living_target_2_x', 'sensor.living_target_2_y', [0, 0]);
    put(s, 'sensor.work_x', 'sensor.work_y', [500, 2000]);
    s.set('binary_sensor.sofa_zone', 'on', {}, NOW);
    s.set('sensor.anna_phone_area', 'matlagning', {}, NOW);
    s.set('person.anna', 'home', { friendly_name: 'Anna <b>' }, NOW);
    c.tell(); c.layer.frame();
    const turned = toSite({ at: [12, 1], rot: 30 }, [2.1, 1.5]);
    expect(at(c)).toEqual([[2.5, 2.1], turned.map((v) => Math.round(v * 1000) / 1000)]);
    expect(c.layer.state).toEqual({ dots: 2, zones: 2, lit: 1, badges: 1, waiting: true });
    expect(c._tags[0].text).toContain('Anna &lt;b&gt;');
    expect([c._tags[0].pos.x, -c._tags[0].pos.z]).toEqual([6.5, 2.5]);          // the middle of the kitchen
    s.set('sensor.anna_phone_area', 'unknown', {}, NOW);
    c.tell();
    expect(c.layer.state.badges).toBe(0);
    s.set('sensor.anna_phone_area', 'kitchen', {}, NOW); s.set('person.anna', 'not_home', {}, NOW);
    c.tell();
    expect(c.layer.state.badges).toBe(0);
    c.layer.clear();
  }));
  test('unavailable and old readings show nobody; one that comes while we listen does, whatever the clock', () => withDocument(() => {
    const s = new FakeStateSource({}, { status: 'live' }), c = core(s), x = 'sensor.living_target_1_x', y = 'sensor.living_target_1_y';
    put(s, x, y, [500, 2000], '2026-01-01T11:50:00.000Z');
    c.tell();
    expect(c.layer.state.dots).toBe(0);
    s.set(x, 510, len, '2026-01-01T11:50:01.000Z');                               // the clocks differ, but it was heard now
    c.tell();
    expect(c.layer.state.dots).toBe(1);
    s.set(y, 'unavailable', {}, NOW);
    c.tell();
    expect(c.layer.state.dots).toBe(0);
    c.layer.clear();
    expect(stampOf(entityState('a.b', 1, {}, NOW))).toBe(Date.parse(NOW));
  }));
  test('only live and simulated states: not a playback, a lost connection, a season or none', () => withDocument(() => {
    const s = new FakeStateSource({}, { status: 'live' }), c = core(s);
    put(s, 'sensor.living_target_1_x', 'sensor.living_target_1_y', [500, 2000]);
    c.tell();
    expect(c.layer.state.dots).toBe(1);
    for (const st of ['stale', 'disconnected', 'offline'] as const) { s.setStatus(st); c.tell(); expect(c.layer.state).toEqual({ dots: 0, zones: 0, lit: 0, badges: 0, waiting: false }); s.setStatus('live'); c.tell(); expect(c.layer.state.dots).toBe(1); }
    c._seasonSim = {}; c.tell(); expect(c.layer.state.dots).toBe(0); c._seasonSim = null;
    c._replay = { ready: true }; c.tell(); expect(c.layer.state.dots).toBe(0);
  }));
  test('off, or a house without such sensors: no timer, no frame, nothing in the scene', () => withDocument(() => {
    const s = new FakeStateSource({}, { status: 'live' }), c = core(s);
    put(s, 'sensor.living_target_1_x', 'sensor.living_target_1_y', [500, 2000]);
    c.tell();
    c.layer.show(false);
    const drawn = c.drawn;
    c.tell(); c.tell();
    expect([c.layer.state.waiting, c.layer.frame(), c._scene.children.length, c._tags.length, c.drawn - drawn]).toEqual([false, false, 0, 0, 0]);
    const none = core(s, { _twin: { floors: {} } });
    none.tell();
    expect([none.layer.any, none.layer.state.waiting, none.layer.frame(), none._scene.children.length, none.drawn]).toEqual([false, false, false, 0, 0]);
  }));
  test('on by itself in one\'s own view, off for a guest unless the view\'s settings name it', () => {
    const all = ['lighting', 'people'] as const;
    expect([peopleAtStart(false, all, false), peopleAtStart(true, all, false), peopleAtStart(true, all, true), peopleAtStart(false, ['lighting'], true)]).toEqual([true, false, true, false]);
  });
});

describe('the simulation', () => {
  test('a house without a radar gets one in its largest room, in the preview only; nobody walks until asked', () => {
    const plain = loadHouse(FILE.replace(/targets: \[.*?\}\](, )?/g, '')), sim = withSimPerson(plain);
    expect(sim).not.toBe(plain);
    expect(plain.floors[0]!.motion.length).toBe(1);
    const r = houseRadars(sim).find((x) => x.targets)!;
    expect(r.room).toBe('living');
    expect(new Walker(r, '').walks).toBe(false);
    expect(hasRealPeople({ people: { radars: [r] } } as any)).toBe(false);
    expect(withSimPerson(house())).toEqual(house());
  });
  test('somebody walks slowly and stays inside the room', () => {
    const w = new Walker(houseRadars(house())[0]!, '');
    let from = w.at!;
    for (let i = 0; i < 200; i++) { w.step(1); const p = w.at!; expect(clearIn(p, w.radar.shape)).toBeGreaterThan(0.5); expect(Math.hypot(p[0] - from[0], p[1] - from[1])).toBeLessThan(0.7); from = p; }
    expect(roundIn({ rects: [[0, 0, 1, 1]] })).toBeNull();
  });
});

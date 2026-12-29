// The dialog that puts a home in its building (#917): the words for a floor, moving and turning, the walls it takes hold
// of, what sticks out, and the one change that is written.
import { expect, test } from 'bun:test';
import { applyCommands } from '../src/app/commands.ts';
import { changeFor, drawn, fitOf, floorWords, held, homeAt, isMoved, moved, outlineNow, placing, sidesOf, toWalls, turned, usualSize, type Facts } from '../src/app/home-building-logic.ts';
import { HouseDocument } from '../src/core/document.ts';
import { modelToLatLon, overpassToGeoJSON, type SiteGeo } from '../src/core/geo.ts';
import { buildingsOf } from '../src/core/map-buildings.ts';
import type { P2 } from '../src/core/spec.ts';

const HOME: P2[] = [[0, 0], [10, 0], [10, 7], [0, 7]], BLOCK: P2[] = [[-12, 0], [24, 0], [24, 13], [-12, 13]];
const FACTS: Facts = { floors: 6, on_floor: 3, floor_height: 2.9, roof: { type: 'flat' }, guessed: ['floor_height', 'roof'] };
const near = (a: readonly number[], b: readonly number[], by = 0.002) => a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThan(by));

test('floors are counted from the ground floor, which is 1, and said as floors up too', () => {
  expect(floorWords(0, 6)).toBe('Floor 1 of 6 (ground floor)');
  expect(floorWords(1, 6)).toBe('Floor 2 of 6 (1 floor up)');
  expect(floorWords(3, 6)).toBe('Floor 4 of 6 (3 floors up)');
});

test('dragged near a wall the home takes hold of it, further off it does not', () => {
  const p = placing(BLOCK, HOME, null);
  near(held(moved(p, [13.7, 0.3]), HOME, 0.5).move.by, [14, 0]);         // the east wall and the south one
  near(held(moved(p, [8, 2]), HOME, 0.5).move.by, [8, 2]);
  near(toWalls(moved(p, [8, 2]), HOME).move.by, [14, 0]);
});

test('to the nearest walls: wholly inside where it fits, and rather where the windows look out', () => {
  // the narrow wing is nearest, 9.9 m wide: the home of 10 m goes to the wide part
  const wings: P2[] = [[-12, 0], [24, 0], [24, 30], [14.1, 30], [14.1, 13], [-12, 13]];
  const p = toWalls(moved(placing(wings, HOME, null), [14, 21]), HOME);
  expect(fitOf(p, HOME).out).toBe(0);
  expect(fitOf(p, HOME).against).toBeGreaterThan(0);
  expect(p.move.by[1]).toBeLessThan(6.1);
  // its windows are on the south side: a metre nearer the north wall it still goes to the south one
  const south = [{ at: [3, 0] as P2, n: [0, -1] as P2 }, { at: [7, 0] as P2, n: [0, -1] as P2 }], up = moved(placing(BLOCK, HOME, null), [13, 3.5]);
  near(toWalls(up, HOME).move.by, [14, 6]);
  near(toWalls(up, HOME, south).move.by, [14, 0]);
});

test('walls of a building that stands askew are taken hold of along the building', () => {
  const a = Math.PI / 6, turn = (q: P2): P2 => [q[0] * Math.cos(a) - q[1] * Math.sin(a), q[0] * Math.sin(a) + q[1] * Math.cos(a)];
  const p = held(moved(placing(BLOCK.map(turn), HOME.map(turn), null), turn([0.2, 0.25])), HOME.map(turn), 0.5);
  expect(fitOf(p, HOME.map(turn)).out).toBe(0);
  near([...turn([0, -0]), ...p.move.by], [0, 0, ...turn([0.2, 0])]);
});

test('a quarter turn is about the middle of the home and ends at the walls; four are none', () => {
  let p = placing(BLOCK, HOME, null);
  p = turned(p, HOME, 1);
  expect(p.move.turn).toBe(90);
  expect(fitOf(p, HOME)).toEqual({ out: 0, against: 1, outside: false });
  near(homeAt([0, 0], { by: [0, 0], turn: 90, about: [5, 3.5] }), [8.5, -1.5]);
  for (let i = 0; i < 3; i++) p = turned(p, HOME, 1);
  expect(p.move.turn).toBe(0);
});

test('what sticks out is told, and a home beside the building is outside', () => {
  const p = placing(BLOCK, HOME, null);
  expect(fitOf(p, HOME)).toEqual({ out: 0, against: 1, outside: false });
  expect(fitOf(moved(p, [0, -1.2]), HOME)).toEqual({ out: 1.2, against: 0, outside: false });
  expect(fitOf(moved(p, [0, -30]), HOME).outside).toBe(true);
});

test('the home stays: the outline moves the other way', () => {
  const p = moved(placing(BLOCK, HOME, null), [2, 1]);
  expect(outlineNow(p)[0]).toEqual([-14, -1]);
  expect(isMoved(p)).toBe(true);
  expect(isMoved(moved(p, [-2, -1]))).toBe(false);
});

const YAML = `house: Flat
site:
  grade: -0.3   # the old ground
floors:
  - {id: flat, z: 0, height: 2.6, walls: [{from: [0, 0], to: [10, 0], outer: true}], rooms: []}
`;
const write = (yaml: string, change: object) => { const d = HouseDocument.parse(yaml); applyCommands(d, [{ op: 'site.set', ...change } as never]); return d; };

test('a first building is written whole, with its place on the map; the building stays where it stands there', () => {
  const geo: SiteGeo = { lat: 59.3, lon: 18, north: 20, anchor: [0, 0] }, p = moved(placing(BLOCK, HOME, geo), [3, 0]);
  const change = changeFor({ had: null, fresh: true, place: p, facts: FACTS })!;
  const { site } = write(YAML, change).raw() as any;
  expect(site.grade).toBeUndefined();
  expect(site.within).toEqual({ outline: outlineNow(p), floors: 6, on_floor: 3, floor_height: 2.9, roof: { type: 'flat' }, guessed: ['floor_height', 'roof'] });
  const now: SiteGeo = { lat: site.geo.lat, lon: site.geo.lon, north: site.geo.north_deg, anchor: site.geo.anchor };
  near(modelToLatLon(now, site.within.outline[2]), modelToLatLon(geo, BLOCK[2]!), 1e-7);
});

test('a building drawn without a map leaves the place on the map alone', () => {
  expect(changeFor({ had: null, fresh: true, place: moved(placing(BLOCK, HOME, null), [1, 0]), facts: FACTS })!.geo).toBeUndefined();
});

test('moved again only the outline and the anchor are written; nothing moved is nothing written', () => {
  const had = { outline: BLOCK, floors: 6, on_floor: 3, guessed: ['roof'] }, geo: SiteGeo = { lat: 59.3, lon: 18, north: 20, anchor: [0, 0] };
  const facts = { ...FACTS, guessed: ['roof', 'floor_height'] }, p = placing(BLOCK, HOME, geo);
  expect(changeFor({ had, fresh: false, place: p, facts })).toBeNull();
  expect(changeFor({ had, fresh: false, place: p, facts: { ...facts, on_floor: 4 } })).toEqual({ within: { on_floor: 4 } });
  expect(changeFor({ had, fresh: false, place: moved(p, [1, 0]), facts })).toEqual({ within: { outline: BLOCK.map(([x, y]) => [x - 1, y]) }, geo: { anchor: [-1, 0] } } as never);
  const back = placing(BLOCK, HOME, { ...geo, anchor: [1, 0] });
  expect(changeFor({ had, fresh: false, place: moved(back, [1, 0]), facts })!.geo).toEqual({ anchor: null });
});

test('another building takes nothing along that was said of the first', () => {
  const first = write(YAML, { within: { outline: BLOCK, floors: 6, on_floor: 3, name: 'Lakeside court', plinth: 0.4, ground_height: 3.4, windows: { width: 1.2, sides: { 2: false } } } }).toString();
  const had = (HouseDocument.parse(first).raw() as any).site.within;
  const change = changeFor({ had, fresh: true, place: placing(BLOCK.slice(0, 3), HOME, null), facts: { ...FACTS, guessed: [] } })!;
  expect((write(first, change).raw() as any).site.within).toEqual({ outline: BLOCK.slice(0, 3), floors: 6, on_floor: 3, floor_height: 2.9, roof: { type: 'flat' }, windows: { width: 1.2 } });
});

test('a drawn rectangle has the home against its walls, not turned', () => {
  const ring = drawn(HOME, 30, 12), p = placing(ring, HOME, null);
  expect(fitOf(p, HOME).out).toBe(0);
  expect(fitOf(p, HOME).against).toBeGreaterThan(0);
  const xs = ring.map((q) => q[0]);
  expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(30, 2);
  expect(usualSize(HOME)).toEqual([30, 12]);
});

test('sides are told by the compass, or by the plan when the home is not on the map, whichever way they are drawn', () => {
  expect(sidesOf(BLOCK, 0).map((s) => s.faces)).toEqual(['south', 'east', 'north', 'west']);
  expect(sidesOf(BLOCK, 90).map((s) => s.faces)).toEqual(['west', 'south', 'east', 'north']);
  expect(sidesOf([...BLOCK].reverse(), null).map((s) => s.faces)).toEqual(['up on the plan', 'right on the plan', 'down on the plan', 'left on the plan']);
  expect(sidesOf([[0, 0], [10, 0], [10, 0.5], [10, 8], [0, 8]], 0).map((s) => s.i)).toEqual([0, 2, 3, 4]);
});

test('what the map says of a building comes along with its outline', () => {
  const ring = [[18, 59], [18.001, 59], [18.001, 59.001], [18, 59]];
  const [b] = buildingsOf({ features: [{ properties: { osm_id: 7, building: 'apartments', height: '18', 'building:levels': '6', name: 'No' }, geometry: { type: 'Polygon', coordinates: [ring] } }] });
  expect(b!.tags).toEqual({ height: '18', 'building:levels': '6' });
  const way = (id: number, tags: object) => ({ type: 'way', id, tags, geometry: ring.map(([lon, lat]) => ({ lat, lon })) });
  expect(buildingsOf(overpassToGeoJSON({ elements: [way(7, { building: 'yes', 'roof:shape': 'gabled', name: 'No' })] }))[0]).toMatchObject({ id: 7, tags: { 'roof:shape': 'gabled' } });
});

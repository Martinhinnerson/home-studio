// Converting between coordinate systems (#674), against control values that Lantmäteriet has published:
//  [1] Kontrollpunkter för de lokala SWEREF 99-zonerna, 2007-11-20
//      https://www.lantmateriet.se/contentassets/a7ddfc3b7821498da8b55cd3f71b5150/kontrollpunkter_sweref99proj.pdf
//  [2] Kontrollpunkter RT90 - SWEREF 99, 2006-05-03 (latitude and longitude in SWEREF 99, and SWEREF 99 TM)
//      https://www.lantmateriet.se/contentassets/0f296052c56d425bb180430084d491d9/kontrollpunkter.pdf
//  [3] Gauss Conformal Projection (Transverse Mercator), Krüger's Formulas, 2008-08-01: the worked example
//      https://www2.lantmateriet.se/globalassets/geodata/gps-och-geodetisk-matning/gauss_conformal_projection.pdf
// The houses are made up.
import { describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runGeo } from '../src/cli/geo.ts';
import { runRegister } from '../src/cli/register.ts';
import { latLonToTm, metresPerDegree, tmToLatLon } from '../src/core/geo.ts';
import { HouseDocument } from '../src/core/document.ts';
import type { P2 } from '../src/core/spec.ts';
import { signedArea } from '../src/geom/setbacks.ts';
import { converter, geoJsonSystem, inUse, sameSystem, scaleAt, systemId, systemOf, SYSTEMS } from '../src/io/crs.ts';
import { readHeights, summaryOf, type HeightFile } from '../src/io/heights-file.ts';
import { cutHeights, extentOnPlan, heightsHint, heightsProblem, placeOf, planHeights } from '../src/io/heights-place.ts';
import { localCorners, outlineSystem, parcelHint, placeProblem } from '../src/io/parcel-import.ts';
import { stripLocation } from '../src/io/project-format.ts';
import { fromSpec, inSurvey, register, registrationToData } from '../src/io/registration.ts';
import { checkPoints, writeSurveyPoints } from '../src/io/survey-points.ts';

const sys = (n: number) => systemOf(`EPSG:${n}`)!, DEG = sys(4326), TM = sys(3006), Z18 = sys(3011);
const off = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** [1]: N and E by latitude, for a point 0.75 degrees west of the central meridian; east of it E is as far on the other side. */
const WEST: Record<number, [number, number]> = { 55: [6097487.637, 102004.871], 57: [6320164.077, 104421.39], 59: [6542910.921, 106894.103], 61: [6765725.847, 109420.005],
  63: [6988606.198, 111996.02], 65: [7211548.993, 114619.001], 67: [7434550.943, 117285.739], 69: [7657608.465, 119992.964] };
/** [1]: the latitudes given west and east of the central meridian of each zone. */
const ZONES: [epsg: number, meridian: number, west: number[], east: number[]][] = [
  [3007, 12, [57, 59], [57, 59]], [3008, 13.5, [55, 57, 59, 61, 63], [55, 57, 59, 61]], [3012, 14.25, [65], [63, 65]], [3009, 15, [55, 57, 59, 61], [57, 59, 61]],
  [3013, 15.75, [63, 65, 67], [63, 65, 67]], [3010, 16.5, [57, 59, 61, 63], [57, 59, 61, 63]], [3014, 17.25, [63, 65, 67], [63, 65, 67]], [3011, 18, [59, 61], [59, 61]],
  [3015, 18.75, [57, 59, 63, 65, 67], [57, 59, 63, 65, 67]], [3016, 20.25, [63, 65, 67, 69], [65, 67, 69]], [3017, 21.75, [65, 67], [65, 67]], [3018, 23.25, [65, 67], [65, 67]]];

describe('against published control values', () => {
  test('the twelve local zones [1], both ways', () => {
    expect(ZONES).toHaveLength(12);
    const check = (epsg: number, lat: number, lon: number, n: number, e: number) => {
      expect(off(converter(DEG, sys(epsg))([lon, lat]), [e, n])).toBeLessThan(0.0008);        // given to the millimetre
      const [x, y] = converter(sys(epsg), DEG)([e, n]);
      expect(Math.max(Math.abs(x - lon), Math.abs(y - lat))).toBeLessThan(2e-8);
    };
    for (const [epsg, meridian, west, east] of ZONES) {
      for (const lat of west) check(epsg, lat, meridian - 0.75, ...WEST[lat]!);
      for (const lat of east) check(epsg, lat, meridian + 0.75, WEST[lat]![0], 300000 - WEST[lat]![1]);
    }
    check(3012, 63, 12, 6990379.288, 36003.367);         // the one point given far from its meridian
  });
  test('SWEREF 99 TM [2]', () => {
    const dms = (d: number, m: number, s: number) => d + m / 60 + s / 3600;
    for (const [lat, lon, n, e] of [
      [dms(67, 5, 26.452769), dms(21, 2, 5.101575), 7454204.638, 761811.242], [dms(63, 32, 14.761735), dms(16, 14, 59.594626), 7046077.605, 562140.337],
      [dms(60, 9, 33.882413), dms(14, 45, 28.167152), 6669189.376, 486557.055], [dms(56, 21, 17.199245), dms(13, 52, 23.754022), 6246136.458, 430374.835],
      [dms(67, 5, 26.454925), dms(21, 2, 5.105679), 7454204.71, 761811.285], [dms(63, 32, 14.75999), dms(16, 14, 59.591438), 7046077.551, 562140.294],
      [dms(60, 9, 33.88176), dms(14, 45, 28.16752), 6669189.356, 486557.06], [dms(56, 21, 17.200061), dms(13, 52, 23.753431), 6246136.483, 430374.825]] as const) {
      expect(off(converter(DEG, TM)([lon, lat]), [e, n])).toBeLessThan(0.0008);
      expect(off(converter(TM, Z18)([e, n]), latLonToTm(lat, lon, Z18.tm!))).toBeLessThan(0.001);
    }
  });
  test('the worked example [3], ten degrees from its meridian, to a hundredth of a millimetre', () => {
    const p = { lon0: 13 + 35 / 60 + 7.692 / 3600, k0: 1.00000254, fe: 84182.879, fn: -6226307.864 };
    expect(off(latLonToTm(66, 24, p), [555304.016555, 1135809.413803])).toBeLessThan(1e-5);
    const [lat, lon] = tmToLatLon(555304.016555, 1135809.413803, p);
    expect(lat).toBeCloseTo(66, 9); expect(lon).toBeCloseTo(24, 9);
  });
  test('every system there and back, from and to every other one, to better than a tenth of a millimetre', () => {
    for (const a of SYSTEMS.filter((s) => s.tm)) for (const b of SYSTEMS) for (const lat of [55, 60, 65, 69]) for (const dl of [-3, 0, 1.4, 3]) {
      if (b.tm && Math.abs(a.tm!.lon0 + dl - b.tm.lon0) > 13) continue;       // no one uses a zone from there
      const p = latLonToTm(lat, a.tm!.lon0 + dl, a.tm!);
      expect(off(converter(b, a)(converter(a, b)(p)), p)).toBeLessThan(1e-4);
    }
  });
});

describe('the systems', () => {
  test('are known by what files and people call them', () => {
    for (const [text, id] of [['EPSG:3011', 'EPSG:3011'], ['3011', 'EPSG:3011'], [3006, 'EPSG:3006'], ['urn:ogc:def:crs:EPSG::3006', 'EPSG:3006'], ['urn:ogc:def:crs:EPSG:9.8:3011', 'EPSG:3011'],
      ['http://www.opengis.net/def/crs/EPSG/0/3010', 'EPSG:3010'], ['urn:ogc:def:crs:OGC:1.3:CRS84', 'EPSG:4326'], ['SWEREF 99 TM', 'EPSG:3006'], ['sweref99tm', 'EPSG:3006'],
      ['sweref991800', 'EPSG:3011'], ['SWEREF 99 13 30', 'EPSG:3008'], ['utm33n', 'EPSG:25833'], ['WGS84', 'EPSG:4326'], ['EPSG:3021', 'EPSG:3021'], ['RT 90', null], ['', null], [undefined, null]] as const) {
      expect([text, systemId(text)]).toEqual([text, id]);
    }
    expect(systemOf('EPSG:3021')).toBeNull();
    expect(sameSystem(TM, sys(25833))).toBe(true);
    expect(sameSystem(sys(32634), sys(25834))).toBe(true);
    expect(sameSystem(TM, Z18)).toBe(false);
    expect(geoJsonSystem({ crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::3006' } } })).toBe('EPSG:3006');
    expect(geoJsonSystem({ crs: { type: 'name', properties: { name: 'Local grid' } } })).toBe('Local grid');
    expect(geoJsonSystem({})).toBeUndefined();
  });
  test('coordinates of another system are seen, and what is no place gives no number', () => {
    expect(inUse(TM, [674000, 6580000])).toBe(true);
    expect(inUse(Z18, [150000, 6580000])).toBe(true);
    for (const [s, p] of [[TM, [150000, 6580000]], [Z18, [674000, 6580000]], [TM, [6580000, 674000]], [Z18, [6580000, 150000]]] as [typeof TM, P2][]) expect(inUse(s, p)).toBe(false);
    expect(converter(DEG, TM)([674000, 6580000]).every(Number.isNaN)).toBe(true);
  });
  test('the length of SWEREF 99 TM against the ground', () => {
    expect(scaleAt(TM, [500000, 6580000])).toBeCloseTo(0.9996, 7);
    expect(scaleAt(Z18, [150000, 6580000])).toBeCloseTo(1, 7);
    expect(scaleAt(TM, [674000, 6580000])).toBeCloseTo(0.9996 * (1 + (174000 / 0.9996) ** 2 / (2 * 6.388e6 ** 2)), 7);      // the textbook approximation
  });
});

/** A plan turned 25 degrees, its origin at a made-up place; the survey points are 40 m apart on the ground. */
const HOME: P2 = [153200, 6581400], TURN = 25 * Math.PI / 180;
const onGround = ([x, y]: P2): P2 => [HOME[0] + Math.cos(TURN) * x - Math.sin(TURN) * y, HOME[1] + Math.sin(TURN) * x + Math.cos(TURN) * y];
const CORNERS: P2[] = [[0, 0], [40, 0], [40, 30]];
/** Survey points in a system, for a plan that is right in SWEREF 99 18 00 (which is the ground's size to 1 in 10 million here). */
const controls = (s: typeof TM) => CORNERS.map((local) => ({ local, survey: converter(Z18, s)(onGround(local)) }));
const mm = (p: P2): P2 => [Math.round(p[0] * 1000) / 1000, Math.round(p[1] * 1000) / 1000];
const PLOT: [number, number, number, number] = [-50, -50, 50, 50];
const LINE: P2[] = [[-50, -50], [50, -50], [50, 50], [-50, 50]];

describe('a property line in another system', () => {
  test('lands where it is, with its size on the ground, whichever system the points and the file are in', () => {
    for (const points of [TM, Z18, sys(3009), sys(25834)]) for (const file of [TM, Z18, sys(3010), DEG]) {
      const reg = register(controls(points), { crs: points.id, rigid: true });
      const got = localCorners(inSurvey(LINE.map((p) => converter(Z18, file)(onGround(p))), reg, file.id), reg);
      got.forEach((p, i) => expect(off(p, LINE[i]!)).toBeLessThan(0.002));
      expect(Math.abs(signedArea(got))).toBeCloseTo(10000, 0);
      expect(placeProblem(inSurvey(LINE.map((p) => converter(Z18, file)(onGround(p))), reg, file.id), reg)).toBeNull();
    }
  });
  test('where SWEREF 99 TM is 400 ppm short, a rigid fit keeps the size on the ground', () => {
    const Z15 = sys(3009), run = converter(Z15, TM), survey = CORNERS.map((local) => ({ local, survey: run(onGround(local)) })), line = LINE.map((p) => run(onGround(p)));
    const side = (r: P2[]) => off(r[0]!, r[1]!);
    expect(side(line)).toBeCloseTo(99.96, 3);                 // in the file
    const known = register(survey, { crs: 'EPSG:3006', rigid: true });
    expect(side(localCorners(line, known))).toBeCloseTo(100, 3);
    expect(known.rms).toBeLessThan(1e-3);
    expect(side(localCorners(inSurvey(LINE.map(onGround), known, 'EPSG:3009'), known))).toBeCloseTo(100, 3);     // the same line in the local zone
    expect(side(localCorners(line, register(survey, { rigid: true })))).toBeCloseTo(99.96, 3);                   // as before, while the system is not known
  });
  test('nothing changes for points that do not say their system: the same numbers, the same fit', () => {
    const reg = register(controls(TM), { rigid: true }), raw = LINE.map((p) => converter(Z18, TM)(onGround(p)));
    expect(reg.transform.scale).toBe(1);
    expect('crs' in reg).toBe(false);
    for (const from of ['EPSG:3006', 'EPSG:3011', undefined]) expect(inSurvey(raw, reg, from)).toBe(raw);
  });
  test('points in millimetres, and a fit that also scales', () => {
    const reg = register(controls(Z18).map((c) => ({ local: [c.local[0] / 2, c.local[1] / 2] as P2, survey: [c.survey[0] * 1000, c.survey[1] * 1000] as P2 })), { units: 'mm', crs: 'EPSG:3011' });
    const got = localCorners(inSurvey(LINE.map((p) => converter(Z18, TM)(onGround(p))), reg, 'EPSG:3006'), reg);
    got.forEach((p, i) => expect(off(p, [LINE[i]![0] / 2, LINE[i]![1] / 2])).toBeLessThan(0.002));
  });
  test('a likely mistake is named, not acted on', () => {
    const reg = register(controls(Z18), { crs: 'EPSG:3011', rigid: true }), tm = LINE.map((p) => converter(Z18, TM)(onGround(p)));
    expect(placeProblem(tm, reg)).toBe('misfit');
    expect(parcelHint(tm, reg, null, undefined)).toEqual({ kind: 'file', system: 'EPSG:3006' });
    expect(parcelHint(tm, reg, null, 'EPSG:3006')).toEqual({ kind: 'file', system: 'EPSG:3006' });      // the person chose against the file
    expect(parcelHint(tm.map(([e, n]) => [n, e]), reg, 'EPSG:3006', 'EPSG:3006')).toEqual({ kind: 'swapped' });
    expect(parcelHint(LINE.map((p) => { const [e, n] = onGround(p); return [n, e] as P2; }), reg, null, undefined)).toEqual({ kind: 'swapped' });
    const wrong = register(controls(Z18), { crs: 'EPSG:3009', rigid: true });
    expect(placeProblem(inSurvey(tm, wrong, 'EPSG:3006'), wrong)).toBe('misfit');
    expect(parcelHint(tm, wrong, 'EPSG:3006', 'EPSG:3006')).toEqual({ kind: 'points', system: 'EPSG:3011' });
    // a file that says its system tells which one points of an unknown system fit
    expect(parcelHint(tm, register(controls(Z18), { rigid: true }), null, 'EPSG:3006')).toEqual({ kind: 'points', system: 'EPSG:3011' });
    expect(parcelHint(tm.map(([e, n]) => [e + 40000, n]), reg, null, undefined)).toBeNull();
    // a swapped file that is converted lands nowhere at all, and that is said too
    expect(placeProblem(inSurvey(tm.map(([e, n]) => [n, e]), reg, 'EPSG:3006'), reg)).toBe('misfit');
  });
  test('GeoJSON without a system is latitude and longitude when it can be; a CSV never says', () => {
    const deg = [[15.001, 59.001], [15.002, 59.001], [15.002, 59.002]] as P2[];
    expect(outlineSystem(JSON.stringify({ type: 'Polygon', coordinates: [deg] }), deg)).toBe('EPSG:4326');
    expect(outlineSystem('{"type":"Polygon","coordinates":[]}', LINE)).toBeUndefined();
    expect(outlineSystem('x,y\n15.001,59.001\n', deg)).toBeUndefined();
  });
});

/** The ground above the sea by the plan's x and y, and a grid of it 1 m apart in a system. */
const ground = ([x, y]: P2) => 30 + 0.05 * x - 0.03 * y + 2 * Math.exp(-((x - 20) ** 2 + (y + 15) ** 2) / 200);
const back = ([e, n]: P2): P2 => { const a = e - HOME[0], b = n - HOME[1]; return [Math.cos(TURN) * a + Math.sin(TURN) * b, Math.cos(TURN) * b - Math.sin(TURN) * a]; };
function gridIn(s: typeof TM, size = 200): HeightFile {
  const [e0, n0] = converter(Z18, s)(HOME), west = Math.round(e0 - size / 2), north = Math.round(n0 + size / 2), run = converter(s, Z18), values = new Float64Array(size * size);
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) values[r * size + c] = ground(back(run([west + c, north - r])));
  return { kind: 'grid', metres: true, epsg: Number(s.id.slice(5)), grid: { width: size, height: size, west, north, dx: 1, dy: 1, values } };
}
const HOUSE = (crs = '    crs: EPSG:3011   # from the municipality\n', points = Z18) => `house: Zone test   # keep me
site:
  plot: [-50, -50, 50, 50]
  registration:
    units: m
${crs}    rigid: true
    datum: 30
    controls:
${controls(points).map((c) => `      - {local: [${c.local}], survey: [${mm(c.survey)}]}`).join('\n')}
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [9, 0], outer: true}
      - {from: [9, 0], to: [9, 7], outer: true}
      - {from: [9, 7], to: [0, 7], outer: true}
      - {from: [0, 7], to: [0, 0], outer: true}
`;

describe('ground heights in another system', () => {
  test('a grid in SWEREF 99 TM on a plan placed in SWEREF 99 18 00: every line and spot at its own height', () => {
    const h = HouseDocument.parse(HOUSE()).house(), reg = fromSpec(h.site.registration!), file = gridIn(TM), s = summaryOf(file), place = placeOf(reg, 'm', s.crs);
    expect(place.systems).toEqual({ from: 'EPSG:3006', to: 'EPSG:3011' });
    expect(heightsProblem(s, place, PLOT)).toBeNull();
    const cut = cutHeights(file, place, PLOT, h.site.footprint);
    expect(cut.covered).toBe(1);
    expect(cut.inside).toBeGreaterThan(9950); expect(cut.inside).toBeLessThan(10060);        // 100 x 100 m, a cell is 0.9997 m
    const plan = planHeights(cut, h, h as never, { level: 30 });
    expect(plan.lines.length).toBeGreaterThan(10);
    for (const l of plan.lines) for (const p of l.points) expect(Math.abs(ground(p) - 30 - l.h)).toBeLessThan(0.06);
    for (const p of plan.points) expect(Math.abs(ground(p.at) - 30 - p.h)).toBeLessThan(0.03);
    // the same ground from the file in the points' own system
    const own = cutHeights(gridIn(Z18), placeOf(reg, 'm', 'EPSG:3011'), PLOT, h.site.footprint);
    expect(cut.house!.mid).toBeCloseTo(own.house!.mid, 2);
    // drawn where it lies: turned against the plan, by the angle between the two grids too
    for (const p of extentOnPlan(s, place)) expect(Math.hypot(p[0], p[1])).toBeLessThan(145);
  });
  test('contour lines in latitude and longitude, and a grid in them refused', async () => {
    const h = HouseDocument.parse(HOUSE()).house(), reg = fromSpec(h.site.registration!), to = converter(Z18, DEG);
    const feature = (points: P2[], elev: number) => ({ type: 'Feature', properties: { elev }, geometry: { type: 'LineString', coordinates: points.map((p) => to(onGround(p))) } });
    const file = await readHeights('c.geojson', new TextEncoder().encode(JSON.stringify({ type: 'FeatureCollection', features: [feature([[-40, 10], [40, 10]], 31), feature([[-40, -20], [40, -20]], 32)] })));
    const s = summaryOf(file), place = placeOf(reg, 'm', s.crs);
    expect(s).toMatchObject({ degrees: true, crs: 'EPSG:4326' });
    expect(heightsProblem(s, placeOf(reg, 'm'), PLOT)).toBe('degrees');
    expect(heightsProblem(s, place, PLOT)).toBeNull();
    const cut = cutHeights(file, place, PLOT, h.site.footprint);
    expect(cut.features!.map((f) => f.height)).toEqual([31, 32]);
    expect(off(cut.features![0]!.points[0]!, [-40, 10])).toBeLessThan(0.002);
    expect(heightsProblem({ kind: 'grid', extent: [18, 59, 18.01, 59.01], count: 4, degrees: true }, placeOf(reg, 'm', 'EPSG:4326'), PLOT)).toBe('degrees');
  });
  test('a file far away says what would put it right', () => {
    const reg = fromSpec(HouseDocument.parse(HOUSE()).house().site.registration!), s = summaryOf(gridIn(TM));
    expect(heightsProblem(s, placeOf(reg, 'm'), PLOT)).toBe('misfit');
    expect(heightsHint({ ...s, crs: undefined }, reg, 'm', null, PLOT)).toEqual({ kind: 'file', system: 'EPSG:3006' });
    const [a, b, c, d] = s.extent;
    expect(heightsHint({ ...s, extent: [b, a, d, c] }, reg, 'm', 'EPSG:3006', PLOT)).toEqual({ kind: 'swapped' });
    expect(heightsHint(s, { ...reg, crs: 'EPSG:3010' }, 'm', 'EPSG:3006', PLOT)).toEqual({ kind: 'points', system: 'EPSG:3011' });
    expect(heightsProblem({ ...s, extent: [b, a, d, c] }, placeOf(reg, 'm', 'EPSG:3006'), PLOT)).toBe('misfit');
  });
});

describe('in the house file', () => {
  test('the system is read, kept and refused when it is none; it goes with the location', () => {
    const doc = HouseDocument.parse(HOUSE()), stored = doc.house().site.registration!;
    expect(stored.crs).toBe('EPSG:3011');
    expect(registrationToData(fromSpec(stored))).toEqual(stored);
    expect(HouseDocument.parse(HOUSE('    crs: 3011\n')).house().site.registration!.crs).toBe('EPSG:3011');
    expect(HouseDocument.parse(HOUSE('    crs: EPSG:3021\n')).house().site.registration!.crs).toBe('EPSG:3021');       // not one that is converted
    expect(() => HouseDocument.parse(HOUSE('    crs: Local\n')).house()).toThrow('site.registration.crs');
    expect('crs' in HouseDocument.parse(HOUSE('')).house().site.registration!).toBe(false);
    expect(stripLocation(HOUSE()).text).not.toMatch(/EPSG|registration|municipality/);
  });
  test('the editor changes only the system, keeps it when it is not mentioned, and takes it out', () => {
    const doc = HouseDocument.parse(HOUSE()), stored = doc.house().site.registration!, points = stored.controls.map((c, from) => ({ local: c.local, survey: c.survey, from }));
    writeSurveyPoints(doc, points, 'm', true, stored);
    expect(doc.toString()).toBe(HOUSE());
    writeSurveyPoints(doc, points, 'm', true, stored, 'EPSG:3010');
    expect(doc.toString()).toBe(HOUSE().replace('3011', '3010'));
    writeSurveyPoints(doc, points, 'm', true, doc.house().site.registration, null);
    expect(doc.house().site.registration!.crs).toBeUndefined();
  });
  test('points that are not where their system is used', () => {
    const p = controls(Z18).map((c) => ({ local: c.local, survey: mm(c.survey) }));
    expect(checkPoints(p, 'm', true, 'EPSG:3011').troubles).toEqual([]);
    expect(checkPoints(p, 'm', true).troubles).toEqual([]);
    expect(checkPoints(p, 'm', true, 'EPSG:3006').troubles).toEqual([{ kind: 'outside', system: 'EPSG:3006' }]);
    const tm = checkPoints(controls(TM).map((c) => ({ local: c.local, survey: mm(c.survey) })), 'm', true, 'EPSG:3006');
    expect(tm.troubles).toEqual([]);
    expect(tm.max).toBeLessThan(0.002);
  });
});

test('the command line stores the system, converts, and says why it does not', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'crs-')), at = (f: string) => join(dir, f), log = console.log, error = console.error;
  let said = '';
  const run = async (f: () => Promise<number>) => {
    said = '';
    console.log = console.error = (x: string) => { said += x; };
    try { return await f(); } finally { console.log = log; console.error = error; }
  };
  const terrain = (...args: string[]) => Bun.spawnSync([process.execPath, 'src/cli/main.ts', 'terrain', 'import', ...args], { timeout: 90000 });
  try {
    await writeFile(at('house.yaml'), HOUSE(''));
    const tm = LINE.map((p) => mm(converter(Z18, TM)(onGround(p))));
    await writeFile(at('line.csv'), `x,y\n${tm.join('\n')}\n`);
    await writeFile(at('line.geojson'), JSON.stringify({ type: 'Polygon', crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::3006' } }, coordinates: [[...tm, tm[0]]] }));
    expect(await run(() => runRegister([at('house.yaml'), at('line.csv'), '--crs', 'EPSG:3006'], 'import-parcel'))).toBe(2);
    expect(said).toContain('do not say which system');
    expect(await run(() => runRegister([at('house.yaml'), at('line.geojson')], 'import-parcel'))).toBe(0);
    expect(JSON.parse(said).warnings.join()).toContain('both must be the same');
    expect(await run(() => runRegister([at('house.yaml'), '--crs', 'nowhere']))).toBe(2);
    expect(await run(() => runRegister([at('house.yaml'), '--crs', 'EPSG:3006']))).toBe(0);
    expect(JSON.parse(said).warnings.join()).toContain('not where SWEREF 99 TM is used');
    expect(await run(() => runRegister([at('house.yaml'), '--crs', 'sweref991800', '--write']))).toBe(0);
    const stored = await readFile(at('house.yaml'), 'utf8');
    expect(stored).toContain('crs: EPSG:3011');
    expect(stored).toContain('# keep me');
    for (const args of [[at('line.geojson')], [at('line.csv'), '--crs', 'EPSG:3006']]) {
      expect(await run(() => runRegister([at('house.yaml'), ...args], 'import-parcel'))).toBe(0);
      const out = JSON.parse(said);
      expect(out.converted).toEqual({ from: 'EPSG:3006', to: 'EPSG:3011' });
      out.outline.forEach((p: P2, i: number) => expect(off(p, LINE[i]!)).toBeLessThan(0.003));
      expect([...out.warnings, ...out.preview.warnings]).toEqual([]);
    }
    expect(await run(() => runRegister([at('house.yaml'), at('line.csv'), '--crs', 'EPSG:3010'], 'import-parcel'))).toBe(0);
    expect(JSON.parse(said).warnings.join()).toContain('file is in SWEREF 99 TM');
    // the place on the map follows the system of the points
    expect(await run(() => runGeo([at('house.yaml'), 'from-registration']))).toBe(0);
    const [lat, lon] = tmToLatLon(HOME[0], HOME[1], Z18.tm!), k = metresPerDegree(lat), geo = JSON.parse(said).geo;
    expect(Math.hypot((geo.lat - lat) * k.lat, (geo.lon - lon) * k.lon)).toBeLessThan(0.02);

    const file = gridIn(TM, 130), g = (file as Extract<HeightFile, { kind: 'grid' }>).grid;
    await writeFile(at('dem.asc'), `ncols 130\nnrows 130\nxllcenter ${g.west}\nyllcenter ${g.north - 129}\ncellsize 1\n${[...g.values].map((v) => v.toFixed(3)).join(' ')}\n`);
    const plain = terrain(at('house.yaml'), at('dem.asc'));
    expect(plain.exitCode).toBe(2);
    expect(plain.stderr.toString()).toContain('it fits if the file is in SWEREF 99 TM (EPSG:3006)');
    const done = terrain(at('house.yaml'), at('dem.asc'), '--crs', 'sweref99tm');
    expect(done.stderr.toString()).toBe('');
    const out = JSON.parse(done.stdout.toString());
    expect(out.converted).toEqual({ from: 'EPSG:3006', to: 'EPSG:3011' });
    for (const p of out.points as { at: P2; h: number }[]) expect(Math.abs(ground(p.at) - 30 - p.h)).toBeLessThan(0.03);
  } finally { await rm(dir, { recursive: true, force: true }); }
}, 180000);   // CLI runs; slow under a loaded landing (#760)

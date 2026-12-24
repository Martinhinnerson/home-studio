import { describe, expect, test } from 'bun:test';
import { parseControlCsv, applyTransform, detectUnits, fitSimilarity, fromSpec, heightToLocal, importParcel, parsePoints, previewImport, register, registrationToData, toLocal, UNIT_FACTOR } from '../src/io/registration.ts';
import { normalize } from '../src/core/normalize.ts';
import { HouseDocument } from '../src/core/document.ts';
import type { P2, Parcel } from '../src/core/spec.ts';

const T = { scale: 1.0002, rotation: 17, translate: [12.5, -3.25] as P2 };
const inv = (t: typeof T) => (p: P2): P2 => { const a = -t.rotation * Math.PI / 180, q = [p[0] - t.translate[0], p[1] - t.translate[1]]; return [(Math.cos(a) * q[0] - Math.sin(a) * q[1]) / t.scale, (Math.sin(a) * q[0] + Math.cos(a) * q[1]) / t.scale]; };
const survey = (l: P2): P2 => { const s = inv(T)(l); return [s[0] + 6580000, s[1] + 140000]; };   // SWEREF-like magnitude
const pairs = ([[0, 0], [10, 0], [10, 8], [-4, 6]] as P2[]).map(l => ({ local: l, survey: survey(l) }));

describe('fit', () => {
  test('exact with 2 and 3 points (rotation, scale, translation)', () => {
    for (const n of [2, 3]) {
      const f = fitSimilarity(pairs.slice(0, n));
      expect(f.transform.scale).toBeCloseTo(T.scale, 5);
      expect(f.transform.rotation).toBeCloseTo(T.rotation, 4);
      expect(f.rms).toBeLessThan(1e-5);
      const q = applyTransform(f.transform, pairs[3].survey);
      expect(Math.hypot(q[0] - pairs[3].local[0], q[1] - pairs[3].local[1])).toBeLessThan(1e-3);
    }
  });
  test('rigid keeps scale 1; needs 2 points', () => {
    expect(fitSimilarity(pairs, { rigid: true }).transform.scale).toBe(1);
    expect(() => fitSimilarity(pairs.slice(0, 1))).toThrow(/at least 2/);
  });
  test('noisy points give residuals and an RMS', () => {
    const noisy = pairs.map((p, i) => ({ local: [p.local[0] + (i % 2 ? 0.05 : -0.05), p.local[1] + (i === 2 ? 0.08 : 0)] as P2, survey: p.survey }));
    const f = fitSimilarity(noisy);
    expect(f.residuals).toHaveLength(4);
    expect(f.rms).toBeGreaterThan(0.01);
    expect(f.rms).toBeLessThan(0.15);
    expect(f.max).toBeGreaterThanOrEqual(f.rms);
  });
});

describe('units and datum', () => {
  test('mm detected from magnitude, hint wins, feet by hint', () => {
    expect(detectUnits([[0, 0], [15000, 9000]]).units).toBe('mm');
    expect(detectUnits([[0, 0], [15, 9]]).units).toBe('m');
    expect(detectUnits([[0, 0], [15000, 9000]], 'm').units).toBe('m');
    expect(UNIT_FACTOR[detectUnits([[0, 0], [1, 1]], 'ft').units]).toBe(0.3048);
    expect(() => detectUnits([], 'yd')).toThrow();
  });
  test('mm registration converts to metres', () => {
    const reg = register([{ local: [0, 0], survey: [0, 0] }, { local: [10, 0], survey: [10000, 0] }], { units: 'mm' });
    expect(reg.transform.scale).toBeCloseTo(1, 6);
    expect(toLocal(reg, [5000, 2000])[0]).toBeCloseTo(5, 6);
  });
  test('datum fitted from heights', () => {
    const reg = register([{ local: [0, 0], survey: [0, 0], localZ: 0, surveyZ: 42.5 }, { local: [10, 0], survey: [10, 0], localZ: 1, surveyZ: 43.5 }]);
    expect(reg.datum).toBe(42.5);
    expect(heightToLocal(reg, 44)).toBe(1.5);
  });
});

describe('preview and storage', () => {
  test('preview reports bounds and warns', () => {
    const reg = register(pairs.slice(0, 2));
    const p = previewImport(pairs.map(x => x.survey), reg, { plot: [-10, -10, 20, 20] });
    expect(p.transformedBounds![0]).toBeCloseTo(-4, 2);
    expect(p.warnings.some(w => /only 2 control/.test(w))).toBe(true);
    const far = previewImport([[0, 0], [10, 10]], reg, { plot: [-10, -10, 20, 20] });
    expect(far.warnings.some(w => /far outside/.test(w))).toBe(true);
    const bad = register([...pairs.slice(0, 3), { local: [50, 50], survey: pairs[3].survey }]);
    expect(previewImport([], bad).warnings.some(w => /residual/.test(w))).toBe(true);
  });
  test('registration round-trips through the house file', () => {
    const reg = register(pairs, { units: 'm', datum: 1.5 });
    const doc = HouseDocument.parse('house: T\nsite:\n  plot: [0, 0, 10, 10]\n# keep\nfloors:\n  - id: g\n    z: 0\n    walls: [{from: [1, 1], to: [5, 1], outer: true}, {from: [5, 1], to: [5, 5], outer: true}, {from: [5, 5], to: [1, 5], outer: true}, {from: [1, 5], to: [1, 1], outer: true}]\n    rooms: [{key: r, name: R, rects: [[1, 1, 5, 5]]}]\n');
    doc.set(['site', 'registration'], registrationToData(reg));
    const spec = normalize(HouseDocument.parse(doc.toString()).raw()).site.registration!;
    expect(spec.controls).toHaveLength(4);
    expect(doc.toString()).toContain('# keep');
    const back = fromSpec(spec);
    expect(back.transform.scale).toBeCloseTo(T.scale, 3);   // survey coordinates are rounded to mm in the file
    expect(back.datum).toBe(1.5);
    const doc0 = HouseDocument.parse(doc.toString());
    expect(() => normalize({ ...doc0.raw(), site: { plot: [0, 0, 1, 1], registration: { controls: [{ local: [0, 0], survey: [0, 0] }] } } } as any)).toThrow(/at least 2/);
  });
});

describe('parcel import', () => {
  const reg = register(pairs);
  const ring = [[0, 0], [10, 0], [10, 8], [0, 8]].map(l => survey(l as P2));
  test('csv and geojson parse; closing point dropped', () => {
    expect(parsePoints('x,y\n1,2\n3,4\n').length).toBe(2);
    const gj = JSON.stringify({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] } });
    const pts = parsePoints(gj, 'p.geojson');
    expect(importParcel(undefined, pts, reg).parcel.outline).toHaveLength(4);
  });
  test('first import creates setbacks, reimport keeps manual setbacks and edge overrides', () => {
    const first = importParcel(undefined, ring, reg, { defaultSetback: 4 });
    expect(first.mode).toBe('create');
    expect(first.parcel.outline[2]).toEqual([10, 8]);
    const edited: Parcel = { outline: [[0, 0], [1, 0], [1, 1], [0, 1]], setbacks: { default: 3, edges: { 1: 6, 3: 2 } } };
    const again = importParcel(edited, ring, reg, { defaultSetback: 99 });
    expect(again.mode).toBe('reimport');
    expect(again.parcel.setbacks).toEqual({ default: 3, edges: { 1: 6, 3: 2 } });
    expect(again.parcel.outline[1]).toEqual([10, 0]);
    const tri = importParcel(edited, ring.slice(0, 3), reg);
    expect(tri.parcel.setbacks.edges).toEqual({ 1: 6 });
    expect(tri.warnings.join()).toMatch(/edge 3 dropped/);
  });
  test('bad outline rejected', () => {
    expect(() => importParcel(undefined, [[0, 0], [1, 1]], null)).toThrow(/parcel outline/);
  });
});

const fl = `floors:\n  - id: g\n    z: 0\n    walls: [{from: [1, 1], to: [5, 1], outer: true}, {from: [5, 1], to: [5, 5], outer: true}, {from: [5, 5], to: [1, 5], outer: true}, {from: [1, 5], to: [1, 1], outer: true}]\n    rooms: [{key: r, name: R, rects: [[1, 1, 5, 5]]}]\n`;

describe('cli', () => {
  test('register --write then import-parcel keeps setbacks', async () => {
    const { mkdtempSync, writeFileSync, readFileSync } = await import('node:fs');
    const dir = mkdtempSync('/tmp/reg-'), f = dir + '/h.yaml';
    writeFileSync(f, `house: T\nsite:\n  plot: [-10, -10, 30, 30]\n  parcel: {outline: [[0, 0], [5, 0], [5, 5], [0, 5]], setbacks: {default: 3, edges: {1: 6}}}\n${fl}`);
    const { runRegister } = await import('../src/cli/register.ts');
    const log = console.log; let last = '';
    console.log = (x: string) => { last = x; };
    try {
      expect(await runRegister([f, '--control', '0,0=100,200', '--control', '10,0=110,200', '--write'])).toBe(0);
      expect(JSON.parse(last).rms).toBeLessThan(1e-6);
      writeFileSync(dir + '/p.csv', 'E,N\n100,200\n110,200\n110,208\n100,208\n');
      expect(await runRegister([f, dir + '/p.csv', '--write'], 'import-parcel')).toBe(0);
    } finally { console.log = log; }
    const h = normalize(HouseDocument.parse(readFileSync(f, 'utf8')).raw()).site;
    expect(h.parcel!.outline[2]).toEqual([10, 8]);
    expect(h.parcel!.setbacks).toEqual({ default: 3, edges: { 1: 6 } });
    expect(h.registration!.controls).toHaveLength(2);
  });
});

describe('control csv', () => {
  test('header, semicolons and decimal commas', () => {
    const c = parseControlCsv('name;x;y;east;north\nA;0;0;100,5;200,25\nB;10;0;110,5;200,25\n');
    expect(c).toHaveLength(2);
    expect(c[0]).toEqual({ name: 'A', local: [0, 0], survey: [100.5, 200.25] });
  });
  test('comma header in any order, heights, no header', () => {
    const c = parseControlCsv('name,east,north,x,y,z,h\nA,100,200,0,0,0,50\nB,110,200,10,0,0,50\n');
    expect(c[1]).toMatchObject({ local: [10, 0], survey: [110, 200], localZ: 0, surveyZ: 50 });
    expect(parseControlCsv('0,0,100,200\n10,0,110,200')[1].name).toBe('C2');
    expect(parseControlCsv('P1,0,0,100,200\nP2,10,0,110,200')[0].name).toBe('P1');
  });
  test('row-level errors', () => {
    expect(() => parseControlCsv('name,x,y,east,north\nA,0,0,100,200\nB,1,x,110,200')).toThrow(/line 3: y "x" is not a number/);
    expect(() => parseControlCsv('name,x,y,east\nA,0,0,1')).toThrow(/lacks column "north"/);
    expect(() => parseControlCsv('0,0,1\n')).toThrow(/line 1/);
    expect(() => parseControlCsv('0,0,100,200\n')).toThrow(/at least 2/);
    expect(() => parseControlCsv('')).toThrow(/empty/);
  });
});

describe('reimport keeps hand-edited corners', () => {
  const reg = register(pairs);
  const ring = [[0, 0], [10, 0], [10, 8], [0, 8]].map(l => survey(l as P2));
  test('moved corner kept, others updated, --replace overwrites', () => {
    const first = importParcel(undefined, ring, reg).parcel;
    expect(first.imported).toEqual(first.outline);
    const edited: Parcel = { ...first, outline: first.outline.map((p, i) => (i === 2 ? [10.5, 8.5] : p) as P2) };
    const ring2 = [[0, 0], [11, 0], [11, 8], [0, 8]].map(l => survey(l as P2));
    const r = importParcel(edited, ring2, reg);
    expect(r.kept).toEqual([2]);
    expect(r.parcel.outline).toEqual([[0, 0], [11, 0], [10.5, 8.5], [0, 8]]);
    expect(r.parcel.imported![2]).toEqual([11, 8]);
    expect(r.warnings.join()).toMatch(/kept 1 hand-edited/);
    const rep = importParcel(edited, ring2, reg, { replace: true });
    expect(rep.kept).toEqual([]);
    expect(rep.parcel.outline[2]).toEqual([11, 8]);
  });
  test('without a stored copy everything is replaced with a warning', () => {
    const r = importParcel({ outline: [[0, 0], [1, 0], [1, 1], [0, 1]], setbacks: { default: 0, edges: {} } }, ring, reg);
    expect(r.kept).toEqual([]);
    expect(r.warnings.join()).toMatch(/no last-imported copy/);
  });
  test('cli: --controls file and --dry writes nothing', async () => {
    const { mkdtempSync, writeFileSync, readFileSync } = await import('node:fs');
    const dir = mkdtempSync('/tmp/reg2-'), f = dir + '/h.yaml';
    const src = `house: T\nsite:\n  plot: [-10, -10, 30, 30]\n${fl}`;
    writeFileSync(f, src);
    writeFileSync(dir + '/c.csv', 'name;x;y;east;north\nA;0;0;100,0;200,0\nB;10;0;110,0;200,0\nC;0;10;100,0;210,0\n');
    writeFileSync(dir + '/p.csv', 'E,N\n100,200\n110,200\n110,208\n100,208\n');
    const { runRegister } = await import('../src/cli/register.ts');
    const log = console.log; let last = '';
    console.log = (x: string) => { last = x; };
    try {
      expect(await runRegister([f, '--controls', dir + '/c.csv', '--dry'])).toBe(0);
      expect(JSON.parse(last)).toMatchObject({ dryRun: true, rms: expect.any(Number) });
      expect(await runRegister([f, dir + '/p.csv', '--controls', dir + '/c.csv', '--write'], 'import-parcel')).toBe(0);
      expect(readFileSync(f, 'utf8')).toContain('imported');
      const doc = HouseDocument.parse(readFileSync(f, 'utf8'));
      doc.set(['site', 'parcel', 'outline'], [[0, 0], [10, 0], [10.5, 8.5], [0, 8]]);
      writeFileSync(f, doc.toString());
      expect(await runRegister([f, dir + '/p.csv', '--controls', dir + '/c.csv', '--dry'], 'import-parcel')).toBe(0);
      expect(JSON.parse(last)).toMatchObject({ dryRun: true, keptCorners: [2], updatedCorners: 0 });
      expect(await runRegister([f, dir + '/p.csv', '--controls', dir + '/c.csv', '--replace', '--dry'], 'import-parcel')).toBe(0);
      expect(JSON.parse(last)).toMatchObject({ keptCorners: [], updatedCorners: 1 });
    } finally { console.log = log; }
  });
});

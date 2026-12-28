// Bringing a property line in from a file (#653): the code `import-parcel` and the editor share, what the editor
// refuses, and that "Remove the location" leaves none of the file's coordinates behind. Invented coordinates only.
import { describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readOutlines } from '../src/app/parcel-import.ts';
import { exportArchive } from '../src/app/project-export.ts';
import { runRegister } from '../src/cli/register.ts';
import { HouseDocument } from '../src/core/document.ts';
import { unpackArchive } from '../src/io/archive.ts';
import { localCorners, placeProblem, writeImportedParcel } from '../src/io/parcel-import.ts';
import { stripLocation } from '../src/io/project-format.ts';
import { fromSpec, importParcel, parseOutlines, parsePoints } from '../src/io/registration.ts';

const HOUSE = `house: Plot test   # keep me
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
`;
const REGISTERED = `${HOUSE}site:
  registration:
    units: m
    controls:
      - {local: [0, 0], survey: [500100, 6500200]}
      - {local: [10, 0], survey: [500110, 6500200]}
`;
const SURVEY = 'x,y\n500090,6500190\n500120,6500190\n500120,6500220\n500090,6500220\n';
const square = (at: number, side: number) => [[at, at], [at + side, at], [at + side, at + side], [at, at + side], [at, at]];
const geojson = JSON.stringify({ type: 'FeatureCollection', features: [
  { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [1, 1] } },
  { type: 'Feature', properties: { beteckning: 'Test 1:2' }, geometry: { type: 'Polygon', coordinates: [square(0, 20)] } },
  { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: [[square(30, 10)], [square(50, 5)]] } },
  { type: 'Feature', properties: {}, geometry: null },
] });

describe('reading a file', () => {
  test('every parcel of a GeoJSON file, with what the file calls it', () => {
    const found = parseOutlines(geojson, 'p.geojson');
    expect(found.map((o) => [o.name, o.points.length])).toEqual([['Test 1:2', 5], [undefined, 5], [undefined, 5]]);
  });
  test('a decimal comma between ; or tab is read as one, not as two columns', () => {
    expect(parsePoints('x;y\n1,5;2,25\n3;4\n5,5\t6')).toEqual([[1.5, 2.25], [3, 4], [5.5, 6]]);
    expect(parsePoints('1,2\n3, 4\n5 6')).toEqual([[1, 2], [3, 4], [5, 6]]);
  });
  test('what cannot be read is refused in plain words', () => {
    for (const [name, text, why] of [
      ['a.png', 'PNG\0\0', 'not a text file'], ['a.geojson', '{"type":', 'could not be read'],
      ['a.json', '{"type":"Topology"}', 'could not be read'], ['a.csv', '1,2\nthree\n', 'Row 2'],
      ['a.csv', 'hello\n', 'at least 3 corners'], ['a.csv', '1,2\n'.repeat(2001), 'too much'],
    ] as const) expect(readOutlines(name, text)).toContain(why);
  });
  test('a position the house cannot place is named', () => {
    const reg = fromSpec(HouseDocument.parse(REGISTERED).house().site.registration!);
    const survey = parsePoints(SURVEY);
    expect(placeProblem([[15.001, 59.001], [15.002, 59.001], [15.002, 59.002]], null)).toBe('degrees');
    expect(placeProblem([[15.001, 59.001], [15.002, 59.001], [15.002, 59.002]], reg)).toBe('degrees');
    expect(placeProblem(survey, null)).toBe('unregistered');
    expect(placeProblem(survey, reg)).toBeNull();
    expect(placeProblem([[0, 0], [30, 0], [30, 30]], reg)).toBe('misfit');
    expect(placeProblem([[0, 0], [30000, 0], [30000, 30000]], null)).toBeNull();   // millimetres
    expect(localCorners(survey, reg)[0]).toEqual([-10, -10]);
  });
});

describe('writing the line', () => {
  const run = (text: string, points = parsePoints(SURVEY)) => {
    const doc = HouseDocument.parse(text), site = doc.house().site;
    const r = importParcel(site.parcel, points, site.registration ? fromSpec(site.registration) : null);
    writeImportedParcel(doc, site.parcel, r.parcel);
    return doc;
  };
  test('the editor writes what the command line writes', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'parcel-import-'));
    try {
      await writeFile(join(dir, 'house.yaml'), REGISTERED);
      await writeFile(join(dir, 'line.csv'), SURVEY);
      const log = console.log;
      console.log = () => {};
      try { expect(await runRegister([join(dir, 'house.yaml'), join(dir, 'line.csv'), '--write'], 'import-parcel')).toBe(0); } finally { console.log = log; }
      expect(await readFile(join(dir, 'house.yaml'), 'utf8')).toBe(run(REGISTERED).toString());
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  test('a side that is gone takes its own setback along, so the file still loads', () => {
    const drawn = `${REGISTERED}  parcel:\n    outline: [[-9, -9], [19, -9], [19, 19], [-9, 19]]\n    setbacks: {default: 4, edges: {1: 6, 3: 2}}\n`;
    const d = run(drawn, parsePoints('500090,6500190\n500120,6500190\n500120,6500220\n'));
    expect(d.house().site.parcel!.setbacks).toEqual({ default: 4, edges: { 1: 6 } });
  });
});

describe('Remove the location', () => {
  const imported = () => {
    const doc = HouseDocument.parse(REGISTERED), site = doc.house().site;
    writeImportedParcel(doc, undefined, importParcel(undefined, parsePoints(SURVEY), fromSpec(site.registration!)).parcel);
    return doc.toString();
  };
  test('nothing the import adds says where the house is once the location is out', () => {
    const text = imported();
    const added = HouseDocument.parse(text).raw() as { site: Record<string, unknown> };
    expect(Object.keys(added.site).sort()).toEqual(['parcel', 'registration']);
    expect(Object.keys(added.site.parcel as object).sort()).toEqual(['imported', 'outline', 'setbacks']);
    const out = stripLocation(text).text;
    expect(out).not.toMatch(/500\d{3}|6500\d{3}|registration/);
    expect(out).toContain('parcel:');
  });
  test('the project export leaves it out too', async () => {
    const built = await exportArchive({ name: 'house.yaml', label: 'house.yaml', handle: null, readFile: async () => { throw new Error('none'); } }, imported());
    const house = new TextDecoder().decode((await unpackArchive(built.bytes)).files.get('house.yaml')!);
    expect(built.left.has('position')).toBe(true);
    expect(house).not.toMatch(/500\d{3}|6500\d{3}|registration/);
  });
});

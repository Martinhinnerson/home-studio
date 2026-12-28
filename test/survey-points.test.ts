// Survey points in the editor (#655): the same points, fit and file as `home-studio register`, what looks wrong about
// them, and that they go with the location. Invented coordinates only.
import { describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { snapCorner } from '../src/app/geo-pick.ts';
import { exportArchive } from '../src/app/project-export.ts';
import { readCoordinate, readCoordinates, surveySummary } from '../src/app/survey-points.ts';
import { runRegister } from '../src/cli/register.ts';
import { HouseDocument } from '../src/core/document.ts';
import type { P2, SiteRegistration } from '../src/core/spec.ts';
import { unpackArchive } from '../src/io/archive.ts';
import { stripLocation } from '../src/io/project-format.ts';
import { fromSpec, register, residualsOf, toLocal } from '../src/io/registration.ts';
import { checkPoints, writeSurveyPoints, type SurveyPoint } from '../src/io/survey-points.ts';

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
/** The survey of a plan turned by `deg`, to the millimetre. */
const at = (deg: number, k = 1) => ([x, y]: P2): P2 => {
  const a = deg * Math.PI / 180, mm = (v: number) => Math.round(v * 1000) / 1000;
  return [mm(500100 + k * (Math.cos(a) * x - Math.sin(a) * y)), mm(6500200 + k * (Math.sin(a) * x + Math.cos(a) * y))];
};
const CORNERS: P2[] = [[0, 0], [8, 0], [8, 6], [-20, 15]];
const points = (survey = at(17.3), n = 4): SurveyPoint[] => CORNERS.slice(0, n).map((local) => ({ local, survey: survey(local) }));
const kinds = (p: SurveyPoint[], units: 'm' | 'mm' | 'ft' = 'm', rigid = true) => checkPoints(p, units, rigid).troubles.map((x) => x.kind);

describe('how well the points agree', () => {
  test('the fit holds on whole survey coordinates, turned and with a size change', () => {
    for (const [deg, k] of [[17.3, 1], [0, 1.0004], [33.123, 1.0004]] as const) {
      const reg = register(points(at(deg, k)));
      expect(Math.max(...residualsOf(reg))).toBeLessThan(0.002);        // it was off by metres
      const far = toLocal(reg, at(deg, k)([60, 40]));
      expect(Math.hypot(far[0] - 60, far[1] - 40)).toBeLessThan(0.01);
    }
  });
  test('good points: no trouble, and the error per point', () => {
    const c = checkPoints(points(), 'm', true);
    expect(c.troubles).toEqual([]);
    expect(c.residuals).toHaveLength(4);
    expect(c.max).toBeLessThan(0.002);
    expect(c.reg!.transform.scale).toBe(1);
  });
  test('fewer than two points say nothing yet', () => expect(checkPoints(points().slice(0, 1), 'm', true)).toEqual({ reg: null, residuals: [], max: 0, troubles: [] }));
  test('what is wrong is named', () => {
    const p = points();
    const swap = (x: SurveyPoint): SurveyPoint => ({ ...x, survey: [x.survey[1], x.survey[0]] });
    expect(checkPoints([p[0]!, swap(p[1]!), p[2]!], 'm', true).troubles).toEqual([{ kind: 'swapped', points: [1] }]);
    expect(checkPoints(p.slice(0, 2).map(swap), 'm', true).troubles).toEqual([{ kind: 'swapped', points: [0, 1] }]);
    // a local survey, where the size of the numbers says nothing
    const local = points(([x, y]) => [y + 100, x + 200]);
    expect(kinds(local)).toEqual(['mirrored']);
    expect(kinds(local.map(swap))).toEqual([]);
    expect(checkPoints(p.map((x, i) => (i === 2 ? { ...x, survey: [x.survey[0] + 2, x.survey[1]] as P2 } : x)), 'm', true).troubles).toEqual([{ kind: 'odd', point: 2 }]);
    expect(kinds(p.map((x, i) => ({ ...x, survey: [x.survey[0] + [0, 3, -4, 9][i]!, x.survey[1] - [2, 0, 5, 1][i]!] as P2 })))).toEqual(['disagree']);
    expect(checkPoints(points(([x, y]) => [x / 0.3048, y / 0.3048]), 'm', true).troubles).toEqual([{ kind: 'units', units: 'ft' }]);
    expect(kinds(points(at(5, 1.1), 2))).toEqual(['size']);
    expect(kinds([{ local: [0, 0], survey: [500100, 6500200] }, { local: [1, 0], survey: [500101, 6500200] }])).toEqual(['close']);
    expect(kinds([{ local: [0, 0], survey: [500100, 6500200] }, { local: [8, 0], survey: [500100, 6500200] }])).toEqual(['same']);
    expect(kinds([{ local: [0, 0], survey: [15.001, 59.001] }, { local: [8, 0], survey: [15.0011, 59.001] }])).toEqual(['degrees']);
  });
  test('a size change register has stored is told', () => {
    expect(kinds(points(at(5, 1.1)), 'm', false)).toEqual(['size']);
    expect(kinds(points(at(5, 1.0004)), 'm', false)).toEqual([]);
  });
});

describe('typed coordinates', () => {
  test('decimal comma, spaces between thousands, and a pair', () => {
    expect(readCoordinate('6 580 002,50')).toEqual({ ok: true, value: 6580002.5 });
    expect(readCoordinate('674001.25')).toEqual({ ok: true, value: 674001.25 });
    expect(readCoordinate('north').ok).toBe(false);
    for (const s of ['674001.25, 6580002.5', '674001,25; 6580002,5', '674001,25 6580002,5', '674001.25,6580002.5', '674 001,25; 6 580 002,5', '674001.25\t6580002.5']) expect(readCoordinates(s)).toEqual([674001.25, 6580002.5]);
    for (const s of ['674001,25', '6 580 002', '1 2 3', '', 'a, b']) expect(readCoordinates(s)).toBeNull();
    expect(snapCorner([], [1.234, 5], 0)).toEqual([1.23, 5]);
  });
});

describe('in the house file', () => {
  const quiet = async <T>(run: () => Promise<T>): Promise<{ out: any; code: T }> => {
    const log = console.log; let out = '';
    console.log = (x: string) => { out = x; };
    try { return { code: await run(), out: JSON.parse(out) }; } finally { console.log = log; }
  };
  const site = (doc: HouseDocument) => doc.house().site.registration;
  test('the command line reads what the editor writes, and fits it the same', async () => {
    const doc = HouseDocument.parse(HOUSE), p = points();
    writeSurveyPoints(doc, p, 'm', true);
    expect(doc.toString()).toContain('# keep me');
    const dir = await mkdtemp(join(tmpdir(), 'survey-'));
    try {
      const file = join(dir, 'h.yaml');
      await writeFile(file, doc.toString());
      const { out, code } = await quiet(() => runRegister([file]));
      expect(code).toBe(0);
      expect(out.transform).toEqual(fromSpec(site(doc)!).transform);
      expect(out.rms).toBe(checkPoints(p, 'm', true).reg!.rms);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  test('the editor changes what the command line wrote: names, heights and comments stay', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'survey-'));
    try {
      const file = join(dir, 'h.yaml');
      await writeFile(file, HOUSE);
      await quiet(() => runRegister([file, '--write', '--control', '0,0,0=500100,6500200,40', '--control', '8,0,1=500108,6500200,41', '--control', '8,6=500108,6500206']));
      const doc = HouseDocument.parse((await readFile(file, 'utf8')).replace(/^.*name: C2.*$/m, (line) => `${line}   # the gate`));
      const stored = site(doc)!;
      expect(stored.datum).toBe(40);
      const p: SurveyPoint[] = stored.controls.map((c, from) => ({ local: c.local, survey: c.survey, from }));
      const same = doc.toString();
      writeSurveyPoints(doc, p, 'm', false, stored);
      expect(doc.toString()).toBe(same);
      writeSurveyPoints(doc, [{ ...p[1]!, survey: [500108.5, 6500200] }, p[2]!, { local: [0, 6], survey: [500100, 6500206] }], 'm', true, stored);
      const now = site(doc)!;
      expect(now.controls.map((c) => c.name)).toEqual(['C2', 'C3', undefined]);
      expect(now.controls[0]).toMatchObject({ survey: [500108.5, 6500200], local_z: 1, survey_z: 41 });
      expect(now.rigid).toBe(true);
      expect(now.datum).toBe(40);
      expect(doc.toString()).toContain('# the gate');
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  test('points on one line of YAML, units left out, and all of them removed', () => {
    const doc = HouseDocument.parse(`${HOUSE}site:\n  grade: 0   # flat\n  registration: {controls: [{local: [0, 0], survey: [500100, 6500200]}, {local: [8, 0], survey: [500108, 6500200]}]}\n`);
    const stored = site(doc)!, p: SurveyPoint[] = stored.controls.map((c, from) => ({ local: c.local, survey: c.survey, from }));
    const text = doc.toString();
    writeSurveyPoints(doc, p, 'm', false, stored);
    expect(doc.toString()).toBe(text);
    writeSurveyPoints(doc, points(), 'm', false, stored);      // both replaced
    expect(site(doc)!.controls.map((c) => c.local)).toEqual(CORNERS);
    writeSurveyPoints(doc, [], 'm', false, site(doc));
    expect(site(doc)).toBeUndefined();
    expect(doc.toString()).toContain('grade: 0   # flat');
    const bare = HouseDocument.parse(HOUSE);
    writeSurveyPoints(bare, points(), 'm', true);
    writeSurveyPoints(bare, [], 'm', true, site(bare));
    expect(site(bare)).toBeUndefined();
  });
  test('removing the location takes every point along, in the text and in the project export', async () => {
    const doc = HouseDocument.parse(HOUSE);
    writeSurveyPoints(doc, points(), 'm', true);
    const gone = /500\d{3}|65\d{5}|registration|survey|controls/;
    expect(doc.toString()).toMatch(gone);
    expect(stripLocation(doc.toString())).toMatchObject({ removed: ['site.registration'] });
    expect(stripLocation(doc.toString()).text).not.toMatch(gone);
    const built = await exportArchive({ name: 'house.yaml', label: 'house.yaml', handle: null, readFile: async () => { throw new Error('none'); } }, doc.toString());
    expect(built.left.has('position')).toBe(true);
    for (const [, bytes] of (await unpackArchive(built.bytes)).files) expect(new TextDecoder().decode(bytes)).not.toMatch(gone);
  });
  test('the House tab says how many and how well', () => {
    const doc = HouseDocument.parse(HOUSE);
    expect(surveySummary(undefined)).toContain('No survey points yet');
    writeSurveyPoints(doc, points(), 'm', true);
    expect(surveySummary(site(doc))).toBe('4 survey points, agree to within 0.01 m');
    const bad: SiteRegistration = { units: 'm', rigid: true, datum: 0, controls: [{ local: [0, 0], survey: [0, 0] }, { local: [8, 0], survey: [10, 0] }] };
    expect(surveySummary(bad)).toBe('2 survey points, up to 1.00 m wrong');
  });
});

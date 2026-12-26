// #771: editing a site by hand: terrain.level (a flat pad over an outline or an area feature) and the ramp
// point helpers the editor uses (a point added between two takes the level there; a removed one drops its level).
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';
import { parse } from 'yaml';
import { stageCommands } from '../src/app/commands.ts';
import { insertRampPoint, removeRampPoint, moveRampPoint } from '../src/app/ramp-logic.ts';

const TEXT = readFileSync(join(import.meta.dir, 'fixtures/terrain/ramp-site.yaml'), 'utf8');
const stage = (cmds: any[], text = TEXT) => stageCommands(text, cmds);
const lines = (text: string) => parse(text).site.terrain.lines as any[];

describe('terrain.level', () => {
  test('over an area feature: a flat pad named after it, at the ground there', () => {
    const r = stage([{ op: 'terrain.level', feature: 'Front gravel' }]);
    const pad = lines(r.document.toString()).at(-1);
    expect(pad.name).toBe('Front gravel pad');
    expect(pad.closed).toBe(true);
    expect(pad.flat).toBe(true);
    expect(pad.points).toEqual([[-12, -11], [-3, -11], [-3, -8], [-12, -8]]);
    expect(pad.h).toBeLessThan(0);                       // the corners slope down to the south-west
  });
  test('with h, over points', () => {
    const r = stage([{ op: 'terrain.level', points: [[2, 6], [6, 6], [6, 9]], h: '30 cm', name: 'Shed base' }]);
    expect(lines(r.document.toString()).at(-1)).toEqual({ name: 'Shed base', points: [[2, 6], [6, 6], [6, 9]], h: 0.3, closed: true, flat: true });
  });
  test('the same outline again changes that pad, not a second one', () => {
    const before = lines(TEXT).length;
    const r = stage([{ op: 'terrain.level', feature: 'Yard', h: 0.55 }]);
    const ls = lines(r.document.toString());
    expect(ls.length).toBe(before);
    expect(ls[0].h).toBe(0.55);
  });
  test('without h, a pad already there is left as it is', () => {
    const r = stage([{ op: 'terrain.level', feature: 'Yard' }]);
    expect(r.document.toString()).toBe(TEXT);
    expect((r.changes[0] as any).kept).toBe(true);
  });
  test('refused: neither or both, a line feature, too few points', () => {
    expect(() => stage([{ op: 'terrain.level' }])).toThrow(/points .* or feature/);
    expect(() => stage([{ op: 'terrain.level', feature: 'Ramp rail' }])).toThrow(/is a line/);
    expect(() => stage([{ op: 'terrain.level', points: [[0, 0], [1, 1]] }])).toThrow(/three or more/);
  });
});

describe('imported contour lines', () => {
  test('edited by hand they are the owner\'s own (source dropped)', () => {
    const r = stage([{ op: 'terrain.line.set', line: 'site.terrain.lines[2]', points: [[-14, -1], [-4, 0], [16, 0]] }]);
    expect(lines(r.document.toString())[2].source).toBeUndefined();
    expect(lines(r.document.toString())[3].source).toBe('import');
  });
});

describe('ramp points', () => {
  const pts: [number, number][] = [[-10, -1], [-2, -1], [0.5, -1]], levels = [0, -1.6, -1.6];
  test('a point added on a segment takes the level there', () => {
    const r = insertRampPoint(pts, levels, 0, [-6, -1]);
    expect(r.points).toEqual([[-10, -1], [-6, -1], [-2, -1], [0.5, -1]]);
    expect(r.levels).toEqual([0, -0.8, -1.6, -1.6]);
  });
  test('a removed point drops its level; two are kept', () => {
    expect(removeRampPoint(pts, levels, 1)).toEqual({ points: [[-10, -1], [0.5, -1]], levels: [0, -1.6] });
    expect(removeRampPoint([[0, 0], [1, 0]], [0, -1], 0)).toBeNull();
  });
  test('a moved point keeps every level', () => {
    expect(moveRampPoint(pts, 2, [1, -1])).toEqual([[-10, -1], [-2, -1], [1, -1]]);
  });
  test('ramp.set with the new points and levels is one change', () => {
    const r = insertRampPoint(pts, levels, 1, [-1, -1]);
    const out = stage([{ op: 'ramp.set', ramp: 'Driveway ramp', points: r.points, levels: r.levels }]);
    expect(parse(out.document.toString()).site.ramps[0].levels).toEqual([0, -1.6, -1.6, -1.6]);
  });
});

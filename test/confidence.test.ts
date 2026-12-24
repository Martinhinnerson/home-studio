// #317: provenance of values and the confidence report: a manual confirmation survives save/reload, percentages and
// their denominators on a fictional house, and an imported value is marked imported.
import { describe, expect, test } from 'bun:test';
import { HouseDocument } from '../src/core/document.ts';
import { applyCommands } from '../src/app/commands.ts';
import { confidenceReport } from '../src/core/confidence.ts';
import { provenanceOf } from '../src/core/provenance.ts';
import { markOpsOf, type Suggestion } from '../src/core/capture-suggest.ts';
import { checkMarks, MarkError } from '../src/core/certainty-format.ts';

const HOUSE = `house: T
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {id: south, from: [0, 0], to: [6, 0], confirmed: [length, height], openings: [{id: win1, type: window, offset: 1, width: 1.2, provenance: {width: {kind: measured, source: laser, date: 2026-05-01}}}]}
      - {id: east, from: [6, 0], to: [6, 4], provenance: {length: measured}, guessed: [height]}
      - {id: north, from: [6, 4], to: [0, 4]}
      - [0, 4, 0, 0]
      - {id: stub, from: [0, 0], to: [0.2, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]]}
`;

describe('provenance', () => {
  test('kinds: confirmed list, provenance entry, defaults', () => {
    const raw = HouseDocument.parse(HOUSE).raw();
    const walls = raw.floors[0].walls;
    expect(provenanceOf(walls[0], 'wall', 'length').kind).toBe('confirmed');
    expect(provenanceOf(walls[1], 'wall', 'length').kind).toBe('measured');
    expect(provenanceOf(walls[1], 'wall', 'height').kind).toBe('estimated');
    expect(provenanceOf(walls[2], 'wall', 'length').kind).toBe('estimated');
    const w = provenanceOf(walls[0].openings[0], 'opening', 'width');
    expect(w).toEqual({ kind: 'measured', source: 'laser', date: '2026-05-01' });
    expect(provenanceOf(raw.floors[0].rooms[0], 'room', 'area').kind).toBe('calculated');
  });
  test('a bad kind or quantity is refused', () => {
    expect(() => checkMarks({ floors: [{ id: 'a', walls: [{ from: [0, 0], to: [1, 0], provenance: { length: 'sure' } }] }] })).toThrow(MarkError);
    expect(() => checkMarks({ floors: [{ id: 'a', walls: [{ from: [0, 0], to: [1, 0], provenance: { width: 'measured' } }] }] })).toThrow(/not a wall quantity/);
  });
  test('a manual confirmation survives save and reload', () => {
    const doc = HouseDocument.parse(HOUSE);
    applyCommands(doc, [{ op: 'confirm', id: 'north', quantities: ['length'], provenance: 'measured', source: 'tape', date: '2026-06-02' }] as any);
    const again = HouseDocument.parse(doc.toString());
    const north = again.raw().floors[0].walls[2];
    expect(north.confirmed).toEqual(['length']);
    expect(north.provenance).toEqual({ length: { kind: 'measured', source: 'tape', date: '2026-06-02' } });
    expect(provenanceOf(north, 'wall', 'length')).toMatchObject({ kind: 'measured', source: 'tape' });
    expect(HouseDocument.parse(again.toString()).toString()).toBe(again.toString());
  });
  test('an imported value is marked imported', () => {
    const sug: Suggestion = { id: 'c1', kind: 'wall', action: 'update', label: '', source: [{ file: '/scans/room.json', kind: 'wall', index: 0 }] as any, confidence: 0.9, data: { ref: 'north' },
      dims: [{ id: 'c1.length', what: 'wall.length', value: 4.01, model: 4, delta: 0.01, status: 'tolerance' }] as any };
    const ops = markOpsOf(sug, HouseDocument.parse(HOUSE).raw());
    expect(ops[0]).toMatchObject({ op: 'guess', quantities: ['length'], provenance: 'imported', source: 'room.json' });
    const doc = HouseDocument.parse(HOUSE);
    applyCommands(doc, ops as any);
    const north = HouseDocument.parse(doc.toString()).raw().floors[0].walls[2];
    expect(provenanceOf(north, 'wall', 'length')).toMatchObject({ kind: 'imported', source: 'room.json' });
  });
});

describe('confidence report', () => {
  const rep = confidenceReport(HouseDocument.parse(HOUSE).raw());
  const m = (id: string) => rep.overall.find((x) => x.id === id)!;
  test('wall lengths: the stub is not counted', () => {
    expect(m('wall-length')).toMatchObject({ total: 4, verified: 2, estimated: 2, percent: 50 });
    expect(m('wall-length').denominator).toBe('2 of 4 wall lengths on ground are confirmed or measured (counting outer and inner walls with length > 0.3 m)');
  });
  test('wall heights: south confirmed, east guessed, others take the floor height', () => {
    expect(m('wall-height')).toMatchObject({ total: 4, verified: 1, percent: 25 });
  });
  test('openings', () => {
    expect(m('opening-width')).toMatchObject({ total: 1, verified: 1, percent: 100 });
    expect(m('opening-height')).toMatchObject({ total: 1, verified: 0, percent: 0 });
  });
  test('uncertain geometry', () => {
    const f = rep.floors[0];
    expect(f.walls[0].length).toBeGreaterThanOrEqual(f.walls[1].length);
    expect(f.walls.map((w) => w.id)).not.toContain('south');
    expect(f.rooms[0]).toMatchObject({ id: 'ground/studio', edges: 4, uncertainEdges: 2 });
  });
  test('floor filter and empty house', () => {
    expect(confidenceReport(HouseDocument.parse(HOUSE).raw(), { floor: 'nope' }).floors).toEqual([]);
    expect(confidenceReport(HouseDocument.parse('house: E\nfloors:\n  - {id: g, z: 0, height: 2.5}\n').raw()).overall[0].percent).toBeNull();
  });
});

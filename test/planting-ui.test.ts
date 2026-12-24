// The planting brush's logic without a page (#448): the command a stroke becomes, that the preview grows what the
// command does, what is left out, and the eraser's commands.
import { describe, expect, test } from 'bun:test';
import { applyCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { plantInstances } from '../src/geom/planting.ts';
import { along, allPlants, eraseStroke, mixFields, nextId, plantingAt, presetOf, PRESETS, previewStroke, strokeCommand, strokePoints, type Brush } from '../src/app/planting-logic.ts';

const HOUSE = `house: Garden  # keep me
site: {plot: [-10, -10, 20, 20], features: [{type: path, points: [[-8, 8], [18, 8]], width: 2}]}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [5, 0], outer: true}
      - {from: [5, 0], to: [5, 4], outer: true}
      - {from: [5, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms: [{key: hall, rects: [[0, 0, 5, 4]]}]
`;
const load = () => HouseDocument.parse(HOUSE);
const brush: Brush = { mix: PRESETS.find((p) => p.id === 'shrubs-grass')!.mix, width: 3, density: 1 };
const house = (d: HouseDocument) => normalize(d.raw());

describe('planting brush logic', () => {
  test('a mix maps to the file keys and back to its preset', () => {
    expect(mixFields([{ species: 'birch', weight: 1 }])).toEqual({ species: 'birch' });
    expect(presetOf(brush.mix)?.id).toBe('shrubs-grass');
    expect(presetOf([{ species: 'birch', weight: 9 }, { species: 'tree', weight: 1 }])).toBeNull();
    expect(nextId([{ id: 'planting-2' }])).toBe('planting-3');
  });

  test('a stroke is simplified, keeps its ends, and a tap is one point', () => {
    expect(strokePoints([[1, 1]])).toEqual([[1, 1]]);
    expect(strokePoints([[0, 0], [1, 0.01], [2, 0], [3, 0.02]])).toEqual([[0, 0], [3, 0.02]]);
    expect(along([[0, 0], [1, 0]], 0.5)).toHaveLength(3);
  });

  test('the preview is what planting.add grows, and leaves out the path', () => {
    const d = load(), pts = strokePoints([[-6, 8], [-6, 14]]);
    const pre = previewStroke(house(d), 'planting-1', brush, pts);
    expect(pre.left).toBeGreaterThan(0);
    applyCommands(d, [strokeCommand('planting-1', brush, pts)]);
    const h = house(d);
    expect(plantInstances(h, h.site.plantings![0]!).instances).toEqual(pre.instances);
    expect(pre.instances.every((g) => Math.abs(g.at[1] - 8) > 1)).toBe(true);
    expect(d.toString()).toContain('# keep me');
    const g = pre.instances[0]!;
    expect(plantingAt(h, g.at, 0.1)).toBe(0);
    expect(plantingAt(h, [15, -8], 0.1)).toBe(-1);
  });

  test('on the house nothing grows', () => {
    const pre = previewStroke(house(load()), 'planting-1', { ...brush, width: 1 }, [[2.5, 2]]);
    expect(pre.instances).toHaveLength(0);
    expect(pre.left).toBeGreaterThan(0);
  });

  test('the eraser removes exactly the plants under it, then the planting with none left', () => {
    const d = load();
    applyCommands(d, [strokeCommand('planting-1', brush, [[-6, -6], [6, -6]])]);
    const before = allPlants(house(d))[0]!.instances.length;
    const part = eraseStroke(house(d), [[-6, -8], [-6, -4]], 1.5);
    expect(part.hits.length).toBeGreaterThan(0);
    applyCommands(d, part.commands);
    expect(allPlants(house(d))[0]!.instances.length).toBe(before - part.hits.length);
    const rest = eraseStroke(house(d), [[-7, -6], [7, -6]], 2.5);
    expect(rest.commands).toEqual([{ op: 'planting.delete', id: 'planting-1' }]);
    applyCommands(d, rest.commands);
    expect(d.raw().site.plantings).toBeUndefined();
    expect(eraseStroke(house(d), [[0, -6]], 1).commands).toEqual([]);
  });
});

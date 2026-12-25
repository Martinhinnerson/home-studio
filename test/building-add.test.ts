// Add building (#602): what a template or a file gives to place, its name and its command.
import { expect, test } from 'bun:test';
import { boxOf, buildingTemplates, drawnCommand, fileName, freeName, importCommand, placed, readShape, tooSmall } from '../src/app/building-add-logic.ts';

test('every building template has walls to place, round the middle', () => {
  expect(buildingTemplates().map((x) => x.id)).toEqual(expect.arrayContaining(['villa', 'cottage']));
  for (const x of buildingTemplates()) {
    const s = readShape({ kind: 'template', id: x.id, params: {} }, 'nothing');
    const xs = s.walls.flat().map((p) => p[0]), ys = s.walls.flat().map((p) => p[1]);
    expect(Math.abs(Math.max(...xs) + Math.min(...xs))).toBeLessThan(0.01);
    expect(Math.abs(Math.max(...ys) - Math.min(...ys) - s.size[1])).toBeLessThan(0.02);
  }
});

test('a file: its name, its size, and a plain word when it has nothing', () => {
  const text = 'house: Lake house\nfloors:\n  - {id: a, z: 0, walls: [[0, 0, 6, 0], [6, 0, 6, 4], [6, 4, 0, 4], [0, 4, 0, 0]]}\n';
  expect(fileName(text, 'x.yaml')).toBe('Lake house');
  expect(fileName('floors: []', 'my cabin.house.yaml')).toBe('my cabin');
  expect(readShape({ kind: 'file', text }, 'nothing').floors).toBe(1);
  expect(() => readShape({ kind: 'file', text: 'house: E\nfloors:\n  - {id: a, z: 0}\n' }, 'nothing to place')).toThrow('nothing to place');
});

test('names never clash, boxes come the right way round, commands carry the place', () => {
  const house = { floors: [{ id: 'g', name: 'Ground' }, { id: 'c', name: 'Cottage', building: 'Cottage' }, { id: 'c2', name: 'x', building: 'cottage 2' }] } as any;
  expect([freeName(house, 'Cottage'), freeName(house, 'Garage'), freeName(house, ' ')]).toEqual(['Cottage 3', 'Garage', 'Building']);
  expect(boxOf([5, 1], [2, 4])).toEqual([2, 1, 5, 4]);
  expect([tooSmall([0, 0, 1, 5]), tooSmall([0, 0, 2, 5])]).toEqual([true, false]);
  expect(drawnCommand('B', [0, 0, 2, 3], 2.4) as any).toEqual({ op: 'building.add', building: 'B', rect: [0, 0, 2, 3], height: 2.4 });
  expect(importCommand('C', { kind: 'file', text: 't' }, [1, 2], 30) as any).toEqual({ op: 'building.import', name: 'C', at: [1, 2], rot: 30, text: 't' });
  expect(placed({ size: [2, 2], floors: 1, others: 0, walls: [[[1, 0]]] }, [10, 5], 90)[0]![0]!.map((v) => Math.round(v * 1000) / 1000)).toEqual([10, 6]);
});

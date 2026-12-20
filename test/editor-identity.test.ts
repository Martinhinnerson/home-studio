import { expect, test } from 'bun:test';
import { HouseDocument } from '../src/core/document.ts';
import { editorTargets, resolveRef } from '../src/core/references.ts';

const source = `floors:
  - id: main
    rooms: [{key: hall}]
    walls:
      - [1, 0, 3, 0]
      - {from: [0, 0], to: [0, 3], openings: [{type: door}]}
    furniture:
      - {type: chair, name: Seat, at: [1, 1]}
      - {type: chair, name: Seat, at: [2, 1]}
      - {type: box, id: keep, at: [1, 2, 1.23456]} # stay
    lamps:
      - {id: spots, points: [[0, 1, 2.50001], [2, 1, 2.2]]}
  - id: attic
    rooms: [{key: hall}]
site:
  outdoor: [{id: step, rect: [0, 0, 4, 2], z: 0.12345}]
`;

test('derived IDs are reused on sibling removal, explicit IDs survive renaming and reordering', () => {
  const d = HouseDocument.parse(source);
  const items = ['floors', 0, 'furniture'];
  const first = 'main:chair:seat';
  expect(d.findItem(first + '-2')?.item.at).toEqual([2, 1]);
  const derived = { kind: 'item', id: first, revision: 'v1' } as const;
  expect(resolveRef(d, derived, 'v1')).toEqual([...items, 0]);
  d.remove([...items, 0]);
  expect(d.findItem(first)?.item.at).toEqual([2, 1]);
  expect(() => resolveRef(d, derived, 'v2')).toThrow('stale');
  expect(() => resolveRef(d, { kind: 'item', id: first }, 'v2')).toThrow('revision');
  d.set([...items, 0, 'name'], 'Other');
  expect(d.findItem(first)).toBeNull();
  d.set([...items, 1, 'name'], 'Renamed');
  d.set(items, (d.get(items) as unknown[]).reverse());
  expect(resolveRef(d, { kind: 'item', id: 'keep' }, 'v3')).toEqual([...items, 0]);
  d.remove([...items, 0]);
  expect(() => resolveRef(d, { kind: 'item', id: 'keep' }, 'v4')).toThrow('missing');
});

test('rooms use floor scope, ambiguous duplicates fail and anonymous indices expire', () => {
  const d = HouseDocument.parse(source);
  const refs = editorTargets(d, 'v1');
  expect(refs).toHaveLength(10);
  for (const { ref, path } of refs) expect(resolveRef(d, ref, 'v1')).toEqual(path);
  expect(d.toString()).toBe(source);
  d.remove(['floors', 0, 'walls', 0]);
  for (const { ref } of refs) if (ref.kind === 'wall' || ref.kind === 'opening') {
    expect(() => resolveRef(d, ref, 'v2')).toThrow('stale');
  }
  d.insert(['floors', 0, 'rooms'], 1, { key: 'hall' });
  expect(() => resolveRef(d, { kind: 'room', key: 'hall', floor: 'main' }, 'v3')).toThrow('ambiguous');
  expect(resolveRef(d, { kind: 'room', key: 'hall', floor: 'attic' }, 'v3')).toEqual(['floors', 1, 'rooms', 0]);
});

test('XY moves preserve elevations and identity on reopen', () => {
  const d = HouseDocument.parse(source);
  d.moveItem('keep', [4, 5], -90);
  d.moveItem('spots', [5, 6]);
  d.moveItem('step', [1, 1]);
  expect(d.toString()).toContain('# stay');
  const reopened = HouseDocument.parse(d.toString());
  expect(reopened.findItem('keep')?.item).toMatchObject({ at: [4, 5, 1.23456], rot: 270 });
  expect(reopened.findItem('spots')?.item.points).toEqual([[4, 6, 2.50001], [6, 6, 2.2]]);
  expect(reopened.findItem('step')?.item).toMatchObject({ rect: [-1, 0, 3, 2], z: 0.12345 });
});

test('unsupported transforms fail without changing text', () => {
  const d = HouseDocument.parse(source);
  expect(() => d.moveItem('keep', [NaN, 0])).toThrow();
  expect(() => d.moveItem('step', [1, 2, 3])).toThrow();
  expect(() => d.moveItem('spots', [1, 1], 90)).toThrow();
  expect(d.toString()).toBe(source);
});

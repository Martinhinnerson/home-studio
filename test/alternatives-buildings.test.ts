// #621 · each entry of `buildings:` is its own element, so alternatives that move different buildings combine.
import { describe, expect, test } from 'bun:test';
import { parse, stringify } from 'yaml';
import { diffElements, mergeAlt } from '../src/core/alternatives.ts';

const house = (b: any[]) => stringify({
  house: 'H', site: { grade: 0 },
  buildings: b,
  floors: [{ id: 'ground', z: 0, height: 2.5, walls: [{ from: [0, 0], to: [4, 0], outer: true }] }],
});
const B = (o: Record<string, any> = {}) => [
  { name: 'Shed', at: [10, 0], rot: 0, ...(o.Shed ?? {}) },
  { name: 'Garage', at: [20, 0], rot: 0, ...(o.Garage ?? {}) },
];
const base = house(B());
const bld = (text: string) => Object.fromEntries((parse(text).buildings as any[]).map((b) => [b.name, b]));

describe('alternatives: buildings are elements (#621)', () => {
  test('a change to one building is one element', () => {
    const ch = diffElements(parse(base), parse(house(B({ Shed: { at: [12, 0] } }))));
    expect(ch.map((c) => c.key)).toEqual(['@buildings/name:Shed']);
  });
  test('two alternatives moving different buildings combine', () => {
    const a = house(B({ Shed: { at: [12, 3] } })), b = house(B({ Garage: { rot: 90 } }));
    const first = mergeAlt(base, a, base);
    const second = mergeAlt(base, b, first.text!);
    expect(second.mode).toBe('rebased');
    expect(second.conflicts).toEqual([]);
    const r = bld(second.text!);
    expect(r.Shed.at).toEqual([12, 3]);
    expect(r.Garage.rot).toBe(90);
  });
  test('the same building changed in both conflicts', () => {
    const a = house(B({ Shed: { at: [12, 0] } })), cur = house(B({ Shed: { at: [14, 0] } }));
    const r = mergeAlt(base, a, cur);
    expect(r.mode).toBe('conflict');
    expect(r.conflicts.map((c) => c.key)).toEqual(['@buildings/name:Shed']);
  });
  test('adding and removing a building', () => {
    const added = house([...B(), { name: 'Barn', at: [30, 0], rot: 0 }]);
    const cur = house(B({ Garage: { rot: 90 } }));
    const r = mergeAlt(base, added, cur);
    expect(r.conflicts).toEqual([]);
    expect(Object.keys(bld(r.text!))).toEqual(['Shed', 'Garage', 'Barn']);
    const gone = mergeAlt(base, house([B()[1]]), cur);
    expect(gone.conflicts).toEqual([]);
    expect(Object.keys(bld(gone.text!))).toEqual(['Garage']);
  });
  test('an alternative made before the split (whole buildings value changed) still adopts', () => {
    // old files hold only base/alt texts; the old key never appears in them, so the whole-list change is just two element changes
    const old = house(B({ Shed: { at: [12, 0] }, Garage: { at: [22, 0] } }));
    const cur = house(B({ Shed: { at: [10, 0] }, Garage: { at: [20, 0], rot: 0 } }));
    const r = mergeAlt(base, old, cur);
    expect(r.mode).toBe('direct');
    expect(bld(r.text!).Garage.at).toEqual([22, 0]);
    const cur2 = house([...B(), { name: 'Barn', at: [30, 0], rot: 0 }]);
    const r2 = mergeAlt(base, old, cur2);
    expect(r2.conflicts).toEqual([]);
    expect(bld(r2.text!).Shed.at).toEqual([12, 0]);
    expect(bld(r2.text!).Barn).toBeDefined();
  });
});

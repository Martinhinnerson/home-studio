// #723: the words of the Paint tool's messages.
import { expect, test } from 'bun:test';
import { planDrawing } from '../src/app/plan.ts';
import { ceilingWords, floorWords, itemTint, itemWords, loadTints, wallWords } from '../src/app/paint-shown.ts';
import { normalize } from '../src/core/normalize.ts';

test('a message names the part, in few words', () => {
  expect([wallWords(false), wallWords(true), wallWords(false, true)]).toEqual(['Painted the wall', 'Painted the wall’s whole face', 'Painted the outside of the wall']);
  expect([floorWords(), ceilingWords()]).toEqual(['Painted the floor', 'Painted the ceiling']);
  expect(itemWords({ type: 'round_table' })).toBe('Painted Round table');
  expect(itemWords({ type: 'sofa', name: 'Our sofa' })).toBe('Painted Our sofa');
  // the line holds two buttons too
  expect(itemWords({ name: 'The green armchair from grandmother in Falun' })).toBe('Painted The green armchair from grand…');
});

test('only a material of its own tints an item', () => {
  const tint = itemTint(normalize({ house: 'T', materials: { sage: { color: '#8fae9c' } }, floors: [{ id: 'g', z: 0, walls: [], rooms: [] }] } as any));
  const of = (material?: string) => tint({ type: 'sofa', material } as any);
  expect([of('sage'), of('#b5533c'), of('oak'), of('gone'), of()]).toEqual(['#8fae9c', '#b5533c', '#d2a878', undefined, undefined]);
});

test('the screen’s plan shows the main part’s colour when the piece itself names it; an export draws none', async () => {
  const at = (i: number) => ({ at: [1 + i * 2, 1], size: [1.6, 0.8, 0.8] });
  const raw = { house: 'T', components: { soft: { type: 'sofa', model: 'loungeSofa', fabric: '#112233' } }, floors: [{ id: 'g', z: 0, walls: [], rooms: [], furniture: [
    { type: 'sofa', model: 'loungeSofa', fabric: '#b5533c', ...at(0) }, { component: 'soft', type: 'sofa', ...at(1) }, { component: 'soft', type: 'sofa', fabric: '#8fae9c', ...at(2) },
    { type: 'sofa', model: 'loungeSofa', frame: '#b5533c', ...at(3) }, { type: 'sofa', model: 'loungeSofa', ...at(4) }] }] } as any;
  const house = normalize(structuredClone(raw)), floor = house.floors[0]!;
  let again = 0;
  const first = itemTint(house, raw, () => again++);
  floor.furniture.map(first);
  await loadTints();
  await Promise.resolve();
  expect(again).toBe(1);                                         // the parts came later: the plan is drawn once more
  // its own fabric, its component's, its own over the component's, another part than the main one, none
  expect(floor.furniture.map(itemTint(house, raw))).toEqual(['#b5533c', undefined, '#8fae9c', undefined, undefined]);
  expect(planDrawing(floor, false, itemTint(house, raw))).toContain('rgb(181,83,60)');
  expect(planDrawing(floor)).not.toMatch(/data-tint|181,83,60/);
});

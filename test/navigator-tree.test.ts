// #215: the tree of the Contents tab, built from the search's index.
import { describe, expect, test } from 'bun:test';
import { HouseDocument } from '../src/core/document.ts';
import { buildIndex } from '../src/app/house-search.ts';
import { ObjectStates } from '../src/app/object-states.ts';
import { buildTree, filterTree, type Node } from '../src/app/navigator-tree.ts';

const walls = `    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, offset: 1}], electrical: [{type: outlet, offset: 6, side: left, entity: switch.made_up_socket}]}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
      - {from: [5, 0], to: [5, 6], openings: [{type: door, offset: 2}]}`;
const YAML = `house: Tree
site:
  ground: false
  outdoor:
    - {id: shed, type: shed, name: Tool shed, at: [-4, 8]}
  roofs:
    - {name: Main roof, type: gable, pitch: 30}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
${walls}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 5, 6]], temperature: sensor.made_up_air}
      - {key: hall, name: Hall, rects: [[5, 0, 8, 6]]}
    stairs:
      - {rect: [6, 3, 7, 5], dir: N}
    furniture:
      - {id: chair10, type: chair, name: Chair 10, at: [2, 3]}
      - {id: chair2, type: chair, name: Chair 2, at: [2, 2]}
      - {id: stray, type: chair, name: Stray chair, at: [20, 20]}
    lamps:
      - {id: lamp_a, kind: ceiling, at: [1.5, 2], entity: light.made_up_lamp}
  - id: upper
    name: Upper floor
    z: 2.8
    height: 2.5
${walls}
    rooms:
      - {key: study, name: Study, rects: [[0, 0, 8, 6]]}
`;
const doc = HouseDocument.parse(YAML), house = doc.house(), index = buildIndex(house, doc.raw()), tree = buildTree(house, index);
const titles = (n: Node) => n.children.map((c) => c.title);
const node = (id: string) => tree.byId.get(id)!;

describe('buildTree', () => {
  test('roof, floors from the top, site', () => {
    expect(tree.roots.map((n) => n.title)).toEqual(['Roof', 'Upper floor', 'Ground floor', 'Whole plot']);
    expect(titles(node('level:roof'))).toEqual(['Main roof']);
    expect(titles(node('level:site'))).toEqual(['Tool shed']);
  });
  test('rooms, then what is in no room, then stairs', () => {
    expect(titles(node('level:ground'))).toEqual(['Kitchen', 'Hall', 'In no room', 'Stairs']);
    expect(titles(node('loose:ground'))).toContain('Stray chair');
    expect(node('stairs:ground').children.length).toBe(1);
  });
  test('a room holds its things by name, numbers in order, and not its own bindings', () => {
    const inside = titles(node('ground/kitchen'));
    expect(inside.indexOf('Chair 2')).toBeLessThan(inside.indexOf('Chair 10'));
    expect(inside).toContain('Lamp');
    expect(inside.some((x) => /temperature/i.test(x))).toBe(false);
  });
  test('counts are of things, not rooms', () => {
    const count = (n: Node): number => n.children.reduce((s, c) => s + (c.entry && c.entry.group !== 'rooms' ? 1 : 0) + count(c), 0);
    for (const n of tree.byId.values()) expect(n.count).toBe(count(n));
    expect(node('level:site').count).toBe(1);
  });
  test('entities are marks on the thing bound, never names', () => {
    expect(node('lamp_a').entities).toEqual(['light.made_up_lamp']);
    expect(node('ground/kitchen').entities).toEqual(['sensor.made_up_air']);
    for (const n of tree.byId.values()) expect(n.title).not.toMatch(/made_up/);
  });
  test('what can be hidden on its own, and the layer that draws it', () => {
    const of = (ref: string) => { const n = tree.byRef.get(ref)!; return [n.layer, n.hideable]; };
    expect(of('chair2')).toEqual(['items', true]);
    expect(of('lamp_a')).toEqual(['devices', true]);
    expect(of('ground.walls[0].openings[0]')).toEqual(['openings', false]);
    expect(of('ground.walls[0].electrical[0]')).toEqual(['electrical', false]);
    expect(of('shed')).toEqual([undefined, true]);
  });
});

describe('filterTree', () => {
  const kept = (q: string) => [...filterTree(tree, index, q)!.keep].map((n) => n.id);
  test('nothing typed: no filter', () => expect(filterTree(tree, index, '  ')).toBeNull());
  test('keeps the parents of a match', () => {
    expect(kept('chair 10').sort()).toEqual(['chair10', 'ground/kitchen', 'level:ground']);
  });
  test('a room is a match and brings what is in it; a floor name brings the floor', () => {
    expect(kept('kitchen')).toContain('lamp_a');
    expect(kept('upper')).toContain('upper/study');
    expect(kept('upper')).not.toContain('chair2');
  });
  test('an entity id finds the thing bound to it', () => {
    expect(kept('made_up_lamp')).toContain('lamp_a');
  });
});

test('locked things by uid and place, a wall\'s opening by its own', () => {
  const states = new ObjectStates(), raw = doc.raw(), at = (path: (string | number)[]) => ({ path, label: 'x' }) as never;
  expect(states.lockedRefs(raw).size).toBe(0);
  states.lock(raw, [at(['floors', 0, 'furniture', 0]), at(['floors', 0, 'walls', 0, 'openings', 0]), at(['site', 'outdoor', 0])]);
  const refs = states.lockedRefs(raw);
  for (const ref of ['chair10', 'ground.furniture[0]', 'ground.walls[0].openings[0]', 'shed']) expect(refs.has(ref)).toBe(true);
  expect(refs.has('ground.walls[0]')).toBe(false);
});

// #868: what shapes the ground was only in a list on the House tab
test('the points and lines of the ground are one group under the plot, found by name and by what they are, and never hidden', () => {
  const text = YAML.replace('  roofs:\n', `  terrain:
    points: [{name: By the gate, at: [1, 9], h: 0.4}, {at: [2, 12], h: -0.2}]
    lines: [{points: [[0, 9], [4, 9]], h: 0.3}, {points: [[0, 14], [3, 14], [3, 16]], h: 0, closed: true, flat: true}]
  roofs:\n`);
  const d = HouseDocument.parse(text), h = d.house(), ix = buildIndex(h, d.raw()), tr = buildTree(h, ix), group = tr.byId.get('ground:site')!;
  expect(group.parent!.id).toBe('level:site');
  expect(titles(group)).toEqual(['By the gate', 'Line 1', 'Pad 2', 'Point 2']);
  expect(group.count).toBe(4);
  expect(group.children.some((n) => n.hideable)).toBe(false);
  expect(tr.byRef.get('site.terrain.lines[1]')!.title).toBe('Pad 2');
  expect([...filterTree(tr, ix, 'gate')!.matches].map((n) => n.entry!.ref)).toEqual(['site.terrain.points[0]']);
  expect([...filterTree(tr, ix, 'spot height')!.matches].map((n) => n.title).sort()).toEqual(['By the gate', 'Point 2']);
  expect([...filterTree(tr, ix, 'höjdkurva')!.matches].map((n) => n.title)).toEqual(['Line 1']);
  expect(tree.byId.has('ground:site')).toBe(false);
});

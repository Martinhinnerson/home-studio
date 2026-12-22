// item.add and item.set (#118): furniture and garden things through the command layer.
import { describe, expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { CATALOGUE } from '../src/app/catalogue.ts';

const TEXT = `# a test house
house: Test
floors:
  - id: ground   # the ground floor
    z: 0
    walls:
      - {from: [0, 0], to: [10, 0], outer: true}
    furniture:
      - {type: sofa, at: [2, 1], size: [2, 0.9], name: Sofa}
`;
const stage = (cmds: unknown[], text = TEXT) => stageCommands(text, cmds as any);
const fur = (r: any) => r.document.raw().floors[0].furniture;
const fails = (cmds: unknown[], re: RegExp, text = TEXT) => {
  let err: any;
  try { stage(cmds, text); } catch (e) { err = e; }
  expect(err).toBeDefined();
  expect(String(err.message)).toMatch(re);
};

describe('item.add', () => {
  test('adds a sofa with every field, returns its uid, keeps comments', () => {
    const r = stage([{ op: 'item.add', floor: 'ground', type: 'sofa', at: [4, 3], rot: 90, z: 0.1, size: [2.2, 1, 0.8], material: '#336699', name: 'Big sofa', entity: 'media_player.x', as: 's' },
      { op: 'item.set', id: '@s', rot: 180 }]);
    expect(fur(r)[1]).toEqual({ type: 'sofa', name: 'Big sofa', at: [4, 3], rot: 180, z: 0.1, size: [2.2, 1, 0.8], material: '#336699', entity: 'media_player.x' });
    expect(r.changes[0]).toMatchObject({ op: 'item.add', id: 'ground:sofa:big-sofa' });
    expect(r.document.toString()).toContain('# the ground floor');
  });

  test('the uid follows the floor:type:name rule; an explicit id wins', () => {
    const r = stage([{ op: 'item.add', floor: 'ground', type: 'sofa', at: [4, 3], name: 'Sofa' }, { op: 'item.add', floor: 'ground', type: 'bed', at: [6, 3], id: 'bed-1' }]);
    expect(r.changes.map((c: any) => c.id)).toEqual(['ground:sofa:sofa-2', 'bed-1']);
  });

  test('adds one of each catalogue type', () => {
    const r = stage(CATALOGUE.map((c, i) => ({ op: 'item.add', floor: 'ground', type: c.type, at: [1 + i * 0.1, 5] })));
    expect(fur(r)).toHaveLength(CATALOGUE.length + 1);
    expect(new Set(r.changes.map((c: any) => c.id)).size).toBe(CATALOGUE.length);
  });

  test('a library model: type defaults to box and size to the model\'s', () => {
    const r = stage([{ op: 'item.add', floor: 'ground', model: 'lib:sofa-jattebo', at: [4, 3] }]);
    expect(fur(r)[1]).toMatchObject({ type: 'box', model: 'lib:sofa-jattebo', at: [4, 3], size: [3.034, 2.274, 0.71] });
  });

  test('garden things go to site.outdoor', () => {
    const r = stage([{ op: 'item.add', site: true, type: 'tree', at: [-3, 2], r: 1.2, shape: 'birch', as: 't' }, { op: 'item.set', id: '@t', z: 0.2 }]);
    expect(r.document.raw().site.outdoor[0]).toMatchObject({ type: 'tree', at: [-3, 2], r: 1.2, shape: 'birch', z: 0.2 });
    expect(r.changes[0]).toMatchObject({ id: 'site:tree:tree' });
  });

  test('lengths may be text; rect items need no at', () => {
    const r = stage([{ op: 'item.add', floor: 'ground', type: 'rug', rect: [1, 3, 3, 4], z: '2 cm' }, { op: 'item.add', floor: 'ground', type: 'box', at: ['1 m', '50 cm'], size: ['40 cm', 0.4, 0.4] }]);
    expect(fur(r)[1]).toMatchObject({ type: 'rug', rect: [1, 3, 3, 4], z: 0.02 });
    expect(fur(r)[2]).toMatchObject({ at: [1, 0.5], size: [0.4, 0.4, 0.4] });
  });

  test('refuses bad input with the field', () => {
    fails([{ op: 'item.add', floor: 'nope', type: 'sofa', at: [1, 1] }], /no floor 'nope'/);
    fails([{ op: 'item.add', type: 'sofa', at: [1, 1] }], /floor or site/);
    fails([{ op: 'item.add', floor: 'ground', site: true, type: 'sofa', at: [1, 1] }], /floor or site/);
    fails([{ op: 'item.add', floor: 'ground', type: 'sofaa', at: [1, 1] }], /unknown type 'sofaa'/);
    fails([{ op: 'item.add', floor: 'ground', type: 'sofa' }], /at \[x, y\] or rect/);
    fails([{ op: 'item.add', floor: 'ground', type: 'sofa', at: [1, 1], size: [1] }], /size is \[width, depth, height\]/);
    fails([{ op: 'item.add', floor: 'ground', type: 'sofa', at: [1, 1], entity: 'bad' }], /HA entity id/);
    fails([{ op: 'item.add', floor: 'ground', model: 'lib:nothing', at: [1, 1] }], /no library model 'lib:nothing'/);
    fails([{ op: 'item.add', floor: 'ground', type: 'sofa', at: [1, 1], rot: 'x' }], /rot is degrees/);
    fails([{ op: 'item.add', floor: 'ground', type: 'sofa', at: [1, 1], id: 'a' }, { op: 'item.add', floor: 'ground', type: 'sofa', at: [1, 1], id: 'a' }], /already used/);
  });
});

describe('item.set', () => {
  test('changes size, material, rotation, position, name; null removes a key', () => {
    const r = stage([{ op: 'item.set', id: 'ground:sofa:sofa', size: [2.4, 1, 0.8], material: '#aa0000', rot: 90, at: [5, 5], z: 0.05 },
      { op: 'item.set', id: 'ground:sofa:sofa', z: null }]);
    expect(fur(r)[0]).toEqual({ type: 'sofa', at: [5, 5], size: [2.4, 1, 0.8], name: 'Sofa', material: '#aa0000', rot: 90 });
  });

  test('a rename reports the new uid and keeps the alias', () => {
    const r = stage([{ op: 'item.add', floor: 'ground', type: 'bed', at: [6, 3], name: 'Bed', as: 'b' }, { op: 'item.set', id: '@b', name: 'Guest bed' }, { op: 'item.set', id: '@b', rot: 90 }]);
    expect(r.changes[1]).toMatchObject({ op: 'item.set', id: 'ground:bed:guest-bed', from: 'ground:bed:bed' });
    expect(fur(r)[1]).toMatchObject({ name: 'Guest bed', rot: 90 });
  });

  test('removing an HA entity needs drop_refs', () => {
    const t = TEXT.replace('name: Sofa}', 'name: Sofa, entity: media_player.tv}');
    fails([{ op: 'item.set', id: 'ground:sofa:sofa', entity: null }], /drop_refs/, t);
    const r = stage([{ op: 'item.set', id: 'ground:sofa:sofa', entity: null, drop_refs: true }], t);
    expect(fur(r)[0].entity).toBeUndefined();
    expect(stage([{ op: 'item.set', id: 'ground:sofa:sofa', entity: 'light.x' }], t).document.raw().floors[0].furniture[0].entity).toBe('light.x');
  });

  test('refuses unknown items, lamps and devices', () => {
    fails([{ op: 'item.set', id: 'nope', rot: 1 }], /unknown item/);
    fails([{ op: 'item.set', id: 'ground:sofa:sofa', bogus: 1 }], /unknown field/);
    const t = TEXT + `    lamps:\n      - {kind: ceiling, at: [1, 1], name: L}\n`;
    fails([{ op: 'item.set', id: 'ground:lamp:l', rot: 1 }], /not a furniture or garden item|unknown item/, t);
  });
});

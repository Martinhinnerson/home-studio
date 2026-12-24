import { expect, test } from 'bun:test';
import { parse } from 'yaml';
import { HouseDocument } from '../src/app/document.ts';
import { applyCommands } from '../src/app/commands.ts';
import { normalize } from '../src/core/normalize.ts';
import { graphId, relatedGroups, type Subject } from '../src/app/related-rows.ts';
import { missingFromTwin } from '../src/app/missing-rows.ts';
import { modelFromHouse } from '../src/core/home-graph-model.ts';

const YAML = `house: Related   # keep me
site: {ground: false}
collections:
  - {id: fav, name: Favourites, filter: {ids: [hall_lamp]}, members: [hall_lamp]}
circuits:
  - {id: W1, name: Lights, points: [sw], lamps: [hall_lamp], switches: {sw: [hall_lamp]}}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, electrical: [{id: sw, type: switch, offset: 6}]}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
      - from: [5, 0]
        to: [5, 6]
        openings: [{type: door, offset: 2, door: {name: Hall door}}]
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 5, 6]]}
      - {key: hall, name: Hall, rects: [[5, 0, 8, 6]], area: hall}
    lamps:
      - {id: hall_lamp, name: Hall lamp, kind: ceiling, at: [6.5, 3]}
    devices:
      - {id: seat, type: box, kind: listening, at: [2, 2]}
    motion:
      - {room: hall, at: [6, 2]}   # not bound
`;
const load = (text = YAML) => { const raw = parse(text); return { raw, house: normalize(parse(text)) }; };
const groups = (s: Subject) => Object.fromEntries(relatedGroups(s, { ...load(), ruleWords: (c) => c.id }).map((g) => [g.key, g.rows.map((r) => r.name)]));

test('a lamp: its room, what switches it, its circuit and its collections', () => {
  const g = groups({ kind: 'item', uid: 'hall_lamp', path: ['floors', 0, 'lamps', 0] });
  expect(g.room).toEqual(['Hall']);
  expect(g.switchedBy).toEqual(['Switch']);
  expect(g.circuit).toEqual(['Lights']);
  expect(g.collections).toEqual(['Favourites']);
});

test('a switch point: the wall it is on and the lamps it works', () => {
  const g = groups({ kind: 'entry', src: 'ground.walls[0].electrical[0]', path: ['floors', 0, 'walls', 0, 'electrical', 0] });
  expect(g.wall).toEqual(['Outer wall']);
  expect(g.switches).toEqual(['Hall lamp']);
});

test('a room, a wall and a door', () => {
  const room = groups({ kind: 'room', src: 'ground.rooms[1]', path: ['floors', 0, 'rooms', 1] });
  expect(room.rooms).toEqual(['Kitchen']);
  expect(room.openings).toEqual(['Hall door']);
  expect(room.inside).toContain('Hall lamp');
  expect(room.inside).toContain('Motion sensor');
  const wall = groups({ kind: 'wall', src: 'ground.walls[4]', path: ['floors', 0, 'walls', 4] });
  expect([...wall.rooms].sort()).toEqual(['Hall', 'Kitchen']);
  expect(wall.openings).toEqual(['Hall door']);
  const door = groups({ kind: 'opening', src: 'ground.walls[4]', index: 0, path: ['floors', 0, 'walls', 4, 'openings', 0] });
  expect(door.wall).toEqual(['Inner wall']);
  expect([...door.rooms].sort()).toEqual(['Hall', 'Kitchen']);
});

test('missing from the twin: marked, counted again, never a listening place', () => {
  const { raw, house } = load();
  const m = missingFromTwin(house, raw, null);
  const by = Object.fromEntries(m.categories.map((c) => [c.category, c]));
  expect(by.lamps!.missing.map((e) => [e.name, e.where])).toEqual([['Hall lamp', 'Hall · Ground floor']]);
  expect(by.devices).toBeUndefined();
  expect(by.rooms!.missing.map((e) => e.name)).toEqual(['Kitchen']);
  const doc = HouseDocument.parse(YAML);
  const cmds = m.categories.flatMap((c) => c.missing.map((e) => e.mark!));
  applyCommands(doc, cmds);
  expect(doc.toString()).toContain('# keep me');
  expect(doc.toString()).toContain('# not bound');
  const after = missingFromTwin(normalize(doc.raw()), doc.raw(), null);
  expect(after.missing).toBe(0);
  expect(after.excluded).toBe(cmds.length);
  applyCommands(doc, after.categories.flatMap((c) => c.excluded.map((e) => e.mark!)));
  expect(doc.raw()).toEqual(parse(YAML));
});

test('ha takes only none or null', () => {
  const doc = HouseDocument.parse(YAML);
  for (const cmd of [{ op: 'room.set', room: 'kitchen', floor: 'ground', ha: 'no' }, { op: 'lamp.set', id: 'hall_lamp', ha: true }])
    expect(() => applyCommands(doc, [cmd as any])).toThrow(/ha/);
});

test('a listening place is in the graph but is not a Home Assistant device', () => {
  const { raw, house } = load();
  const model = modelFromHouse(house, raw, '');
  expect(model.nodes.find((n) => n.id === 'seat')!.type).toBe('listening');
  expect(graphId(model, { kind: 'item', uid: 'seat', path: [] })).toBe('seat');
});

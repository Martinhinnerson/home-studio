// Electrical edit ops (#432): points and circuits as commands.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stageCommands } from '../src/app/commands.ts';
import { loadHouse } from '../src/core/index.ts';
import { circuitReport, allPoints } from '../src/core/electrical.ts';
import { electricalText } from '../src/cli/electrical.ts';
import { History } from '../src/app/history.ts';

const source = readFileSync(join(import.meta.dir, 'fixtures/electrical/house.yaml'), 'utf8');
const stage = (cmds: unknown[], text = source) => stageCommands(text, cmds as any);
const load = (t: string) => loadHouse(t, { lenient: true }).house;
const fails = (cmds: unknown[], re: RegExp) => { expect(() => stage(cmds)).toThrow(re); };

test('add, move and delete a point; the summary follows', () => {
  const r = stage([{ op: 'electrical.add', wall: 'ground.walls[0]', type: 'outlet', offset: 5, id: 'o-new', circuit: 'W1' }]);
  const h = load(r.document.toString());
  expect(h.floors[0].electrical!.find((p) => p.id === 'o-new')).toMatchObject({ offset: 5, height: 0.2 });
  expect(circuitReport(h).circuits.find((c) => c.id === 'W1')!.points.map((p) => p.id)).toContain('o-new');
  const m = stage([{ op: 'electrical.set', id: 'o-new', wall: 'ground.walls[1]', offset: 3 }], r.document.toString());
  expect(load(m.document.toString()).floors[0].electrical!.find((p) => p.id === 'o-new')).toMatchObject({ offset: 3, wall: 'ground.walls[1]' });
  const d = stage([{ op: 'electrical.delete', id: 'o-new' }], m.document.toString());
  expect(load(d.document.toString()).floors[0].electrical!.some((p) => p.id === 'o-new')).toBe(false);
  expect(d.document.toString()).not.toContain('o-new');
});

test('a point without an id gets one; assign, link and delete keep circuits clean', () => {
  let r = stage([
    { op: 'electrical.add', wall: 'ground.walls[0]', type: 'switch', offset: 5.5 },
    { op: 'circuit.add', id: 'X1', name: 'Test', fuse: 16, rcd: true },
  ]);
  expect(r.changes.find((c: any) => c.op === 'electrical.add')!.id).toBe('sw-1');
  r = stage([
    { op: 'circuit.assign', circuit: 'X1', points: ['sw-1', 'o-hall'] },
    { op: 'circuit.link', switch: 'sw-1', lamps: ['hall'] },
  ], r.document.toString());
  let rep = circuitReport(load(r.document.toString()));
  const x1 = rep.circuits.find((c) => c.id === 'X1')!;
  expect(x1.points.map((p) => p.id)).toEqual(['sw-1', 'o-hall']);
  expect(x1.switches).toEqual({ 'sw-1': ['hall'] });
  expect(rep.circuits.find((c) => c.id === 'W1')!.points.map((p) => p.id)).not.toContain('o-hall');   // moved, not doubled
  r = stage([{ op: 'electrical.delete', id: 'sw-1' }], r.document.toString());
  rep = circuitReport(load(r.document.toString()));
  expect(rep.circuits.find((c) => c.id === 'X1')!.switches).toEqual({});
  expect(rep.warnings.filter((w) => w.code === 'unknown_point')).toEqual([]);
  r = stage([{ op: 'circuit.delete', id: 'X1' }], r.document.toString());
  expect(circuitReport(load(r.document.toString())).unassigned.map((p) => p.id)).toContain('o-hall');
});

test('bad input is refused with a clear error', () => {
  fails([{ op: 'electrical.add', wall: 'ground.walls[0]', type: 'outlet', offset: 99 }], /off the wall/);
  fails([{ op: 'electrical.add', wall: 'ground.walls[0]', type: 'outlet', offset: 1, id: 'o-hall' }], /already a point 'o-hall'/);
  fails([{ op: 'electrical.add', wall: 'ground.walls[99]', type: 'outlet', offset: 1 }], /no wall/);
  fails([{ op: 'electrical.delete', id: 'ghost' }], /no electrical point 'ghost'/);
  fails([{ op: 'circuit.assign', circuit: 'nope', points: ['o-hall'] }], /no circuit 'nope'/);
  fails([{ op: 'circuit.assign', circuit: 'W1', points: ['ghost'] }], /no electrical point 'ghost'/);
  fails([{ op: 'circuit.assign', circuit: 'W1', lamps: ['ghost'] }], /no lamp 'ghost'/);
  fails([{ op: 'circuit.link', switch: 'o-hall', lamps: ['hall'] }], /not a switch/);
  fails([{ op: 'circuit.add', id: 'W1', fuse: 10 }], /already a circuit/);
});

test('one batch is one undo, and the electrical summary shows the edits', () => {
  const h = new History();
  h.push(source);
  const r = stage([
    { op: 'circuit.add', id: 'X1', name: 'Garage', fuse: 16 },
    { op: 'electrical.add', wall: 'ground.walls[0]', type: 'outlet', offset: 5, id: 'o-garage', circuit: 'X1' },
  ]);
  const house = load(r.document.toString());
  const text = electricalText(circuitReport(house), allPoints(house).length);
  expect(text).toContain('X1  Garage  16 A');
  expect(text).toContain('points: o-garage');
  expect(h.undo(r.document.toString())).toBe(source);
});

test('a point moved to another wall keeps its binding, and one named only by its place gets an id its circuit follows', () => {
  const text = `house: T
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], electrical: [{type: outlet, offset: 1, entity: switch.kettle}]}
      - {from: [6, 0], to: [6, 4]}
    rooms: []
circuits:
  - {id: W1, fuse: 10, points: ['ground.walls[0].electrical[0]']}
`;
  const h = load(stage([{ op: 'electrical.set', place: 'ground.walls[0].electrical[0]', wall: 'ground.walls[1]', offset: 2 }], text).document.toString());
  const [p] = allPoints(h);
  expect(p).toMatchObject({ wall: 'ground.walls[1]', offset: 2, entity: 'switch.kettle' });
  expect(p!.id).not.toContain('.');
  expect(circuitReport(h).circuitOf[p!.id]).toBe('W1');
});

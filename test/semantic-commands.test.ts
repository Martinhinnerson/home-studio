import { expect, test, describe } from 'bun:test';
import { join } from 'node:path';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { planSemantic, SemanticError } from '../src/cli/semantic.ts';
import { stageCommands } from '../src/app/commands.ts';

const fixture = join(import.meta.dir, 'fixtures/semantic/house.yaml');
const spatial = join(import.meta.dir, 'fixtures/spatial/house.yaml');
const terrain = join(import.meta.dir, 'fixtures/terrain/house.yaml');
const text = readFileSync(fixture, 'utf8');
const cmd = join(import.meta.dir, '../src/cli/main.ts');
const run = (...args: string[]) => {
  const p = Bun.spawnSync([process.execPath, cmd, 'do', ...args]);
  return { status: p.exitCode, body: JSON.parse(p.stdout.toString() || 'null'), out: p.stdout.toString() };
};
const plan = (c: string, t: string | undefined, o: Record<string, string> = {}, src = text) => planSemantic(src, c, t, o);
const err = (f: () => unknown) => { try { f(); } catch (e) { if (e instanceof SemanticError) return e; throw e; } throw new Error('expected a SemanticError'); };

describe('centre-window', () => {
  test('centres a window within the face its room sees, by its own id', () => {
    const p = plan('centre-window', 'west-window');
    expect(p.ops).toEqual([{ op: 'opening.move', opening: 'west-window', centre: 2.5 }]);
    expect(p.notes).toMatchObject({ room: 'main/living', face: [0.1, 4.9], was: 1.1 });
    expect(stageCommands(text, p.ops).changes[0]).toMatchObject({ op: 'opening.move', offset: 2, width: 1 });
  });
  test('a wall split by a partition: the room the window is in decides; --room picks another face', () => {
    const p = plan('centre-window', 'main.walls[0].openings[1]');
    expect(p.notes).toMatchObject({ room: 'main/bedroom', face: [5.05, 7.9] });
    expect((p.ops[0] as any).centre).toBeCloseTo(6.475, 3);
    const q = plan('centre-window', 'main.walls[0].openings[0]', { room: 'living' });
    expect(q.ops).toEqual([{ op: 'opening.move', opening: 'main.walls[0].openings[0]', centre: 2.525 }]);   // face 0.1..4.95: the partition's face
  });
  test('a wall with two windows returns candidates with ids; --add adds a centred window', () => {
    const e = err(() => plan('centre-window', 'main.walls[0]'));
    expect(e.code).toBe('ambiguous');
    expect(e.candidates!.map(c => c.opening)).toEqual(['main.walls[0].openings[0]', 'main.walls[0].openings[1]']);
    const s = readFileSync(spatial, 'utf8');
    expect(err(() => plan('centre-window', 'main.walls[0]', { add: '', width: '1' }, s)).code).toBe('ambiguous');   // two rooms, two centres
    const a = plan('centre-window', 'main.walls[0]', { add: '', width: '1', room: 'east' }, s);
    expect(a.ops).toEqual([{ op: 'opening.add', wall: 'main.walls[0]', kind: 'window', centre: 4.5, width: 1 }]);
  });
  test('impossible: a room that does not see the wall, a window wider than the face', () => {
    expect(err(() => plan('centre-window', 'west-window', { room: 'bedroom' })).code).toBe('impossible');
    expect(err(() => plan('centre-window', 'partition', { add: '', width: '9' })).message).toMatch(/wider than/);
  });
});

describe('against', () => {
  test('a sofa against the wall facing the TV, square to it; the cushions ride along', () => {
    const p = plan('against', 'sofa', { facing: 'tv', clear: '1' });
    expect(p.notes).toMatchObject({ wall: 'main.walls[0]', room: 'main/living', at: [2, 0.55], rot: 0, turn: -30, riders: ['cushion-a', 'cushion-b'] });
    expect(p.ops).toEqual([
      { op: 'move', id: 'sofa', at: [2, 0.55] }, { op: 'turn', id: 'sofa', deg: -30 },
      { op: 'move', id: 'cushion-a', at: [1.5, 0.55] }, { op: 'turn', id: 'cushion-a', deg: -30 },
      { op: 'move', id: 'cushion-b', at: [2.5, 0.55] }, { op: 'turn', id: 'cushion-b', deg: -30 },
    ]);
    const staged = stageCommands(text, p.ops);
    expect(staged.changes[0]).toEqual({ id: 'sofa', fields: { at: [2, 0.55], rot: 0 } });
    // planning again on the result: nothing to do
    expect(plan('against', 'sofa', { facing: 'tv' }, staged.document.toString()).ops).toEqual([]);
  });
  test('--gap leaves space behind; --wall and the room pick the face; rot faces into the room', () => {
    expect(plan('against', 'sofa', { facing: 'tv', gap: '0.1' }).notes.at).toEqual([2, 0.65]);
    const p = plan('against', 'bed', { wall: 'main.walls[1]' });
    expect(p.notes).toMatchObject({ room: 'main/bedroom', rot: 90, along: 2.5 });
    expect((p.notes.at as number[])[0]).toBeCloseTo(6.9, 3);
  });
  test('ambiguous without a wall or a target to face: candidates name the walls', () => {
    const e = err(() => plan('against', 'sofa', { room: 'living' }));
    expect(e.code).toBe('ambiguous');
    expect(e.candidates!.map(c => c.wall)).toContain('partition');
  });
  test('impossible: not enough clear space in front, a wall of another room, no wide enough stretch', () => {
    const e = err(() => plan('against', 'sofa', { facing: 'tv', clear: '4' }));
    expect(e.code).toBe('impossible');
    expect(e.message).toMatch(/blocked by tv/);
    expect(err(() => plan('against', 'sofa', { room: 'living', wall: 'main.walls[1]' })).message).toMatch(/not a wall of room living/);
    expect(err(() => plan('against', 'bed', { wall: 'partition', room: 'bedroom', along: '3.5' })).code).toBe('impossible');   // the door
    expect(err(() => plan('against', 'nothing', {})).code).toBe('not_found');
  });
});

describe('match-pad', () => {
  test('the only pad under the house takes its outer-wall footprint and the floor level above grade', () => {
    const p = plan('match-pad', undefined);
    expect(p.ops).toEqual([{ op: 'terrain.line.set', line: 'site:terrain:house-pad', points: [[-0.1, -0.1], [8.1, -0.1], [8.1, 5.1], [-0.1, 5.1]], h: 0.3 }]);
    const staged = stageCommands(text, p.ops);
    expect(plan('match-pad', 'House pad', {}, staged.document.toString()).ops).toEqual([]);
  });
  test('margin, a contour line is not a pad, an unknown floor', () => {
    const p = plan('match-pad', undefined, { margin: '0.5' }, readFileSync(terrain, 'utf8'));
    expect((p.ops[0] as any).points[0]).toEqual([-0.56, -0.56]);
    expect(err(() => plan('match-pad', 'Bank')).code).toBe('invalid_input');
    expect(err(() => plan('match-pad', undefined, { floor: 'attic' })).code).toBe('not_found');
  });
  test('two pads, neither or both under the floor: candidates; no pad at all: a new one', () => {
    const two = text.replace('- {name: Bank,', '- {name: Shed pad, points: [[12, 0], [14, 0], [14, 2], [12, 2]], closed: true, flat: true, h: 0}\n      - {name: Bank,');
    expect(plan('match-pad', undefined, {}, two).notes.pad).toBe('site:terrain:house-pad');   // only one under the house
    const both = two.replace('[[12, 0], [14, 0], [14, 2], [12, 2]]', '[[6, 1], [7, 1], [7, 2], [6, 2]]');
    expect(err(() => plan('match-pad', undefined, {}, both)).candidates!.map(c => c.line)).toEqual(['site:terrain:house-pad', 'site:terrain:shed-pad']);
    const none = plan('match-pad', undefined, {}, readFileSync(spatial, 'utf8'));
    expect(none.ops[0]).toMatchObject({ op: 'terrain.line.add', closed: true, flat: true });
  });
});

describe('do CLI', () => {
  test('dry run by default, --ops prints only the ops, exit codes 5 and 6', () => {
    const r = run(fixture, 'against', 'sofa', '--facing', 'tv');
    expect(r.status).toBe(0);
    expect(r.body).toMatchObject({ version: 1, dryRun: true, command: 'against' });
    expect(r.body.changes.length).toBe(3);
    expect(JSON.parse(run(fixture, 'centre-window', 'west-window', '--ops').out)).toEqual([{ op: 'opening.move', opening: 'west-window', centre: 2.5 }]);
    const a = run(fixture, 'centre-window', 'main.walls[0]');
    expect(a.status).toBe(5);
    expect(a.body.error.code).toBe('ambiguous');
    expect(run(fixture, 'against', 'sofa', '--facing', 'tv', '--clear', '4').status).toBe(6);
    expect(run(fixture, 'against', 'sofa', '--bogus', '1').status).toBe(2);
    expect(run(fixture, 'centre-window', 'west-window', '--write').status).toBe(2);   // needs --expect
  });
  test('--write --expect applies the batch; a stale revision is refused', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hs-do-'));
    try {
      const f = join(dir, 'house.yaml');
      copyFileSync(fixture, f);
      const rev = createHash('sha256').update(readFileSync(f)).digest('base64url');
      const w = run(f, 'centre-window', 'west-window', '--write', '--expect', rev);
      expect(w.status).toBe(0);
      expect(w.body.dryRun).toBe(false);
      expect(readFileSync(f, 'utf8')).toContain('{id: west-window, type: window, offset: 2');
      expect(run(f, 'match-pad', '--write', '--expect', rev).status).toBe(3);
      expect(run(f, 'centre-window', 'west-window').body.notes.already).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

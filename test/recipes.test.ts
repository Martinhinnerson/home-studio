import { describe, expect, test } from 'bun:test';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planRecipe, recipeInfo, recipeList, runRecipe, RecipeError } from '../src/core/recipes/index.ts';
import { applyCommands } from '../src/app/commands.ts';
import { History } from '../src/app/history.ts';
import { HouseDocument } from '../src/core/index.ts';

const fixture = join(import.meta.dir, 'fixtures/recipes/house.yaml');
const text = readFileSync(fixture, 'utf8');
const err = (f: () => unknown) => { try { f(); } catch (e) { if (e instanceof RecipeError) return e; throw e; } throw new Error('expected a RecipeError'); };
const kitchen = (p: Record<string, unknown>, src = text) => planRecipe(src, 'kitchen-run', p);
const stairs = (p: Record<string, unknown>, src = text) => planRecipe(src, 'stairs', p);
const op = (p: { ops: unknown[] }, i = 0) => p.ops[i] as Record<string, any>;

describe('declarations', () => {
  test('list and show: typed parameters with units, defaults, limits, prerequisites, what it creates', () => {
    expect(recipeList().map(r => r.name)).toEqual(['kitchen-run', 'stairs']);
    const k = recipeInfo('kitchen-run');
    expect(k.params.find(p => p.name === 'depth')).toMatchObject({ type: 'length', unit: 'm', default: 0.62, min: 0.4, max: 0.9 });
    expect(k.prerequisites.length).toBeGreaterThan(0);
    expect(k.creates.length).toBeGreaterThan(0);
    expect(err(() => recipeInfo('garage')).candidates!.map(c => c.name)).toEqual(['kitchen-run', 'stairs']);
  });
  test('bad input is refused: unknown parameter, out of limits, unknown appliance, not a length', () => {
    expect(err(() => kitchen({ colour: 'red' })).message).toMatch(/no parameter 'colour'/);
    expect(err(() => kitchen({ wall: 'south', depth: '2' })).message).toMatch(/outside 0.4 to 0.9/);
    expect(err(() => kitchen({ wall: 'south', appliances: 'sink,dishwasher' })).candidates).toContainEqual({ appliances: 'hob' });
    expect(err(() => kitchen({ wall: 'south', length: 'wide' })).code).toBe('invalid_input');
    expect(err(() => kitchen({ wall: 'south', length: '1.2' })).message).toMatch(/needs at least 2 m/);
  });
});

describe('kitchen-run', () => {
  test('a run with a fridge along a wall, back to it, in units with a unit', () => {
    const p = kitchen({ wall: 'south', appliances: 'sink,hob,fridge', length: '360 cm' });
    expect(op(p)).toMatchObject({ op: 'item.add', type: 'kitchen', floor: 'ground', at: [1.95, 0.46], rot: 0, size: [3.6, 0.62, 2.2], units: 6, sink: true, hob: true, upper: true });
    expect(op(p, 1)).toMatchObject({ type: 'fridge', at: [4.05, 0.46], rot: 0 });
    expect(runRecipe(text, 'kitchen-run', { wall: 'south', length: 3 }).problems).toEqual([]);
  });
  test('windows by height: the sink window (sill 1.1) takes base units but no wall units; a sill of 0.6 takes neither', () => {
    const under = kitchen({ wall: 'south', length: 2.4, along: 5.2 });
    expect(op(under)).toMatchObject({ upper: false });
    expect(under.notes.upper).toMatch(/window or thing/);
    expect(err(() => kitchen({ wall: 'south', length: 2.4, along: 5.2, upper: 'yes' })).code).toBe('impossible');
    const low = err(() => kitchen({ wall: 'west', length: 3 }));
    expect(low.code).toBe('impossible');
    expect(low.message).toMatch(/window at 2.5-3.9 m \(sill 0.6 m\)/);
  });
  test('a window in the way of the fridge: it stands clear of the window the run may pass under', () => {
    const p = kitchen({ wall: 'south', appliances: 'sink,hob,fridge' });
    expect(op(p, 1).at[0] + 0.3).toBeLessThanOrEqual(6.2 + 1e-6);   // the window starts at 6.2; its sill is under the fridge's top
  });
  test('too short a wall names the longest stretch; a thing on it is named', () => {
    const e = err(() => kitchen({ wall: 'west', length: 5 }));
    expect(e.message).toMatch(/longest free wall is 2.35 m/);
    expect(e.candidates![0]).toMatchObject({ wall: 'west', longest_free: 2.35 });
    const moved = text.replace('at: [3, 3], rot: 180', 'at: [3, 0.6], rot: 180');
    expect(err(() => kitchen({ wall: 'south', length: 7 }, moved)).message).toMatch(/sofa/);
  });
  test('ambiguous: several walls, or two stretches of one, list the choices', () => {
    const e = err(() => kitchen({ length: 3 }));
    expect(e.code).toBe('ambiguous');
    expect(e.candidates!.map(c => c.wall)).toContain('north');
    const pillar = text.replace('      - {id: sofa', '      - {id: post, type: box, at: [3.9, 0.45], size: [0.3, 0.3, 2.4]}\n      - {id: sofa');
    const two = err(() => kitchen({ wall: 'south', length: 2.2 }, pillar));
    expect(two.candidates!.length).toBe(2);
    expect(op(kitchen({ wall: 'south', length: 2.2, along: two.candidates![1].along }, pillar)).type).toBe('kitchen');
  });
  test('missing prerequisite: no room', () => {
    const bare = 'house: Bare\nfloors:\n  - {id: main, walls: [{from: [0, 0], to: [4, 0]}]}\n';
    expect(err(() => kitchen({}, bare)).message).toMatch(/missing: a room.*room\.add/);
  });
});

describe('stairs', () => {
  test('a straight stair along a wall with the opening it leaves above', () => {
    const r = runRecipe(text, 'stairs', { wall: 'north', up: 'w' });
    expect(r.ops).toEqual([{ op: 'stair.add', floor: 'ground', to: 'upper', rect: [2.79, 4.95, 6.95, 5.85], up: 'w', steps: 16, railing: 'left', as: 'stair' }]);
    expect(r.notes).toMatchObject({ rise: 2.8, riser: 0.175, going: 0.26, opening: [[3.05, 4.95, 6.95, 5.85]] });
    expect(r.problems).toEqual([]);
    const wells = HouseDocument.parse(r.text).house().floors[1].wells!;
    expect(wells[0].rects).toEqual([[3.05, 4.95, 6.95, 5.85]]);
    expect(wells[0].rail.length).toBeGreaterThan(0);
  });
  test('a u stair, without a balustrade when asked', () => {
    const r = runRecipe(text, 'stairs', { wall: 'north', up: 'e', shape: 'u', balustrade: 'no' });
    expect(r.ops.map(o => o.op)).toEqual(['stair.add', 'stairwell.set']);
    expect(r.changes[0]).toMatchObject({ steps: 15, going: [0.26, 0.26] });
    expect(HouseDocument.parse(r.text).house().floors[1].wells![0].rail).toEqual([]);
  });
  test('which wall and which way are never guessed', () => {
    const e = err(() => stairs({}));
    expect(e.code).toBe('ambiguous');
    expect(e.candidates).toContainEqual({ room: 'ground/living', wall: 'north', up: 'e' });
  });
  test('windows and doors in the way; a wall too short', () => {
    expect(err(() => stairs({ wall: 'west' })).message).toMatch(/window|longest wall|no place/);
    expect(err(() => stairs({ wall: 'east', up: 'n' })).message).toMatch(/door|window|wall/);
  });
  test('the opening must be clear and have a room above', () => {
    const wallAbove = text.replace('      - {from: [0, 6], to: [0, 0], outer: true}\n    rooms:\n      - {key: landing', '      - {from: [0, 6], to: [0, 0], outer: true}\n      - {id: across, from: [4, 4], to: [4, 6]}\n    rooms:\n      - {key: landing');
    expect(err(() => stairs({ wall: 'north', up: 'w' }, wallAbove)).message).toMatch(/wall across on upper/);
    const noRoom = text.slice(0, text.indexOf('    rooms:\n      - {key: landing'));
    expect(err(() => stairs({}, noRoom)).message).toMatch(/missing: a room on floor upper.*room\.add/);
  });
  test('missing floor above', () => {
    const one = text.slice(0, text.indexOf('  - id: upper'));
    const e = err(() => stairs({}, one));
    expect(e.code).toBe('impossible');
    expect(e.message).toMatch(/missing: a floor above.*floor\.add/);
  });
});

test('a recipe is one undo step: undo gives the exact bytes back, and comments stay', () => {
  for (const [name, params] of [['kitchen-run', { wall: 'south', appliances: 'sink,fridge' }], ['stairs', { wall: 'north', up: 'w', balustrade: 'no' }]] as const) {
    const doc = HouseDocument.parse(text), before = doc.toString();
    expect(before).toBe(text);
    const history = new History();
    applyCommands(doc, planRecipe(text, name, params).ops);
    history.push(before);
    expect(doc.toString().match(/#/g)!.length).toBe(text.match(/#/g)!.length);
    expect(history.undo(doc.toString())).toBe(text);
  }
});

describe('CLI', () => {
  const cmd = join(import.meta.dir, '../src/cli/main.ts');
  const dir = mkdtempSync(join(tmpdir(), 'recipe-'));
  const env = { ...process.env, HOME_STUDIO_CACHE: join(dir, 'cache') };
  const run = (...args: string[]) => {
    const p = Bun.spawnSync([process.execPath, cmd, 'recipe', ...args], { env });
    return { status: p.exitCode, body: JSON.parse(p.stdout.toString() || 'null') };
  };
  test('list, show, dry run, --ops, write with --expect, stale revision, atomic failure', () => {
    const file = join(dir, 'house.yaml');
    copyFileSync(fixture, file);
    expect(run('list').body.recipes.length).toBe(2);
    expect(run('show', 'stairs').body.params.map((p: any) => p.name)).toContain('wall');
    const args = ['run', file, 'kitchen-run', '--wall', 'south'];
    const dry = run(...args);
    expect(dry.status).toBe(0);
    expect(dry.body).toMatchObject({ version: 1, dryRun: true, units: 'm', command: 'kitchen-run', problems: [] });
    expect(run(...args, '--ops').body).toEqual(dry.body.ops);
    expect(readFileSync(file, 'utf8')).toBe(text);

    const bad = run(...args, '--worktop', 'no_such_stone', '--write', '--expect', dry.body.revision);
    expect([bad.status, bad.body.error.code]).toEqual([2, 'invalid_input']);
    expect(readFileSync(file, 'utf8')).toBe(text);

    // the ops are one atomic batch: with the second op broken, edit writes neither
    const ops = run(...args, '--appliances', 'sink,fridge', '--ops').body;
    ops[1].floor = 'nope';
    const edit = Bun.spawnSync([process.execPath, cmd, 'edit', file, '--write', '--expect', dry.body.revision], { env, stdin: Buffer.from(JSON.stringify(ops)) });
    expect([edit.exitCode, JSON.parse(edit.stdout.toString()).error.index]).toEqual([2, 1]);
    expect(readFileSync(file, 'utf8')).toBe(text);

    expect(run(...args, '--write').status).toBe(2);
    const w = run(...args, '--write', '--expect', dry.body.revision);
    expect(w.status).toBe(0);
    expect(w.body.dryRun).toBe(false);
    const stale = run(...args, '--write', '--expect', dry.body.revision);
    expect([stale.status, stale.body.error.code, stale.body.error.revision]).toEqual([3, 'stale_revision', w.body.revision]);

    expect(run('run', file, 'stairs').status).toBe(5);
    expect(run('run', file, 'garage').status).toBe(4);
    writeFileSync(file, text);
    expect(run('run', file, 'kitchen-run', '--wall', 'west', '--length', '5').status).toBe(6);
    rmSync(dir, { recursive: true, force: true });
  }, 30000);
});

import { expect, test } from 'bun:test';
import { Editor } from '../src/app/editor.ts';
import type { Built } from '../src/app/model.ts';
import type { Viewport } from '../src/app/viewport.ts';

const house = 'house: A\nfloors: [{id: ground, z: 0, walls: [{from: [0, 0], to: [4, 0]}], rooms: []}]\n';
const built: Built = { roots: [], engine: 'worker', ms: 1, triangles: 0 };

function fixture() {
  const calls: string[] = [];
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
  try {
    const ed = new Editor({
      el: { appendChild() {} }, clearModel() {}, reframe() {}, requestRender() {}, highlight: { set() {} },
      setFloors(floors: {id:string}[]) { calls.push(floors.map(f=>f.id).join(',')); },
      applyRoots() { calls.push('apply'); return true; },
    } as unknown as Viewport);
    ed.builder.reset = () => calls.push('reset');
    ed.builder.build = async () => built;
    return { ed, calls };
  } finally {
    if (prev) Object.defineProperty(globalThis, 'document', prev);
    else Reflect.deleteProperty(globalThis, 'document');
  }
}

function settled(ed: Editor) {
  return new Promise<void>(resolve => ed.on(what => {
    if (what === 'status' && (ed.error || ed.ready)) resolve();
  }));
}

for (const failure of [false, true]) test('discard obsolete build ' + (failure ? 'error' : 'geometry'), async () => {
  const { ed, calls } = fixture();
  const slow = Promise.withResolvers<Built>();
  const started = Promise.withResolvers<void>();
  ed.builder.build = async () => { started.resolve(); return slow.promise; };
  ed.load(house, null);
  await started.promise;
  ed.builder.build = async () => built;
  const done = settled(ed);
  ed.load(house.replace('ground', 'upper'), null);
  expect(ed.ready).toBe(false);
  if (failure) slow.reject(new Error('old asset'));
  else slow.resolve(built);
  await done;
  expect(ed.error).toBeNull();
  expect(ed.ready).toBe(true);
  expect(ed.lastBuild?.revision).toBe(ed.revision);
  expect(calls).toEqual(['reset', 'reset', 'reset', 'upper', 'apply']);
});

test('failure leaves the previous geometry unpickable until undo succeeds', async () => {
  const { ed, calls } = fixture();
  const initial = settled(ed);
  ed.load(house, null);
  await initial;
  const first = ed.lastBuild;
  const failed = settled(ed);
  ed.builder.build = async () => { throw new Error('missing sofa.glb'); };
  ed.edit(d => d.set(['house'], 'B'));
  expect(ed.ready).toBe(false);
  expect(ed.pickSelection({ clientX: 0, clientY: 0 })).toBeNull();
  await failed;
  expect(ed.lastBuild).toBe(first);
  expect(ed.engine).toContain('Outdated');
  expect(ed.error).toContain('sofa.glb');
  expect(ed.pickSelection({ clientX: 0, clientY: 0 })).toBeNull();
  const recovered = settled(ed);
  ed.builder.build = async () => built;
  ed.undo();
  await recovered;
  expect(ed.ready).toBe(true);
  expect(ed.error).toBeNull();
  expect(calls.filter(c => c === 'apply')).toHaveLength(2);
});

test('a same-file edit supersedes an in-flight build even before debounce finishes', async () => {
  const { ed, calls } = fixture();
  const slow = Promise.withResolvers<Built>();
  const started = Promise.withResolvers<void>();
  ed.builder.build = async () => { started.resolve(); return slow.promise; };
  ed.load(house, null);
  await started.promise;
  const done = settled(ed);
  ed.edit(d => d.set(['floors', 0, 'walls'], [{ from: [0, 0] }]));      // a wall without an end: not a house
  slow.resolve(built);
  await done;
  expect(ed.ready).toBe(false);
  expect(ed.error).toContain('ground');
  expect(calls).not.toContain('apply');
});

// --- the plan at once (#772): after a change the plan is drawn from the new house, the model follows
function planFixture(drafting: boolean) {
  const f = fixture();
  (f.ed.vp as any).drafting = drafting;
  return f;
}
const twoWalls = 'house: A\nfloors: [{id: ground, z: 0, walls: [{from: [0, 0], to: [4, 0]}, {from: [4, 0], to: [4, 3]}], rooms: []}]\n';
const drawnWalls = (ed: Editor) => ed.drawnHouse!.floors[0]!.walls.length;

test('in the plan an edit is drawn at once; the built house and `ready` wait for the model', async () => {
  const { ed } = planFixture(true);
  const first = settled(ed);
  ed.load(twoWalls, null);
  await first;
  const slow = Promise.withResolvers<Built>();
  ed.builder.build = async () => slow.promise;
  let live = 0;
  ed.onLive.add(() => live++);
  expect(ed.edit((d) => d.remove(['floors', 0, 'walls', 1]))).toBe(true);
  expect(drawnWalls(ed)).toBe(1);                 // what is drawn: the house as edited
  expect(ed.house!.floors[0]!.walls.length).toBe(2);   // what the model on screen is of: still the house before
  expect(ed.ready).toBe(false);
  expect(live).toBe(1);
  ed.live(null);                                  // a tool ends its drag: the old plan must not come back
  expect(drawnWalls(ed)).toBe(1);
  const done = settled(ed);
  slow.resolve(built);
  await done;
  expect(ed.ready).toBe(true);
  expect(ed.trialHouse).toBeNull();               // the early picture is gone: the plan is drawn from `house`
  expect(ed.house!.floors[0]!.walls.length).toBe(1);
  // undo: at once too, and the file is as it was
  ed.builder.build = async () => built;
  const undone = settled(ed);
  ed.undo();
  expect(drawnWalls(ed)).toBe(2);
  await undone;
  expect(ed.doc!.toString()).toBe(twoWalls);
  expect(ed.trialHouse).toBeNull();
});

test('two edits before the first model: the plan shows the second, and one model of it arrives', async () => {
  const { ed, calls } = planFixture(true);
  const first = settled(ed);
  ed.load(twoWalls, null);
  await first;
  calls.length = 0;
  const slow = Promise.withResolvers<Built>();
  const started = Promise.withResolvers<void>();
  ed.builder.build = async () => { started.resolve(); return slow.promise; };
  ed.edit((d) => d.remove(['floors', 0, 'walls', 1]));
  await started.promise;
  ed.builder.build = async () => built;
  ed.edit((d) => d.set(['house'], 'B'));
  expect(drawnWalls(ed)).toBe(1);
  expect(ed.drawnHouse!.name).toBe('B');
  const done = settled(ed);
  slow.resolve({ ...built, roots: [{ key: 'floor_ground', hash: 'x', node: { name: 'floor_ground' } }] });
  await done;
  expect(ed.house!.name).toBe('B');
  expect(ed.trialHouse).toBeNull();
  expect(calls.filter((c) => c === 'apply').length).toBe(1);      // the first model was never shown
  expect(calls).toContain('reset');                                // and the worker was told so
});

test('in 3D nothing is drawn early: what is on screen stays until its model is there', async () => {
  const { ed } = planFixture(false);
  const first = settled(ed);
  ed.load(twoWalls, null);
  await first;
  const slow = Promise.withResolvers<Built>();
  ed.builder.build = async () => slow.promise;
  ed.edit((d) => d.remove(['floors', 0, 'walls', 1]));
  expect(drawnWalls(ed)).toBe(2);
  expect(ed.trialHouse).toBeNull();
  const done = settled(ed);
  slow.resolve(built);
  await done;
  expect(drawnWalls(ed)).toBe(1);
});

test('opening another house drops the early picture of the one before', async () => {
  const { ed } = planFixture(true);
  const first = settled(ed);
  ed.load(twoWalls, null);
  await first;
  ed.builder.build = async () => new Promise<Built>(() => {});
  ed.edit((d) => d.remove(['floors', 0, 'walls', 1]));
  expect(ed.trialHouse).not.toBeNull();
  ed.load(house, null);
  expect(ed.trialHouse).toBeNull();
  expect(ed.drawnHouse).toBeNull();
});

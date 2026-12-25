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

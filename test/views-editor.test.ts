// The view.* edit commands and the editor's remembered camera (#387).
import { describe, expect, test } from 'bun:test';
import { stageCommands, type EditCommand } from '../src/app/commands.ts';
import { cameraKey, readLast, writeLast } from '../src/app/views-memory.ts';
import { loadHouse } from '../src/core/index.ts';

const TEXT = `# my house
house: T
floors:
  - id: g
    z: 0
    walls:
      - {from: [0, 0], to: [4, 0]}
`;
const cam = { position: [1, -8, 6] as [number, number, number], target: [2, 2, 0] as [number, number, number], fov: 25 };
const run = (text: string, ...commands: EditCommand[]) => stageCommands(text, commands).document.toString();
const views = (text: string) => loadHouse(text).house.views ?? [];
const three = () => run(TEXT, { op: 'view.add', name: 'Front', camera: cam, floor: 'g', cutaway: true }, { op: 'view.add', name: 'Över köket', camera: cam },
  { op: 'view.add', name: 'Front', camera: cam, floor: 'all' });

describe('view commands', () => {
  test('add makes ids from names and leaves the rest of the file alone', () => {
    const text = three();
    expect(views(text).map((v) => v.id)).toEqual(['front', 'over-koket', 'front-2']);
    expect(views(text)[0]).toMatchObject({ name: 'Front', floor: 'g', cutaway: true, camera: cam });
    expect(text.startsWith(TEXT)).toBe(true);
  });

  test('set renames and recameras, keeping the id and the comments; null removes', () => {
    const text = three().replace('  - id: front\n', '  # the street\n  - id: front\n');
    expect(text).toContain('# the street');
    const next = run(text, { op: 'view.set', view: 'front', name: 'Street', camera: { ...cam, position: [1, -9, 6] }, floor: null });
    expect(views(next)[0]).toMatchObject({ id: 'front', name: 'Street', cutaway: true });
    expect(views(next)[0].floor).toBeUndefined();
    expect(views(next)[0].camera.position).toEqual([1, -9, 6]);
    expect(next).toContain('# the street');
  });

  test('a view keeps how the building round the home is shown (#924)', () => {
    const text = run(TEXT, { op: 'view.add', name: 'Cut', camera: cam, building: 'cut' });
    expect(views(text)[0]!.building).toBe('cut');
    expect(views(run(text, { op: 'view.set', view: 'cut', building: 'through' }))[0]!.building).toBe('through');
    expect(run(text, { op: 'view.set', view: 'cut', building: null })).toBe(run(TEXT, { op: 'view.add', name: 'Cut', camera: cam }));
    expect(() => run(text, { op: 'view.set', view: 'cut', building: 'gone' })).toThrow(/building must be/);
  });

  test('move reorders, each entry taking its comment along', () => {
    const text = three().replace('  - id: over-koket\n', '  # from above\n  - id: over-koket\n');
    const up = run(text, { op: 'view.move', view: 'over-koket', to: 0 });
    expect(views(up).map((v) => v.id)).toEqual(['over-koket', 'front', 'front-2']);
    expect(up).toContain('views:\n  # from above\n  - id: over-koket\n');
    expect(run(up, { op: 'view.move', view: 'over-koket', to: 1 })).toBe(text);
    const flow = TEXT + 'views: [{id: a, camera: {position: [1, 1, 1], target: [0, 0, 0]}}, {id: b, camera: {position: [2, 2, 2], target: [0, 0, 0]}}]\n';
    expect(views(run(flow, { op: 'view.move', view: 'b', to: 0 })).map((v) => v.id)).toEqual(['b', 'a']);
  });

  test('delete removes the list with its last entry, and asks before breaking a walkthrough', () => {
    const one = run(TEXT, { op: 'view.add', name: 'A', camera: cam });
    expect(run(one, { op: 'view.delete', view: 'a' }).trimEnd()).toBe(TEXT.trimEnd());
    const toured = three() + 'paths:\n  - {id: tour, views: [front, over-koket]}\n  - {id: solo, views: [front]}\n';
    expect(() => run(toured, { op: 'view.delete', view: 'front' })).toThrow(/uses this view/);
    const next = run(toured, { op: 'view.delete', view: 'front', drop_refs: true });
    expect(loadHouse(next).house.paths!.map((p) => [p.id, p.views])).toEqual([['tour', ['over-koket']]]);
  });

  test('bad input is refused', () => {
    expect(() => run(TEXT, { op: 'view.add', name: 'x' })).toThrow(/camera/);
    expect(() => run(TEXT, { op: 'view.add', camera: cam, floor: 'attic' })).toThrow(/no floor/);
    expect(() => run(TEXT, { op: 'view.add', id: 'a b', camera: cam })).toThrow(/id starts/);
    const text = three();
    expect(() => run(text, { op: 'view.add', id: 'front', camera: cam })).toThrow(/already/);
    expect(() => run(text, { op: 'view.set', view: 'nope', name: 'x' })).toThrow(/no saved view/);
    expect(() => run(text, { op: 'view.set', view: 'front', camera: null })).toThrow(/needs a camera/);
    expect(() => run(text, { op: 'view.move', view: 'front', to: 3 })).toThrow(/0 to 2/);
  });
});

test('a view shows the building its way for now, and the person\'s own choice is kept (#924)', async () => {
  const had = globalThis.localStorage, kept = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) } });
  try {
    const { onWithinMode, setWithinMode, showWithinMode, withinMode } = await import('../src/app/within-mode.ts');
    let told = 0;
    const stop = onWithinMode(() => { told++; });
    setWithinMode('through');
    showWithinMode('cut');
    expect([withinMode(), [...kept.values()], told]).toEqual(['cut', ['through'], 2]);
    showWithinMode();
    expect(withinMode()).toBe('through');
    // choosing what a view already shows is a choice too
    showWithinMode('off');
    setWithinMode('off');
    showWithinMode();
    expect([withinMode(), [...kept.values()]]).toEqual(['off', ['off']]);
    setWithinMode('whole');
    expect(kept.size).toBe(0);
    stop();
  } finally { Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: had }); }
});

describe('the remembered camera', () => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };

  test('one key per house', () => {
    expect(cameraKey({ example: 'villa', name: 'house.yaml' }, 'Villa')).not.toBe(cameraKey({ name: 'house.yaml' }, 'Villa'));
    expect(cameraKey({ name: 'house.yaml' }, 'A')).not.toBe(cameraKey({ name: 'house.yaml' }, 'B'));
  });

  test('round trip; bad or missing data gives nothing', () => {
    const s = mem();
    writeLast(s, 'k', { id: 'last', camera: cam, floor: 'g' });
    expect(readLast(s, 'k')).toEqual({ id: 'last', camera: cam, floor: 'g' });
    for (const bad of ['{nope', 'null', '[]', '{"id":"last"}', '{"id":"last","camera":{"position":[1,1,1],"target":[1,1,1]}}']) {
      s.setItem('k', bad);
      expect(readLast(s, 'k')).toBeNull();
    }
    expect(readLast(s, 'other')).toBeNull();
    expect(readLast(null, 'k')).toBeNull();
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); }, removeItem: () => {} };
    expect(readLast(broken, 'k')).toBeNull();
    expect(() => writeLast(broken, 'k', { id: 'last', camera: cam })).not.toThrow();
  });
});

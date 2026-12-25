// Door element ids across buildings (#609): names need only be unique within a building. Two copies of a cottage
// build, the copy's clashing doors get its building's name, every id without a clash stays as it was.
import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { stageWithConstraints } from '../src/core/constraints-stage.ts';
import { build } from '../src/build.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const ROOT = join(import.meta.dir, '..');

async function ids(text: string, dir = ROOT) {
  const { house } = loadHouse(text, { dir, lenient: true });
  const readFile = async (p: string) => new Uint8Array(readFileSync(p.startsWith('library:') ? join(ROOT, 'library', p.slice(8)) : join(dir, p)));
  const r = await build(house, { readFile, now: new Date(0), lenient: true });
  const parts = new Set<string>();
  const walk = (n: SceneNode) => { if (n.extras?.element) parts.add(n.extras.element as string); for (const c of n.children ?? []) walk(c); };
  r.nodes.forEach(walk);
  return { house, elements: (r.twin.elements as { id: string; kind: string; floor: string; name: string }[]), parts: [...parts].sort() };
}

// what the build gave before #609 (the base branch), for a few fixtures
const BEFORE = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures/element-ids.json'), 'utf8')) as Record<string, { elements: string[]; parts: string[] }>;
for (const [key, want] of Object.entries(BEFORE)) {
  const file = join(ROOT, key);
  test(`${key} keeps exactly its element ids`, async () => {
    const got = await ids(readFileSync(file, 'utf8'), dirname(file));
    expect(got.elements.map((e) => e.id)).toEqual(want.elements);
    expect(got.parts).toEqual(want.parts);
  });
}

const wall = (a: number[], b: number[], openings = '') => `      - {from: [${a}], to: [${b}], outer: true${openings}}\n`;
/** A small detached cottage whose doors have names, `extra` more openings in its east wall; `dy` north of the first. */
const cottage = (id: string, building: string, dy = 0, extra = '') => {
  const p = (x: number, y: number) => [x, y + dy];
  return `  - id: ${id}
    building: ${building}
    z: 0
    walls:
${wall(p(12, 1), p(18, 1), ', openings: [{type: door, offset: 0.5, width: 0.9, name: Entrance}, {type: door, offset: 4, width: 1.2, name: Glass door}]')}${wall(p(18, 1), p(18, 5), extra)}${wall(p(18, 5), p(12, 5))}${wall(p(12, 5), p(12, 1))}      - {from: [${p(15, 1)}], to: [${p(15, 5)}], openings: [{type: door, offset: 2, width: 0.8, name: Bathroom door}]}
    rooms:
      - {key: living, rects: [[12.15, ${1.15 + dy}, 14.95, ${4.85 + dy}]]}
      - {key: bath, rects: [[15.05, ${1.15 + dy}, 17.85, ${4.85 + dy}]]}
`;
};
/** A house and its cottage; `second`: an identical cottage beside it (names and all), as an import or a design gives. */
const plot = ({ extra = '', houseDoor = '', second = false } = {}) => `house: Plot
site: {plot: [-10, -10, 40, 30]}
floors:
  - id: ground
    z: 0
    walls:
${wall([0, 0], [6, 0], houseDoor)}${wall([6, 0], [6, 5])}${wall([6, 5], [0, 5])}${wall([0, 5], [0, 0])}    rooms:
      - {key: hall, rects: [[0.15, 0.15, 5.85, 4.85]]}
${cottage('cottage', 'Cottage', 0, extra)}${second ? cottage('cottage2', 'Cottage 2', 10) : ''}`;
const doors = (r: { elements: { id: string; kind: string }[] }) => r.elements.filter((e) => e.kind === 'door').map((e) => e.id).sort();

test('two identical cottages build: the second\'s doors get its name, the first keeps its ids', async () => {
  const one = await ids(plot());
  const two = await ids(plot({ second: true }));
  expect(doors(one)).toEqual(['door:bathroom-door', 'door:entrance', 'door:glass-door']);
  expect(doors(two)).toEqual(['door:bathroom-door', 'door:cottage-2:bathroom-door', 'door:cottage-2:entrance', 'door:cottage-2:glass-door', 'door:entrance', 'door:glass-door']);
  const all = two.elements.map((e) => e.id);
  expect(new Set(all).size).toBe(all.length);
  // every id of the single cottage is still there, on the same floor
  for (const e of one.elements) expect(two.elements.find((x) => x.id === e.id)?.floor).toBe(e.floor);
  // the second's doors are on its floor, and the 3D parts carry the same ids as the elements
  expect(two.elements.filter((e) => e.id.startsWith('door:cottage-2:')).every((e) => e.floor === 'cottage2')).toBe(true);
  expect(two.parts.filter((p) => p.startsWith('door:'))).toEqual(doors(two));
  // stable: built again, the same ids
  expect((await ids(plot({ second: true }))).elements.map((e) => e.id)).toEqual(all);
});

test('a cottage copied with building.copy builds, every id once', async () => {
  const text = stageWithConstraints(plot(), [{ op: 'building.copy', building: 'Cottage', name: 'Cottage 2', by: [0, 10] } as any]).document.toString();
  const r = await ids(text);
  const all = r.elements.map((e) => e.id);
  expect(new Set(all).size).toBe(all.length);
  expect(doors(r).length).toBe(6);
  expect(doors(r)).toEqual(expect.arrayContaining(doors(await ids(plot()))));
});

test("the house's own door keeps its id when a cottage's door has its name", async () => {
  const r = await ids(plot({ houseDoor: ', openings: [{type: door, offset: 2, width: 0.9, name: Entrance}]' }));
  const entrance = r.elements.filter((e) => e.kind === 'door' && /entrance/.test(e.id)).map((e) => [e.id, e.floor]).sort();
  expect(entrance).toEqual([['door:cottage:entrance', 'cottage'], ['door:entrance', 'ground']]);
});

test('two doors of one name in one building are refused by check and edit, as the build would', () => {
  const bad = plot({ extra: ', openings: [{type: door, offset: 1.5, width: 0.9, name: Entrance}]' });
  expect(() => loadHouse(bad, { lenient: true })).toThrow(/same id door:entrance.*unique within a building/);
  // edit: the batch that brings the clash is refused
  expect(() => stageWithConstraints(plot(), [{ op: 'opening.set', opening: 'cottage.walls[0].openings[1]', door: { name: 'Entrance' } } as any])).toThrow(/same id door:entrance/);
  // check: an error, not ok
  const dir = mkdtempSync(join(tmpdir(), 'ids-'));
  writeFileSync(join(dir, 'house.yaml'), bad);
  const p = Bun.spawnSync([process.execPath, join(ROOT, 'src/cli/main.ts'), 'check', join(dir, 'house.yaml')]);
  expect(p.exitCode).not.toBe(0);
  expect(p.stdout.toString() + p.stderr.toString()).toContain('door:entrance');
});

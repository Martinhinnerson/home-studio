// #686 · designs of one building: scope, ids of their own, composing shown designs, adopting and going back.
import { describe, expect, test } from 'bun:test';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { adoptAlt, altText, createAlt, listAlts, loadAlt, runAlt, saveAlt, showAlts } from '../src/cli/alt.ts';
import { composeDesigns, designOf, designText } from '../src/core/designs.ts';
import { applyCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { loadHouse } from '../src/core/index.ts';
import { buildingFigures } from '../src/geom/building-figures.ts';

const FIXTURE = join(import.meta.dir, 'fixtures/buildings/two-cottages.yaml');
function tmp() {
  const dir = mkdtempSync(join(tmpdir(), 'designs-')), house = join(dir, 'house.yaml');
  copyFileSync(FIXTURE, house);
  return house;
}
const read = (f: string) => readFileSync(f, 'utf8');
/** The main house's own lines: everything up to the first cottage floor but the buildings list, and its roof. */
const mainPart = (text: string) => [text.slice(text.indexOf('floors:'), text.indexOf('  - id: c1\n')), ...text.split('\n').filter((l) => l.includes('House roof'))];
const floorsOf = (text: string, b: string) => (parse(text).floors as any[]).filter((f) => f.building === b);
const roofsOf = (text: string) => (parse(text).floors.at(-1).roofs as any[]);

const rawPitch = (doc: HouseDocument, name: string) => (doc.raw() as any).floors.at(-1).roofs.find((r: any) => r.name === name)?.pitch;
const bench = (floor: string, at: [number, number]) => ({ op: 'item.add', floor, type: 'box', id: 'bench', name: 'Bench', at, size: [1.2, 0.4, 0.45] });
/** Two designs for each cottage. */
async function designs(house: string) {
  await createAlt(house, 'one-bench', { building: 'Cottage 1', ops: [bench('c1', [2, 2])] });
  await createAlt(house, 'one-box', { building: 'Cottage 1', box: [6, 4.5], height: 2.6 });
  await createAlt(house, 'two-bench', { building: 'Cottage 2', ops: [bench('c2', [-12, 4])] });
  await createAlt(house, 'two-template', { building: 'Cottage 2', template: 'cottage', params: { width: '6', depth: '6' } });
}

describe('building designs (#686)', () => {
  test('all four combinations compose, with no conflict and the main house untouched', async () => {
    const house = tmp();
    await designs(house);
    const now = read(house);
    expect(now).toBe(read(FIXTURE));   // creating designs changed nothing in the house (ids are all there)
    for (const a of ['one-bench', 'one-box']) for (const b of ['two-bench', 'two-template']) {
      const r = await showAlts(house, [a, b]);
      expect([r.conflicts, r.clashes, r.refused]).toEqual([[], [], []]);
      expect(r.applied.map((x) => x.building)).toEqual(['Cottage 1', 'Cottage 2']);
      expect(mainPart(r.text)).toEqual(mainPart(now));
      loadHouse(r.text, { lenient: true });
      // the other order gives the same buildings
      const back = await showAlts(house, [b, a]);
      for (const name of ['Cottage 1', 'Cottage 2']) expect(floorsOf(back.text, name)).toEqual(floorsOf(r.text, name));
    }
    expect(read(house)).toBe(now);
  });

  test('both designs add a bench: each gets its building\'s id', async () => {
    const house = tmp();
    await designs(house);
    const r = await showAlts(house, ['one-bench', 'two-bench']);
    expect(floorsOf(r.text, 'Cottage 1')[0].furniture.map((f: any) => f.id)).toEqual(['cottage-1-bench']);
    expect(floorsOf(r.text, 'Cottage 2')[0].furniture.map((f: any) => f.id)).toEqual(['cottage-2-bench']);
    expect(designText(r.text, r.text, 'Cottage 1')).toBe(r.text);
  });

  test('a roof on a building at an angle can be added and changed (#603)', async () => {
    const doc = HouseDocument.parse(read(FIXTURE));
    applyCommands(doc, [{ op: 'roof.set', roof: 'Cottage 1 roof', pitch: 25 }, { op: 'roof.add', floor: 'c1', type: 'shed', rect: [5, 0, 7, 3], pitch: 10, name: 'Lean-to' }] as any);
    expect(rawPitch(doc, 'Cottage 1 roof')).toBe(25);
    expect(rawPitch(doc, 'Lean-to')).toBe(10);
  });

  test('a box with a roof: its height is known, and the roof goes when the building goes back', async () => {
    const house = tmp();
    await createAlt(house, 'roofed', { building: 'Cottage 1', box: [6, 5], height: 2.4, roof: { type: 'gable', pitch: 30 } });
    const shown = (await showAlts(house, ['roofed'])).text, h = loadHouse(shown, { lenient: true }).house;
    const f = buildingFigures(h, 'Cottage 1')!, floor = h.floors.find((x) => x.building === 'Cottage 1')!;
    expect(f.footprint).toBe(30);
    // half the depth times tan 30 above the walls, and the covering's own thickness
    const wood = floor.z + 2.4 + 2.5 * Math.tan(Math.PI / 6) - f.ground!.level;
    expect(f.ridgeHeight!).toBeGreaterThan(wood);
    expect(f.ridgeHeight!).toBeLessThan(wood + 0.25);
    expect(roofsOf(shown).length).toBe(roofsOf(read(house)).length);
    const before = read(house), r = await adoptAlt(house, 'roofed');
    await adoptAlt(house, r.original!);
    expect(read(house)).toBe(before);
    expect(await runAlt(['create', house, 'x', '--building', 'Cottage 1', '--box', '5x4', '--roof', 'dome'])).toBe(2);
    expect(await runAlt(['create', house, 'y', '--building', 'Cottage 1', '--box', '5x4', '--roof', 'shed', '--pitch', '12'])).toBe(0);
  });

  test('a building at an angle keeps its place in a box and a template design', async () => {
    const house = tmp();
    await createAlt(house, 'box', { building: 'Cottage 1', box: [6, 4.5] });
    await createAlt(house, 'tpl', { building: 'Cottage 1', template: 'cottage', params: { width: '6', depth: '6' } });
    const middle = (text: string) => {
      const h = loadHouse(text, { lenient: true }).house;
      const f = h.floors.find((x) => x.building === 'Cottage 1')!;
      const xs = f.walls.flatMap((w) => [w.line![0][0], w.line![1][0]]), ys = f.walls.flatMap((w) => [w.line![0][1], w.line![1][1]]);
      const [u, v] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
      const a = ((f.frame?.rot ?? 0) * Math.PI) / 180, at = f.frame?.at ?? [0, 0];
      return { x: at[0] + u * Math.cos(a) - v * Math.sin(a), y: at[1] + u * Math.sin(a) + v * Math.cos(a), rot: f.frame?.rot };
    };
    const was = middle(read(house));
    for (const n of ['box', 'tpl']) {
      const r = await showAlts(house, [n]);
      expect(r.refused).toEqual([]);
      const got = middle(r.text);
      expect(got.x).toBeCloseTo(was.x, 1); expect(got.y).toBeCloseTo(was.y, 1); expect(got.rot).toBe(30);
    }
  });

  test('adopting one design per cottage, then going back to the kept present state', async () => {
    const house = tmp();
    await designs(house);
    const first = await adoptAlt(house, 'one-box');
    expect(first.written).toBe(true);
    expect(first.original).toMatch(/^cottage-1-before-\d{4}-\d\d-\d\d$/);
    const afterOne = read(house);
    expect(mainPart(afterOne)).toEqual(mainPart(read(FIXTURE)));
    expect(floorsOf(afterOne, 'Cottage 2')).toEqual(floorsOf(read(FIXTURE), 'Cottage 2'));
    const second = await adoptAlt(house, 'two-template');
    expect(second.written).toBe(true);
    const both = read(house);
    expect(mainPart(both)).toEqual(mainPart(read(FIXTURE)));
    expect(both).toContain('# stands at an angle');
    expect(both).toContain('# street side');
    loadHouse(both, { lenient: true });

    // back: the first building first, with the other's design staying
    const back = await adoptAlt(house, first.original!);
    expect(back.written).toBe(true);
    const restored = read(house);
    expect(floorsOf(restored, 'Cottage 1')).toEqual(floorsOf(read(FIXTURE), 'Cottage 1'));
    expect(roofsOf(restored).filter((r) => r.floor === 'c1')).toEqual(roofsOf(read(FIXTURE)).filter((r) => r.floor === 'c1'));
    expect(floorsOf(restored, 'Cottage 2')).toEqual(floorsOf(both, 'Cottage 2'));
    expect(mainPart(restored)).toEqual(mainPart(read(FIXTURE)));
    expect((await listAlts(house)).alternatives.filter((a) => a.building === 'Cottage 1').length).toBe(4);   // two designs, two kept states
  });

  test('taken back at once, the kept state gives the file exactly as it was', async () => {
    const house = tmp();
    await designs(house);
    const was = read(house);
    const r = await adoptAlt(house, 'two-template');
    await adoptAlt(house, r.original!);
    expect(read(house)).toBe(was);
  });

  test('a design that reaches outside its building is refused, with what is outside', async () => {
    const house = tmp();
    const moved = { op: 'item.add', floor: 'main', type: 'box', id: 'stool', name: 'Stool', at: [4, 4], size: [0.4, 0.4, 0.45] };
    await expect(createAlt(house, 'bad', { building: 'Cottage 1', ops: [moved] })).rejects.toThrow(/only that building[\s\S]*floor main: furniture stool \(added\)/);
    const roof = read(house).replace('pitch: 30, overhang: 0.3}\n      - {name: Cottage 1', 'pitch: 40, overhang: 0.3}\n      - {name: Cottage 1');
    await expect(createAlt(house, 'bad-roof', { building: 'Cottage 1', text: roof })).rejects.toThrow(/roofs not on Cottage 1: House roof/);
    await expect(createAlt(house, 'bad-b', { building: 'Cottage 2', ops: [{ op: 'building.move', building: 'Cottage 1', by: [1, 0] }] })).rejects.toThrow(/where Cottage 1 stands/);
    await expect(createAlt(house, 'none', { building: 'Barn' })).rejects.toThrow(/Cottage 1, Cottage 2/);
    // a design edited by hand is checked again when it is used
    await createAlt(house, 'copy', { building: 'Cottage 1' });
    const a = await loadAlt(house, 'copy');
    await saveAlt(house, { ...a, ops: [moved] });
    expect((await showAlts(house, ['copy'])).refused[0]!.reason).toContain('floor main');
    await expect(adoptAlt(house, 'copy')).rejects.toThrow(/only that building/);
    expect(read(house)).toBe(read(FIXTURE));
  });

  test('a design may move and turn its building', async () => {
    const house = tmp();
    await createAlt(house, 'moved', { building: 'Cottage 1', ops: [{ op: 'building.place', building: 'Cottage 1', at: [16, 9], rot: 45, keep_z: true }] });
    const r = await showAlts(house, ['moved']);
    expect(r.refused).toEqual([]);
    expect(parse(r.text).buildings).toEqual([{ name: 'Cottage 1', at: [16, 9], rot: 45 }]);
  });

  test('a design made before the main house was edited still applies', async () => {
    const house = tmp();
    await designs(house);
    writeFileSync(house, read(house).replace('at: [2, 2]', 'at: [3, 2]').replace('pitch: 30', 'pitch: 35'));
    const r = await showAlts(house, ['one-box', 'two-bench']);
    expect([r.conflicts, r.clashes, r.refused]).toEqual([[], [], []]);
    expect(mainPart(r.text)).toEqual(mainPart(read(house)));
    expect((await adoptAlt(house, 'one-box')).mode).toBe('rebased');
  });

  test('the same element changed since is a conflict, and nothing is written', async () => {
    const house = tmp();
    await createAlt(house, 'wide', { building: 'Cottage 2', ops: [{ op: 'wall.move', wall: 'c2-e', by: [1, 0] }] });
    const edited = read(house).replace('to: [-10, 6], outer', 'to: [-10, 6.5], outer');
    writeFileSync(house, edited);
    const r = await adoptAlt(house, 'wide');
    expect(r.mode).toBe('conflict'); expect(r.written).toBe(false);
    expect((await showAlts(house, ['wide'])).conflicts[0]!.elements.map((e) => e.key)).toContain('c2/walls/c2-e');
    expect(read(house)).toBe(edited);
  });

  test('a clash of ids is named and the later design is not drawn', async () => {
    const house = tmp();
    await designs(house);
    // the house has meanwhile been given the id the design would give
    writeFileSync(house, read(house).replace('id: sofa', 'id: cottage-2-bench'));
    const r = await showAlts(house, ['one-bench', 'two-bench']);
    expect(r.clashes).toEqual([{ id: 'cottage-2-bench', between: ['the house', 'two-bench'] }]);
    expect(r.applied.map((x) => x.name)).toEqual(['one-bench']);
    expect((await adoptAlt(house, 'two-bench')).mode).toBe('conflict');

    // two buildings whose names give the same prefix
    const other = tmp();
    writeFileSync(other, read(other).replaceAll('Cottage 2', 'cottage 1'));
    await createAlt(other, 'a', { building: 'Cottage 1', ops: [bench('c1', [2, 2])] });
    await createAlt(other, 'b', { building: 'cottage 1', ops: [bench('c2', [-12, 4])] });
    const two = await showAlts(other, ['a', 'b']);
    expect(two.clashes).toEqual([{ id: 'cottage-1-bench', between: ['a', 'b'] }]);
    expect(two.applied.map((x) => x.name)).toEqual(['a']);
  });

  test('confirmed measurements and --expect guard adopting', async () => {
    const house = tmp();
    writeFileSync(house, read(house).replace('{id: c2-s, from: [-14, 2], to: [-10, 2], outer: true}', '{id: c2-s, from: [-14, 2], to: [-10, 2], outer: true, confirmed: [length]}'));
    // (an edit op would refuse this at once: a design given as a file is stopped when it is adopted)
    await createAlt(house, 'box', { building: 'Cottage 2', text: read(house).replace('from: [-10, 2], to: [-10, 6]', 'from: [-9, 2], to: [-9, 6]').replace('to: [-10, 2], outer', 'to: [-9, 2], outer').replace('from: [-10, 6], to', 'from: [-9, 6], to') });
    await expect(adoptAlt(house, 'box')).rejects.toThrow(/confirmed/);
    await expect(adoptAlt(house, 'box', true, { expect: 'nope' })).rejects.toThrow(/the house changed/);
    expect((await adoptAlt(house, 'box', true, { unlock: ['c2-s:length'] })).written).toBe(true);
  });

  test('a design that removes confirmed measurements says so, in words and in --json', async () => {
    const house = tmp();
    writeFileSync(house, read(house).replace('{id: c2-s, from: [-14, 2], to: [-10, 2], outer: true}', '{id: c2-s, from: [-14, 2], to: [-10, 2], outer: true, confirmed: [length, height]}'));
    await createAlt(house, 'gone', { building: 'Cottage 2', ops: [{ op: 'building.delete', building: 'Cottage 2', drop_refs: true }] });
    const dry = await adoptAlt(house, 'gone', false);
    expect(dry.removed).toMatchObject({ count: 2, list: [{ id: 'c2-s', kind: 'wall', quantities: ['length', 'height'] }] });
    const out: string[] = [], log = console.log;
    console.log = (s: string) => void out.push(s);
    try { expect(await runAlt(['adopt', house, 'gone'])).toBe(0); } finally { console.log = log; }
    expect(out.join('\n')).toMatch(/Removes 2 confirmed measurements: wall c2-s length and height\. They stay in cottage-2-before-\d{4}-\d\d-\d\d/);
  });

  test('editing a shown house is kept in the design, and only its building', async () => {
    const house = tmp();
    await createAlt(house, 'copy', { building: 'Cottage 2' });
    const now = read(house), shown = (await showAlts(house, ['copy'])).text;
    const edited = shown.replace('to: [-10, 6], outer', 'to: [-10, 6.5], outer').replace('at: [2, 2]', 'at: [5, 5]');
    const { design: kept, outside } = designOf(await loadAlt(house, 'copy'), now, edited, shown);
    const r = composeDesigns(now, [{ alt: kept, text: altText(kept) }]);
    expect(r.text).toContain('6.5');
    expect(r.text).toContain('at: [2, 2]');
    expect(outside.join(' ')).toContain('floor main');   // the sofa was moved too: said, not dropped silently
    expect(designOf(await loadAlt(house, 'copy'), now, shown.replace('to: [-10, 6], outer', 'to: [-10, 6.5], outer'), shown).outside).toEqual([]);
  });

  test('a design takes its own, referenced and newly added definitions, not another design\'s', async () => {
    const house = tmp();
    const now = read(house);
    const mat = (id: string) => ({ op: 'material.add', id, color: '#112233' });
    await createAlt(house, 'one', { building: 'Cottage 1', ops: [mat('paint_one')] });
    await createAlt(house, 'two', { building: 'Cottage 2' });
    const shown = (await showAlts(house, ['one', 'two'])).text;
    const two = await loadAlt(house, 'two');
    const moved = shown.replace('to: [-10, 6], outer', 'to: [-10, 6.5], outer');
    const kept = designOf(two, now, moved, shown, { others: ['Cottage 1'] });
    expect(kept.outside).toEqual([]);
    expect(altText(kept.design)).not.toContain('paint_one');          // came from the other shown design
    // using it brings it along
    const painted = moved.replace('floor: concrete}\n  - id: roof', 'floor: paint_one}\n  - id: roof');
    expect(painted).not.toBe(moved);
    expect(altText(designOf(two, now, painted, shown, { others: ['Cottage 1'] }).design)).toContain('paint_one:');
    // an existing definition changed, or anything else outside the building, is reported
    const outside = (edited: string) => designOf(two, now, edited, shown, { others: ['Cottage 1'] }).outside.join(' ');
    expect(outside(shown.replace('name: Living room', 'name: Lounge'))).toContain('floor main');
    expect(outside(shown.replace('house: Two cottages', 'house: Other'))).toContain('house');
    expect(outside(shown.replace('#112233', '#445566'))).toContain('materials');
  });

  test('command line: create, list --building, show', async () => {
    const house = tmp(), out: string[] = [], err: string[] = [];
    const log = console.log, error = console.error, write = process.stdout.write;
    console.log = (s: string) => void out.push(s); console.error = (s: string) => void err.push(s);
    process.stdout.write = ((s: string) => (out.push(s), true)) as typeof process.stdout.write;
    try {
      expect(await runAlt(['create', house, 'box', '--building', 'Cottage 1', '--box', '6x4', '--height', '2.5'])).toBe(0);
      expect(await runAlt(['create', house, 'tpl', '--building', 'Cottage 2', '--template', 'cottage', '--width', '6', '--depth', '6'])).toBe(0);
      out.length = 0;
      expect(await runAlt(['list', house, '--building', 'Cottage 2'])).toBe(0);
      expect(out.join('\n')).toContain('design of Cottage 2');
      expect(out.join('\n')).not.toContain('box');
      out.length = 0;
      expect(await runAlt(['show', house, 'box', 'tpl'])).toBe(0);
      expect(parse(out.join('')).floors.length).toBeGreaterThan(3);
      expect(await runAlt(['create', house, 'x', '--building', 'Cottage 1', '--box', '6'])).toBe(2);
      expect(await runAlt(['show', house, 'box', 'box'])).toBe(3);
    } finally { console.log = log; console.error = error; process.stdout.write = write; }
  }, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)

  test('show --preview draws the plan of the combined house (2D, no Chrome)', async () => {
    const house = tmp(), png = join(house, '..', 'plan.png'), log = console.log;
    await createAlt(house, 'box', { building: 'Cottage 1', box: [6, 4] });
    console.log = () => {};
    try { expect(await runAlt(['show', house, 'box', '--preview', png])).toBe(0); } finally { console.log = log; }
    expect(readFileSync(png).subarray(1, 4).toString()).toBe('PNG');
    expect(read(house)).toBe(read(FIXTURE));
  }, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)
});

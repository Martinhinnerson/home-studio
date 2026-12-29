// #855: look-only alternatives (core/look.ts), and one behaviour for the three kinds (core/adopt.ts, cli/alt.ts): made,
// shown on the house as it is now, edited, copied and chosen, with what cannot be put there named and nothing forced.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { stageCommands } from '../src/app/commands.ts';
import { handleAlternatives } from '../src/app/alternatives-api.ts';
import { altHouseText } from '../src/app/renovation-logic.ts';
import { adoptAlt, compareCli, createAlt, duplicateAltFile, editAltFile, listAlts, loadAlt, renameAlt, showAlts } from '../src/cli/alt.ts';
import { copyAlt, duplicateAlt, editCheck, keepEdited, kindOf, newAlt, newLook, openToEdit, outsideKind, planAdoption, takeOnto } from '../src/core/adopt.ts';
import { parseAlt, stringifyAlt, type Alternative } from '../src/core/alternatives.ts';
import { designText, outsideShown } from '../src/core/designs.ts';
import { HouseDocument } from '../src/core/document.ts';
import { applyLook, withIds } from '../src/core/look.ts';
import { revisionOf } from '../src/core/sha256.ts';

const HOUSE = `# mine
house: T
site: {grade: 0, outdoor: [{id: tree, type: tree, at: [9, 9]}]}
materials:
  sage: {color: "#aabbaa"}
floors:
  - id: main
    z: 0
    walls:
      - {id: w-s, from: [0, 0], to: [6, 0], confirmed: [length], openings: [{id: d1, type: door, offset: 1, width: 0.9}]}
      - {id: w-e, from: [6, 0], to: [6, 4]}   # east
      - {id: w-n, from: [6, 4], to: [0, 4], finish: {s: "#ffffff"}}
      - {id: w-w, from: [0, 4], to: [0, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]], area: studio_area}
    furniture:
      - {id: sofa, type: sofa, name: Sofa, at: [3, 2], size: [2, 0.9, 0.8], fabric: "#333333", entity: binary_sensor.sofa}
      - {id: table, type: table, name: Table, at: [1, 1], size: [1, 0.6, 0.7], confirmed: [size]}
      - {type: chair, name: Chair, at: [1, 3]}
      - {type: chair, name: Chair, at: [2, 3]}
  - {id: shed, building: Shed, z: 0, height: 2.4, walls: [{id: s1, from: [10, 0], to: [13, 0], outer: true}, {id: s2, from: [13, 0], to: [13, 3], outer: true}, {id: s3, from: [13, 3], to: [10, 3], outer: true}, {id: s4, from: [10, 3], to: [10, 0], outer: true}]}
`;
const stage = (text: string, ...ops: object[]) => stageCommands(text, ops as never).document.toString();
const paint = (t: string) => t.replace('to: [6, 4]}   # east', 'to: [6, 4], finish: {w: "#884422"}}   # east').replace('s: "#ffffff"', 's: sage').replace('area: studio_area', 'area: studio_area, floor: tiles_white');
const swap = { op: 'item.replace', id: 'sofa', type: 'armchair', size: [0.9, 0.9, 0.8] };
const STYLED = stage(paint(HOUSE), swap);
const none = () => false;
const look = (edited = STYLED, house = HOUSE) => newLook('Warm', house, none, edited);
const main = (t: string) => parse(t).floors.find((f: any) => f.id === 'main');
const wall = (t: string, id: string) => main(t).walls.find((w: any) => w.id === id);
const piece = (t: string, id: string) => main(t).furniture.find((w: any) => w.id === id);

describe('a look', () => {
  test('three colours and another sofa; the wall is moved in the house; shown: the wall moved and the look is kept; chosen', () => {
    const a = parseAlt(stringifyAlt(look()));
    expect(kindOf(a)).toBe('look');
    expect(a.text).toBeUndefined();
    expect(a.look!.map((c) => c.id).sort()).toEqual(['main/furniture/sofa', 'main/rooms/studio', 'main/walls/w-e', 'main/walls/w-n']);
    expect(JSON.stringify(a.look)).not.toMatch(/"(from|to|at|rects|entity|confirmed|area)"/);

    const moved = HOUSE.replace('from: [6, 0], to: [6, 4]}', 'from: [7, 0], to: [7, 4]}').replace('from: [6, 4], to: [0, 4]', 'from: [7, 4], to: [0, 4]').replace('at: [3, 2]', 'at: [4, 2]');
    const m = takeOnto(a, altHouseText(a), moved);
    expect([m.mode, m.conflicts, m.left]).toEqual(['rebased', [], undefined]);
    expect(wall(m.text!, 'w-e')).toEqual({ id: 'w-e', from: [7, 0], to: [7, 4], finish: { w: '#884422' } });
    expect(wall(m.text!, 'w-n').finish).toEqual({ s: 'sage' });
    expect(main(m.text!).rooms[0]).toEqual({ key: 'studio', name: 'Studio', rects: [[0, 0, 6, 4]], area: 'studio_area', floor: 'tiles_white' });
    expect(piece(m.text!, 'sofa')).toEqual({ id: 'sofa', type: 'armchair', name: 'Sofa', at: [4, 2], size: [0.9, 0.9, 0.8], entity: 'binary_sensor.sofa' });
    expect(m.text).toContain('# mine');
    expect(m.text).toContain('# east');
    const plan = planAdoption(a, altHouseText(a), moved);
    expect([plan.outcome, plan.text]).toEqual(['ready', m.text]);
    expect(planAdoption(a, altHouseText(a), plan.text!).outcome).toBe('same');
  });

  test('its own house, copied and renamed', () => {
    expect(parse(altHouseText(look()))).toEqual(parse(withIds(STYLED)));
    const b = duplicateAlt(look(), 'Warm 2', none);
    expect([b.look, b.title, kindOf(b)]).toEqual([look().look, 'Warm 2', 'look']);
    expect(newLook('Empty', HOUSE, none).look).toEqual([]);
    expect(takeOnto(newLook('Empty', HOUSE, none), HOUSE, HOUSE).text).toBe(HOUSE);
  });

  test('what has nothing to go on is named and the rest is applied', () => {
    const gone = stage(HOUSE, { op: 'item.delete', id: 'sofa', drop_refs: true });
    const r = applyLook(look(), gone);
    expect(r.left).toEqual([{ id: 'main/furniture/sofa', name: 'Sofa', why: 'gone' }]);
    expect(wall(r.text, 'w-e').finish).toEqual({ w: '#884422' });
    // only painted: paint for a sofa is not put on the bed that took its place
    const painted = look(HOUSE.replace('#333333', '#990000'));
    expect(painted.look).toEqual([{ id: 'main/furniture/sofa', name: 'Sofa', of: 'sofa', set: { fabric: '#990000' } }]);
    expect(applyLook(painted, HOUSE.replace('type: sofa, name: Sofa', 'type: bed, name: Sofa')).left.map((l) => l.why)).toEqual(['other']);
  });

  test('never a measurement, a confirmed value or a Home Assistant link, also from a file written by hand', () => {
    for (const [edited, what] of [
      [HOUSE.replace('to: [6, 0], confirmed', 'to: [7, 0], confirmed'), 'to'], [HOUSE.replace('at: [3, 2]', 'at: [3, 1]'), 'at'], [HOUSE.replace('size: [2, 0.9, 0.8]', 'size: [2.4, 0.9, 0.8]'), 'size'],
      [HOUSE.replace('binary_sensor.sofa', 'binary_sensor.other'), 'entity'], [HOUSE.replace(', confirmed: [length]', ''), 'confirmed'], [HOUSE.replace('width: 0.9', 'width: 1'), 'width'], [HOUSE.replace('grade: 0', 'grade: 1'), 'grade'],
    ] as const) expect(() => look(edited)).toThrow(new RegExp(`: ${what}`));
    expect(() => look(stage(HOUSE, { op: 'item.delete', id: 'sofa', drop_refs: true }))).toThrow(/sofa: remove/);       // it has a link
    const hand = (c: object): Alternative => ({ ...newLook('x', HOUSE, none), look: [c as never] });
    for (const c of [{ id: 'main/walls/w-e', set: { from: [9, 9] } }, { id: 'main/furniture/sofa', set: { entity: 'light.x' } }, { id: 'main/furniture/sofa', piece: { type: 'bed', entity: 'light.x' } }, { id: 'main/furniture/sofa', set: { size: [1, 1, 1] } }, { id: 'main/floor', set: { height: 3 } }]) {
      const r = applyLook(hand(c), HOUSE);
      expect([r.text, r.left.map((l) => l.why)]).toEqual([HOUSE, ['not-look']]);
    }
    // a confirmed size stays, the colours beside it are applied
    const table = hand({ id: 'main/furniture/table', piece: { type: 'round_table', size: [1.4, 1.4, 0.7] } });
    table.look!.push({ id: 'main/walls/w-e', set: { 'finish.w': 'sage' } });
    const r = applyLook(table, HOUSE);
    expect(r.left).toEqual([{ id: 'main/furniture/table', name: 'table', why: 'confirmed' }]);
    expect([piece(r.text, 'table').type, wall(r.text, 'w-e').finish]).toEqual(['table', { w: 'sage' }]);
    expect(() => parseAlt(stringifyAlt({ ...look(), building: 'Shed' }))).toThrow(/no building/);
    expect(() => parseAlt(stringifyAlt(hand({ set: {} })))).toThrow(/the id of its thing/);
  });

  test('pieces and materials of its own; one left out; things without ids keep what they are called', () => {
    const empty = newLook('Warm', HOUSE, none), { text } = openToEdit(empty, HOUSE, HOUSE);
    const more = stage(text, { op: 'material.add', id: 'rust', color: '#aa4411' }, { op: 'item.delete', id: 'main:chair:chair' }, { op: 'item.set', id: 'main:chair:chair-2', material: 'rust' }, { op: 'item.add', floor: 'main', type: 'rug', name: 'Rug', at: [3, 2], size: [2, 1.4] });
    expect(outsideKind(empty, HOUSE, text, text, more)).toEqual([]);
    const a = keepEdited(empty, HOUSE, HOUSE, text, more);
    expect(a.look!.map((c) => [c.id.split('/').slice(0, 2).join('/'), c.add ? 'add' : c.remove ? 'remove' : 'set']).sort()).toEqual([['main/furniture', 'add'], ['main/furniture', 'remove'], ['main/furniture', 'set'], ['materials/rust', 'add']]);
    const r = applyLook(a, HOUSE.replace('house: T', 'house: U'));
    expect([r.left, parse(r.text).materials.rust, main(r.text).furniture.find((x: any) => x.type === 'rug').at]).toEqual([[], { color: '#aa4411' }, [3, 2]]);
    const chairs = main(r.text).furniture.filter((x: any) => x.type === 'chair');
    expect(chairs).toHaveLength(1);
    expect(chairs[0]).toMatchObject({ material: 'rust', id: 'main:chair:chair-2' });
    expect(applyLook(a, r.text).text).toBe(r.text);                    // once more changes nothing
    // the house has its own rust by now: that one counts, and it is said
    expect(applyLook(a, HOUSE.replace('  sage: {', '  rust: {color: "#000000"}\n  sage: {')).left).toEqual([{ id: 'materials/rust', name: 'rust', why: 'taken' }]);
  });
});

test('walls and pieces without ids: found when the wall is moved, and when an edit gives it an id', () => {
  const bare = HOUSE.replace(/\{id: w-[a-z], /g, '{').replace(/\{id: (sofa|table), /g, '{'), empty = newLook('Warm', bare, none), { text } = openToEdit(empty, bare, bare);
  const a = keepEdited(empty, bare, bare, text, stage(text, { op: 'wall.set', wall: 'main.walls[1]', finish: { w: '#884422' } }, { ...swap, id: 'main:sofa:sofa' }));
  expect(a.look).toHaveLength(2);
  const moved = bare.replace('from: [6, 0], to: [6, 4]}', 'from: [7, 0], to: [7, 4]}');
  for (const house of [moved, moved.replace('{from: [7, 0]', '{id: w-abc, from: [7, 0]')]) {
    const r = applyLook(a, house);
    expect(r.left).toEqual([]);
    expect(main(r.text).walls[1]).toMatchObject({ from: [7, 0], finish: { w: '#884422' } });
    expect(main(r.text).furniture[0]).toMatchObject({ id: 'main:sofa:sofa', type: 'armchair' });
  }
});

describe('edited', () => {
  const edit = (a: Alternative, house: string, change: (t: string) => string) => {
    const own = altHouseText(a), { text, left } = openToEdit(a, own, house), after = change(text);
    return { outside: outsideKind(a, house, text, text, after), shown: text, left, next: () => keepEdited(a, own, house, text, after, left) };
  };
  test('a look, on a house that changed: what could not be shown and what the house has the same now stay in it', () => {
    const house = stage(HOUSE, { op: 'item.delete', id: 'sofa', drop_refs: true }).replace('s: "#ffffff"', 's: sage').replace('grade: 0', 'grade: 0.1');
    const e = edit(look(), house, (t) => t.replace('#884422', '#112233'));
    expect([e.outside, e.left.map((l) => l.why)]).toEqual([[], ['gone']]);
    const b = parseAlt(stringifyAlt(e.next()));
    expect([b.base.text, b.base.revision]).toEqual([withIds(house), revisionOf(withIds(house))]);
    expect(applyLook(b, house).left.map((l) => l.id)).toEqual(['main/furniture/sofa']);
    const back = applyLook(b, HOUSE);                                        // the sofa and the white wall are back in the house
    expect([back.left, piece(back.text, 'sofa').type, wall(back.text, 'w-n').finish, wall(back.text, 'w-e').finish]).toEqual([[], 'armchair', { s: 'sage' }, { w: '#112233' }]);
    // a colour put back to the house's is no part of the look any more
    const less = edit(look(), HOUSE, (t) => t.replace(', finish: {w: "#884422"}', '')).next();
    expect(less.look!.map((c) => c.id)).not.toContain('main/walls/w-e');
  });
  test('a step a look cannot keep is told; a piece swapped back may bring its size', () => {
    expect(edit(look(), HOUSE, (t) => t.replace('from: [6, 0]', 'from: [6.5, 0]')).outside).toEqual(['main/walls/w-e: from']);
    const armchair = applyLook(look(), HOUSE).text, sofa = stage(armchair, { op: 'item.replace', id: 'sofa', type: 'sofa', size: [2.5, 1, 0.8] });
    expect(outsideKind(look(), HOUSE, armchair, armchair, sofa)).toEqual([]);
    expect(outsideKind(look(), HOUSE, armchair, sofa, sofa.replace('2.5, 1, 0.8', '2.6, 1, 0.8'))).toEqual([]);       // already told as its size
    expect(outsideKind(look(), HOUSE, armchair, armchair, armchair.replace('at: [1, 1]', 'at: [1, 2]'))).toEqual(['main/furniture/table: at']);
  });
  test('the whole house and one building, the same way', () => {
    const whole = newAlt('Whole', HOUSE, none);
    expect(edit(whole, HOUSE, (t) => t.replace('at: [1, 1]', 'at: [1, 2]')).next().text).toContain('at: [1, 2]');
    expect(openToEdit(copyAlt('Copy', HOUSE, none), HOUSE, HOUSE.replace('house: T', 'house: U')).text).toBe(HOUSE);
    const shed: Alternative = { name: 'shed-1', building: 'Shed', created: '2026-01-01', base: { revision: revisionOf(HOUSE), text: HOUSE } };
    const house = HOUSE.replace('at: [3, 2]', 'at: [4, 2]'), e = edit(shed, house, (t) => t.replace('height: 2.4', 'height: 2.6'));
    expect([e.outside, e.shown]).toEqual([[], house]);
    const next = e.next();
    expect([next.building, next.base.text, parse(next.text!).floors[1].height]).toEqual(['Shed', house, 2.6]);
    expect(edit(shed, house, (t) => t.replace('house: T', 'house: U')).outside).toHaveLength(1);
    expect(edit(shed, house, (t) => t).next()).toBe(shed);
  });
});

describe('files, the command line and the dev server', () => {
  const dir = mkdtempSync(join(tmpdir(), 'alt-look-')), house = join(dir, 'house.yaml'), alts = join(dir, 'house.alts');
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const file = (n: string) => readFileSync(join(alts, `${n}.yaml`), 'utf8');
  test('every kind in one list; old files unchanged until they are edited', async () => {
    writeFileSync(house, stage(HOUSE, swap).replace('type: armchair', 'type: sofa'));
    const start = HOUSE;
    writeFileSync(house, start);
    await createAlt(house, 'whole', { ops: [{ op: 'move', id: 'table', at: [2, 1] }] });
    await createAlt(house, 'shed-1', { building: 'Shed' });
    const now = readFileSync(house, 'utf8');
    for (const a of [copyAlt('copy', now, none), { name: 'snap', created: '2025-01-01', base: { revision: revisionOf(now), text: now }, text: now.replace('house: T', 'house: S') }] as Alternative[]) writeFileSync(join(alts, `${a.name}.yaml`), stringifyAlt(a));
    const before = Object.fromEntries(readdirSync(alts).map((f) => [f, readFileSync(join(alts, f), 'utf8')]));
    const made = await createAlt(house, 'warm', { look: true, ops: [{ op: 'wall.set', wall: 'w-e', finish: { w: '#884422' } }, swap] });
    expect(made).toMatchObject({ kind: 'look', look: 2 });
    expect((await listAlts(house)).alternatives.map((a) => [a.name, a.kind])).toEqual([['copy', 'house'], ['shed-1', 'building'], ['snap', 'house'], ['warm', 'look'], ['whole', 'house']]);
    for (const n of ['copy', 'shed-1', 'snap', 'warm', 'whole']) { expect((await showAlts(house, [n])).text).toContain('floors:'); await compareCli(house, [n]); await adoptAlt(house, n, false); }
    for (const [f, text] of Object.entries(before)) expect(readFileSync(join(alts, f), 'utf8')).toBe(text);
    await expect(createAlt(house, 'no', { look: true, ops: [{ op: 'move', id: 'table', at: [2, 1] }] })).rejects.toThrow(/table: at/);
  });
  test('edit, rename, duplicate and adopt', async () => {
    await editAltFile(house, 'whole', { ops: [{ op: 'move', id: 'table', at: [2, 2] }] });
    expect(piece((await loadAlt(house, 'whole')).text!, 'table').at).toEqual([2, 2]);
    await editAltFile(house, 'warm', { ops: [{ op: 'wall.set', wall: 'w-n', finish: { s: 'sage' } }] });
    expect((await loadAlt(house, 'warm')).look).toHaveLength(3);
    await expect(editAltFile(house, 'warm', { ops: [{ op: 'move', id: 'table', at: [2, 2] }] })).rejects.toThrow(/colours, materials/);
    await expect(editAltFile(house, 'shed-1', { ops: [{ op: 'move', id: 'table', at: [2, 2] }] })).rejects.toThrow(/only that building/);
    await renameAlt(house, 'warm', 'Warm style');
    expect((await duplicateAltFile(house, 'warm', 'Warm two')).name).toBe('warm-two');
    writeFileSync(house, readFileSync(house, 'utf8').replace('from: [6, 0], to: [6, 4]}', 'from: [6.5, 0], to: [6.5, 4]}'));
    const r = await adoptAlt(house, 'warm-two');
    expect([r.written, r.left]).toEqual([true, undefined]);
    const out = readFileSync(house, 'utf8');
    expect(wall(out, 'w-e')).toMatchObject({ from: [6.5, 0], finish: { w: '#884422' } });
    expect(piece(out, 'sofa')).toMatchObject({ type: 'armchair', entity: 'binary_sensor.sofa' });
    expect(kindOf(await loadAlt(house, r.original!))).toBe('house');
  });
  test('the dev server keeps a look a look', async () => {
    const call = (method: string, path: string, body: object) => handleAlternatives(new Request(`http://localhost:1/api/alternatives${path}?house=x`, { method, headers: { origin: 'http://localhost:1', host: 'localhost:1', 'content-type': 'application/json' }, body: JSON.stringify(body) }), { requestIP: () => ({ address: '127.0.0.1' }) } as never, dir);
    const a = { ...look(), name: 'served' };
    expect((await call('POST', '', { yaml: stringifyAlt(a) })).status).toBe(200);
    const seen = revisionOf(file('served'));
    expect((await call('PUT', '/served', { seen, yaml: stringifyAlt({ ...newAlt('served', HOUSE, none) }) })).status).toBe(400);
    const r = await (await call('POST', '/served/adopt', { seen, text: HOUSE })).json() as any;
    expect(piece(r.text, 'sofa').type).toBe('armchair');
  });
});

describe('the check of each edit, with the house read once', () => {
  test('a look: a session of steps, told the same from what is read already as from the texts', () => {
    const empty = newLook('Warm', HOUSE, none), { text } = openToEdit(empty, HOUSE, HOUSE), check = editCheck(empty, HOUSE, text);
    const armchair = stage(text, swap), other = stage(armchair, { op: 'item.replace', id: 'sofa', type: 'sofa', size: [2.5, 1, 0.8] });
    const steps: [string, string, string[]][] = [
      [text, paint(text), []], [text, text.replace('from: [6, 0]', 'from: [6.5, 0]'), ['main/walls/w-e: from']],
      [text, armchair, []], [armchair, other, []],                          // another sofa: its size came with it
      [other, other.replace('2.5, 1, 0.8', '2.6, 1, 0.8'), []], [other, other.replace('at: [1, 1]', 'at: [1, 2]'), ['main/furniture/table: at']],
      [armchair, armchair.replace('house: T', 'house: U'), ['top/house: change']],      // undone meanwhile: another state before
    ];
    for (const [before, after, not] of steps) {
      expect(check(before, after, HouseDocument.parse(after).raw())).toEqual(not);
      expect(outsideKind(empty, HOUSE, text, before, after)).toEqual(not);
    }
  });
  test('a building: allows and refuses exactly what designs.ts does', () => {
    const house = HOUSE.replace('  - {id: shed,', '  - {id: up, z: 3, furniture: [{id: shed-bench, type: bench, at: [1, 1]}]}\n  - {id: shed,');
    const shed: Alternative = { name: 'shed-1', building: 'Shed', created: '2026-01-01', base: { revision: revisionOf(house), text: house } }, check = editCheck(shed, house, house);
    const add = (id: string) => (t: string) => t.replace('height: 2.4, walls', `height: 2.4, furniture: [{id: ${id}, type: bench, at: [11, 1]}], walls`);
    const edits: [(t: string) => string, boolean][] = [
      [(t) => t.replace('height: 2.4', 'height: 2.6'), true], [(t) => t.replace('to: [13, 0], outer', 'to: [13, 0], material: sage, outer'), true],
      [add('sofa'), true], [add('stool'), true], [add('bench'), false], [add('shed-bench'), false],       // shed-bench stands in the house
      [(t) => add('stool')(t).replace('  sage: {', '  rust: {color: "#aa4411"}\n  sage: {'), true],
      [(t) => t.replace('  sage: {', '  rust: {color: "#aa4411"}\n  sage: {'), false],                     // a material alone: no building holds it
      [(t) => t.replace('height: 2.4', 'height: 2.6').replace('#aabbaa', '#aabbab'), false], [(t) => t.replace('height: 2.4', 'height: 2.6').replace('grade: 0', 'grade: 1'), false],
      [(t) => t.replace('at: [1, 1]', 'at: [1, 2]'), false], [(t) => t.replace(/ {2}- \{id: shed,.*\n/, ''), true], [(t) => t.replace('building: Shed', 'building: Hut'), false],
      [(t) => t.replace('site: {grade: 0,', 'site: {grade: 0, roofs: [{name: s, floor: shed, type: flat}],'), false],     // roofs stand on the roof level
    ];
    for (const [change, fine] of edits) {
      const after = change(house), exact = outsideShown(house, designText(house, after, 'Shed'), ['Shed']);
      expect(after).not.toBe(house);
      expect(check(house, after, HouseDocument.parse(after).raw())).toEqual(exact);
      expect([after, exact.length === 0]).toEqual([after, fine]);
    }
    // roofs: its own, another building's, and one more
    const two = readFileSync(join(import.meta.dir, 'fixtures/buildings/two-cottages.yaml'), 'utf8'), one: Alternative = { ...shed, building: 'Cottage 1', base: { revision: revisionOf(two), text: two } }, roof = editCheck(one, two, two);
    for (const [after, fine] of [[two.replace('rect: [0, 0, 5, 4], eave: 2.4, pitch: 30', 'rect: [0, 0, 5, 4], eave: 2.4, pitch: 35'), true], [two.replace('pitch: 12', 'pitch: 14'), false],
      [two.replace('      - {name: Cottage 2 roof', '      - {name: Porch, floor: c1, type: flat, rect: [0, 4, 5, 5], eave: 2.4}\n      - {name: Cottage 2 roof'), true]] as const) {
      const exact = outsideShown(two, designText(two, after, 'Cottage 1'), ['Cottage 1']);
      expect(after).not.toBe(two);
      expect(roof(two, after, HouseDocument.parse(after).raw())).toEqual(exact);
      expect(exact.length === 0).toBe(fine);
    }
  });
});

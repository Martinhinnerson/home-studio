// #362: confirmed vs guessed measurements: the format, the guard on edit batches, the marking ops, the report,
// guided measurement and the agent-facing output.
import { describe, expect, test, setDefaultTimeout } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { applyCommands, CommandError, stageCommands } from '../src/app/commands.ts';
import { assertCertainty, certaintyReport, CertaintyError, markedElements, takeGrantedUnlocks } from '../src/core/certainty.ts';
import { appendEntries, applyOps, loadSession, makeMeasurement, plan, rankTargets, resolveTarget } from '../src/core/measure.ts';
import { markOpsOf, type Suggestion } from '../src/core/capture-suggest.ts';
import { runInspect } from '../src/cli/inspect.ts';
import { runQuery } from '../src/cli/query.ts';
import { planHouse } from '../src/core/templates.ts';

setDefaultTimeout(120_000);   // heavy under the parallel landing run (#760); a test's own limit still wins

const HOUSE = `house: T
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {id: south, from: [0, 0], to: [6, 0], confirmed: [length], openings: [{id: win1, type: window, offset: 1, width: 1.2, confirmed: [width, offset]}]}  # measured
      - {id: east, from: [6, 0], to: [6, 4], guessed: all}
      - {id: north, from: [6, 4], to: [0, 4]}
      - {id: west, from: [0, 4], to: [0, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]]}
    furniture:
      - {id: cabinet, type: box, name: Cabinet, at: [3, 2], size: [1, 0.6, 0.8], confirmed: [size], guessed: [position]}
      - {id: shelf, type: box, name: Shelf, at: [1, 3], size: [0.8, 0.3, 1.8]}
`;
const stage = (cmds: any[], src = HOUSE) => stageCommands(src, cmds as any);
const refused = (cmds: any[], src = HOUSE): string => {
  try { stage(cmds, src); } catch (e) { expect(e).toBeInstanceOf(CommandError); return (e as Error).message; }
  throw new Error('expected a refusal');
};

describe('format', () => {
  test('round trip keeps marks and comments; normalize reads them', () => {
    const doc = HouseDocument.parse(HOUSE);
    expect(doc.toString()).toBe(HOUSE);
    expect(() => normalize(doc.raw())).not.toThrow();
    const south = markedElements(doc.raw()).find((e) => e.id === 'south')!;
    expect([...south.confirmed]).toEqual(['length']);
    const east = markedElements(doc.raw()).find((e) => e.id === 'east')!;
    expect([...east.guessed]).toEqual(['length', 'height', 'thickness', 'position', 'angle']);
  });
  test('names are checked per kind, never both, all alone', () => {
    const bad = (from: string, to: string) => () => normalize(HouseDocument.parse(HOUSE.replace(from, to)).raw());
    expect(bad('confirmed: [length], openings', 'confirmed: [lenght], openings')).toThrow(/'?"lenght"'? is not a wall quantity; use length, height, thickness, position, angle or all/);
    expect(bad('confirmed: [width, offset]', 'confirmed: [width, sill, length]')).toThrow(/"length" is not a opening quantity/);
    expect(bad('confirmed: [length], openings', 'confirmed: [length], guessed: [length], openings')).toThrow(/length cannot be both confirmed and guessed/);
    expect(bad('guessed: all', 'confirmed: all, guessed: [angle]')).toThrow(/angle cannot be both/);
    expect(bad('confirmed: [length], openings', 'confirmed: [length, length], openings')).toThrow(/listed twice/);
    expect(bad('confirmed: [size]', 'confirmed: [size, all]')).toThrow(/`all` on its own/);
    expect(bad('    height: 2.5\n', '    height: 2.5\n    confirmed: [height, z]\n')).not.toThrow();
  });
  test('existing fixtures: byte-identical round trip and no marks', () => {      // (the home styles' flat has one on purpose, #976)
    const files: string[] = [];
    const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/house.*\.ya?ml$|\.yaml$/.test(f) && !/measure|records/.test(f) && d !== 'test/fixtures/styles') files.push(p); } };
    walk('test/fixtures');
    let houses = 0;
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      let doc: HouseDocument;
      try { doc = HouseDocument.parse(text); normalize(doc.raw()); } catch { continue; }   // not a house file
      houses++;
      expect(doc.toString()).toBe(text);
      expect(markedElements(doc.raw()).some((e) => e.confirmed.size || e.guessed.size)).toBe(false);
      // a batch on an unmarked house says nothing about certainty
      const floor = doc.raw().floors?.[0]?.id;
      if (floor !== undefined) expect(JSON.stringify(stageCommands(text, [{ op: 'floor.set', floor, name: 'X' }] as any).changes)).not.toContain('certainty');
    }
    expect(houses).toBeGreaterThan(3);
  });
});

describe('guard', () => {
  test('a direct change to a confirmed wall length is refused, with id, quantity, old → new and how to go on', () => {
    const m = refused([{ op: 'wall.move-end', wall: 'south', end: 'to', at: [6.5, 0], detach: true }]);
    expect(m).toStartWith('Wall south length is confirmed (6.00 m); unlock to change');
    expect(m).toContain('south:length 6.00 m → 6.50 m');
    expect(m).toContain('edit --unlock south:length');
  });
  test('indirect: moving the end of a joined wall stretches the confirmed one', () => {
    expect(refused([{ op: 'wall.move-end', wall: 'east', end: 'from', at: [6.3, 0] }])).toContain('south:length 6.00 m → 6.30 m');
  });
  test('indirect: wall.move drags joined walls', () => {
    expect(refused([{ op: 'wall.move', wall: 'east', by: [0.4, 0] }])).toContain('south:length 6.00 m → 6.40 m');
    // moving the confirmed wall itself along north-south keeps its length and its opening's offset
    const r = stage([{ op: 'wall.move', wall: 'south', by: [0, -0.2] }]);
    expect(r.document.raw().floors[0].walls[0].from).toEqual([0, -0.2]);
  });
  test('indirect: group.move of a wall end shared with a confirmed wall', () => {
    expect(refused([{ op: 'group.move', refs: ['west'], by: [-0.5, 0] }])).toContain('south:length');
    expect(() => stage([{ op: 'group.move', refs: ['cabinet'], by: [0.5, 0] }])).not.toThrow();   // its position is only guessed
    // moving south's `from` end keeps its window in place in the plan, so the window's offset changes too
    expect(refused([{ op: 'group.move', refs: ['west'], by: [-0.5, 0] }, { op: 'unlock', quantities: ['south:length'] }])).toContain('win1:offset 1.00 m → 1.50 m');
    expect(() => stage([{ op: 'group.move', refs: ['west'], by: [-0.5, 0] }, { op: 'unlock', quantities: ['south:length', 'win1:offset'] }])).not.toThrow();
  });
  test('confirmed opening offset survives a wall move, but not an opening.move', () => {
    expect(() => stage([{ op: 'wall.move', wall: 'south', by: [0, 0.1] }])).not.toThrow();
    expect(refused([{ op: 'opening.move', opening: 'win1', by: 0.3 }])).toContain('win1:offset 1.00 m → 1.30 m');
    expect(refused([{ op: 'opening.set', opening: 'win1', width: 1.4 }])).toContain('Opening win1 width is confirmed (1.20 m)');
  });
  test('guessed and unmarked quantities change freely', () => {
    expect(() => stage([{ op: 'wall.set', wall: 'east', thickness: 0.3 }, { op: 'move', id: 'cabinet', at: [3.5, 2] }, { op: 'item.set', id: 'shelf', size: [1, 0.3, 1.8] }])).not.toThrow();
  });
  test('a confirmed item size and a confirmed floor height through a default', () => {
    expect(refused([{ op: 'item.set', id: 'cabinet', size: [1.2, 0.6, 0.8] }])).toContain('Item cabinet size is confirmed ([1, 0.6, 0.8])');
    const src = HOUSE.replace('    height: 2.5\n', '    height: 2.5\n    confirmed: [height]\n');
    expect(refused([{ op: 'floor.set', floor: 'ground', height: 2.7 }], src)).toContain('Floor ground height is confirmed (2.50 m)');
  });
  test('a confirmed room size: reshaping it is refused (and so is any wall move that drags its outline)', () => {
    const src = HOUSE.replace("rects: [[0, 0, 6, 4]]}", "rects: [[0, 0, 6, 4]], confirmed: [size]}");
    expect(refused([{ op: 'room.reshape', room: 'studio', rect: [0, 0, 6, 4.5] }], src)).toMatch(/Room \S+ size is confirmed \(6.00 × 4.00 m\)/);
    expect(() => stage([{ op: 'room.reshape', room: 'studio', rect: [0, 0, 6, 4.5] }])).not.toThrow();
    expect(() => stage([{ op: 'confirm', id: 'ground/studio', quantities: ['area'] }], src)).not.toThrow();
  });
  test('unlock without reconfirm allows the change and drops the mark; with reconfirm it stays confirmed', () => {
    const a = stage([{ op: 'wall.move-end', wall: 'south', end: 'to', at: [6.5, 0], detach: true }, { op: 'unlock', quantities: ['south:length'] }]);
    const w = a.document.raw().floors[0].walls[0];
    expect(w.to).toEqual([6.5, 0]);
    expect(w.confirmed).toBeUndefined();
    expect(a.changes.find((c: any) => c.op === 'certainty')).toMatchObject({ unlocked: [{ id: 'south', quantity: 'length', from: '6.00 m', to: '6.50 m', now: 'unmarked' }] });
    const b = stage([{ op: 'unlock', quantities: ['south:all'], reconfirm: true }, { op: 'wall.move-end', wall: 'south', end: 'to', at: [6.5, 0], detach: true }]);
    expect(b.document.raw().floors[0].walls[0].confirmed).toEqual(['length']);
    expect(b.document.toString()).toContain('# measured');
  });
  test('unlock checks its references', () => {
    expect(refused([{ op: 'unlock', quantities: ['nope:length'] }])).toContain("'nope' is no wall");
    expect(refused([{ op: 'unlock', quantities: ['south:width'] }])).toContain('width is not a wall quantity');
    expect(refused([{ op: 'unlock', quantities: ['south'] }])).toContain('is not "<id>:<quantity>"');
  });
  test('deleting an element with confirmed quantities is allowed and reported', () => {
    const r = stage([{ op: 'item.delete', id: 'cabinet' }]);
    expect(r.changes.find((c: any) => c.op === 'certainty')).toMatchObject({ deleted: [{ id: 'cabinet', kind: 'item', confirmed: ['size'] }] });
  });
  test('copies are unmarked', () => {
    const a = stage([{ op: 'item.copy', id: 'cabinet', by: [0, -1] }]);
    const items = a.document.raw().floors[0].furniture;
    expect(items[2].confirmed).toBeUndefined();
    expect(items[2].guessed).toBeUndefined();
    const src = HOUSE.replace("rooms:\n      - {key: studio", "rooms:\n      - {key: studio").replace('  - id: ground', '  - id: ground') + '  - id: upper\n    z: 3\n    walls: []\n    rooms: []\n';
    const b = stage([{ op: 'group.copy', refs: ['south', 'cabinet'], floor: 'upper' }], src);
    const up = b.document.raw().floors[1];
    expect(up.walls[0].confirmed).toBeUndefined();
    expect(up.walls[0].openings[0].confirmed).toBeUndefined();
    expect(up.furniture[0].confirmed).toBeUndefined();
  });
  test('an outer guard (the editor\'s direct doc.set paths) sees the same change and the batch\'s unlocks', () => {
    const doc = HouseDocument.parse(HOUSE);
    const before = doc.raw();
    doc.set(['floors', 0, 'walls', 0, 'to'], [7, 0]);
    expect(() => assertCertainty(before, doc.raw())).toThrow(CertaintyError);
    const d2 = HouseDocument.parse(HOUSE), b2 = d2.raw();
    applyCommands(d2, [{ op: 'unlock', quantities: ['south:length'], reconfirm: true }, { op: 'wall.move-end', wall: 'south', end: 'to', at: [6.5, 0], detach: true }] as any);
    expect(() => assertCertainty(b2, d2.raw(), takeGrantedUnlocks(d2))).not.toThrow();
    expect(takeGrantedUnlocks(d2)).toEqual([]);
  });
});

describe('marking ops', () => {
  test('confirm gives a positional wall an id (expanding the short form), guess and unmark move marks', () => {
    const src = HOUSE.replace('      - {id: north, from: [6, 4], to: [0, 4]}', '      - [6, 4, 0, 4]');
    const a = stage([{ op: 'confirm', id: 'ground.walls[2]', quantities: ['length', 'thickness'] }], src);
    const w = a.document.raw().floors[0].walls[2];
    expect(w.from).toEqual([6, 4]);
    expect(typeof w.id).toBe('string');
    expect(w.confirmed).toEqual(['length', 'thickness']);
    const b = stage([{ op: 'guess', id: 'east', quantities: ['length'] }, { op: 'unmark', id: 'east', quantities: ['angle'] }, { op: 'confirm', id: 'east', quantities: ['height'] }]);
    const e = b.document.raw().floors[0].walls[1];
    expect(e.guessed).toEqual(['length', 'thickness', 'position']);
    expect(e.confirmed).toEqual(['height']);
    const c = stage([{ op: 'confirm', id: 'ground', quantities: 'all' }, { op: 'guess', id: 'shelf', quantities: ['size'] }]);
    expect(c.document.raw().floors[0].confirmed).toBe('all');
    expect(c.document.raw().floors[0].furniture[1].guessed).toEqual(['size']);
  });
  test('taking the mark off a confirmed quantity needs unlock', () => {
    expect(refused([{ op: 'unmark', id: 'south', quantities: ['length'] }])).toContain('Wall south length is confirmed; unlock to take its mark off');
    expect(refused([{ op: 'guess', id: 'win1', quantities: ['width'] }])).toContain('win1 width');
    const ok = stage([{ op: 'unmark', id: 'south', quantities: ['length'] }, { op: 'unlock', quantities: ['south:length'] }]);
    expect(ok.document.raw().floors[0].walls[0].confirmed).toBeUndefined();
  });
  test('bad names are refused', () => {
    expect(refused([{ op: 'confirm', id: 'south', quantities: ['width'] }])).toContain('"width" is not a wall quantity');
    expect(refused([{ op: 'confirm', id: 'ghost', quantities: ['length'] }])).toContain("'ghost' is no wall");
  });
});

describe('report and measurement', () => {
  test('certainty report counts per floor and lists what to measure', () => {
    const [g] = certaintyReport(HouseDocument.parse(HOUSE).raw());
    // walls 4×5, opening 4, floor 2, room 2, items 2×3 = 34; confirmed: south length, win1 width+offset, cabinet size = 4; guessed: east all 5 + cabinet position = 6
    expect(g).toMatchObject({ floor: 'ground', confirmed: 4, guessed: 6, unmarked: 24 });
    expect(g.guessedKey.map((r) => `${r.id}:${r.quantity}`)).toEqual(['east:length']);
    expect(g.unmarkedKey.map((r) => `${r.id}:${r.quantity}`)).toEqual(['ground:height', 'win1:height', 'win1:sill', 'north:length', 'west:length']);
    expect(g.unmarkedKey[0].value).toBe('2.50 m');
  });
  test('measure ranking skips confirmed quantities and puts guessed first', () => {
    const ranked = rankTargets(HouseDocument.parse(HOUSE).raw(), { entries: [], targets: [], measurements: [], skipped: [], moved: new Map(), dropped: 0 });
    const keys = ranked.map((t) => `${t.id}|${t.what}`);
    expect(keys).not.toContain('south|wall.length');
    expect(keys).not.toContain('win1|opening.width');
    expect(keys[0]).toBe('east|wall.length');
    expect(ranked[0].mark).toBe('guessed');
  });
  test('measure apply marks manual and laser readings confirmed, photo-only ones not', () => {
    const dir = mkdtempSync(join(tmpdir(), 'certainty-'));
    const house = join(dir, 'house.yaml'); writeFileSync(house, HOUSE);
    const raw = HouseDocument.parse(HOUSE).raw();
    const s0 = loadSession(house);
    const tEast = resolveTarget(raw, s0, 'east', 'wall.length');
    const tNorth = resolveTarget(raw, s0, 'north', 'wall.length');
    const tWin = resolveTarget(raw, s0, 'win1', 'opening.sill');
    appendEntries(house, [makeMeasurement(tEast, '4.000', { source: 'laser' }), makeMeasurement(tNorth, '6 m', { source: 'manual' }), makeMeasurement(tWin, '95cm', { source: 'photo', photo: 'w.jpg' })]);
    const p = plan(raw, loadSession(house));
    expect(p.confirm.map((c) => `${c.id}:${c.quantity}`).sort()).toEqual(['east:length', 'north:length']);
    const doc = HouseDocument.parse(HOUSE);
    applyOps(doc, p.ops.map((x) => x.op), p.confirm);
    const walls = doc.raw().floors[0].walls;
    expect(walls[1].confirmed).toEqual(['length']);
    expect(walls[1].guessed).toEqual(['height', 'thickness', 'position', 'angle']);
    expect(walls[2].confirmed).toEqual(['length']);
    expect(walls[0].openings[0].sill).toBe(0.95);                 // the photo reading is applied …
    expect(walls[0].openings[0].confirmed).toEqual(['width', 'offset']);   // … but marks nothing
  });
  test('measure apply refuses to change a confirmed quantity', () => {
    const doc = HouseDocument.parse(HOUSE);
    expect(() => applyOps(doc, [{ op: 'opening.set', opening: 'win1', width: 1.5 }])).toThrow(/win1 width is confirmed/);
  });
  test('capture adoption: confirmed dimensions confirm, scan values guess, never over a confirmation', () => {
    const raw = HouseDocument.parse(HOUSE).raw();
    const sug = (dims: any[]): Suggestion => ({ id: 'c1', kind: 'wall', action: 'update', label: '', source: [], confidence: 0.9, data: { ref: 'south' }, dims });
    expect(markOpsOf(sug([{ id: 'c1.length', what: 'wall.length', value: 6.01, model: 6, delta: 0.01, status: 'tolerance' }]), raw)).toEqual([]);
    expect(markOpsOf({ ...sug([{ id: 'c1.length', what: 'wall.length', value: 4.01, model: 4, delta: 0.01, status: 'tolerance' }]), data: { ref: 'north' } }, raw)).toEqual([{ op: 'guess', id: 'north', quantities: ['length'], provenance: 'imported', date: expect.any(String) }]);
    expect(markOpsOf({ ...sug([{ id: 'c1.length', what: 'wall.length', value: 4.3, model: 4, delta: 0.3, status: 'needs_confirmation', confirmed: { by: 'user', value: 4.2, at: '' } }]), data: { ref: 'north' } }, raw)).toEqual([{ op: 'confirm', id: 'north', quantities: ['length'] }]);
  });
});

describe('agent-facing output', () => {
  const capture = async (f: () => Promise<unknown>) => {
    const l = console.log; let out = '';
    console.log = (...a: unknown[]) => { out += a.join(' ') + '\n'; };
    try { await f(); } finally { console.log = l; }
    return out;
  };
  test('inspect rows carry certainty and marked dims', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'certainty-'));
    const house = join(dir, 'house.yaml'); writeFileSync(house, HOUSE);
    const out = JSON.parse(await capture(() => runInspect([house, '--kind', 'wall', '--fields', 'id,certainty,dims'])));
    expect(out.result[0]).toEqual({ id: 'south', certainty: { length: 'confirmed' }, dims: 'len 6✓ h 2.5 t 0.12' });
    expect(out.result[1].dims).toBe('len 4~ h 2.5~ t 0.12~');
    expect(out.result[2].certainty).toBeUndefined();
    const def = JSON.parse(await capture(() => runInspect([house, '--kind', 'furniture'])));
    expect(def.result[0].certainty).toEqual({ size: 'confirmed', position: 'guessed' });
    expect('certainty' in def.result[1]).toBe(false);
  });
  test('query text marks sizes and adds a legend', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'certainty-'));
    const house = join(dir, 'house.yaml'); writeFileSync(house, HOUSE);
    const out = await capture(() => runQuery([house, 'contents', 'studio']));
    expect(out).toContain('cabinet furniture box @3,2~ 1x0.6x0.8✓');
    expect(out).toContain('ground.walls[0].openings[0] window');
    expect(out).toMatch(/off 1✓ w 1\.2✓/);
    expect(out).toContain('marks: ✓ confirmed');
  });
});

describe('houses with a roof level (#622)', () => {
  const sane = (reports: ReturnType<typeof certaintyReport>) => {
    expect(reports.length).toBeGreaterThan(0);
    for (const r of reports) for (const n of [r.confirmed, r.guessed, r.unmarked]) expect(Number.isInteger(n) && n >= 0).toBe(true);
  };
  test('certainty report works on every example house', () => {
    let withRoofLevel = 0;
    for (const dir of ['bungalow', 'city-apartment', 'hillside-house', 'small-villa']) {
      const raw = HouseDocument.parse(readFileSync(join(import.meta.dir, '..', 'examples', dir, 'house.yaml'), 'utf8')).raw();
      if (raw.floors.some((f: any) => f.kind === 'roof')) withRoofLevel++;
      expect(() => certaintyReport(raw)).not.toThrow();
      sane(certaintyReport(raw));
    }
    expect(withRoofLevel).toBeGreaterThan(0);
  });
  test('certainty report works on a template house', () => {
    const raw = HouseDocument.parse(planHouse('villa').text).raw();
    expect(raw.floors.some((f: any) => f.kind === 'roof')).toBe(true);
    sane(certaintyReport(raw));
  });
});

import { describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { loadHouse } from '../src/core/index.ts';
import { build, writeHouseGlb } from '../src/build.ts';
import { behind, drillCheck, wallSection } from '../src/core/hidden.ts';
import { orphans, parseRecords, exportFilter } from '../src/core/records.ts';
import { sidecarPath } from '../src/io/records-path.ts';
import { runHidden } from '../src/cli/hidden.ts';
import { setDisplayUnits } from '../src/core/display-units.ts';
import { runRecords } from '../src/cli/records.ts';
import { makeDraft } from '../src/cli/publish.ts';

const HOUSE = `house: T
floors:
  - id: ground
    z: 0
    walls:
      - {id: w-north, from: [0, 0], to: [6, 0]}
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms: []
    hidden:
      - {id: kitchen-wire, kind: wire, in_wall: {wall: w-north, along: 1.2, depth: 0.04}, z: [0.3, 2.4], size: 0.02, confirmed: [position], guessed: [depth], note: "to the hob"}
      - {id: stud-1, kind: stud, in_wall: {wall: w-north, along: 2.0}, size: 0.045}
      - {id: loop-1, kind: heating, path: [[4, -1], [4, 1]], z: 0.1, size: 0.016, guessed: all}
      - {id: wool, kind: insulation, in_wall: {wall: w-north, along: [0, 6]}, z: [0, 2.4], size: 0.1}
`;
const quiet = async <T>(f: () => Promise<T>): Promise<T> => { const l = console.log, e = console.error; console.log = () => {}; console.error = () => {}; try { return await f(); } finally { console.log = l; console.error = e; } };
const load = (t = HOUSE) => ({ raw: parse(t), house: loadHouse(t).house });

describe('H9 hidden infrastructure', () => {
  test('round trip: parsed, validated, files without hidden unchanged', () => {
    const { house } = load();
    expect(house.floors[0].hidden!.map((r) => r.id)).toEqual(['kitchen-wire', 'stud-1', 'loop-1', 'wool']);
    expect(house.floors[0].hidden![0]).toMatchObject({ kind: 'wire', z: [0.3, 2.4], confirmed: ['position'], guessed: ['depth'] });
    expect(house.floors[0].hidden![2].guessed).toEqual(['position', 'depth', 'size']);
    const plain = HOUSE.replace(/    hidden:[\s\S]*$/, '');
    expect('hidden' in loadHouse(plain).house.floors[0]).toBe(false);
    expect(() => loadHouse(HOUSE.replace('kind: stud', 'kind: gas'))).toThrow(/not one of/);
    expect(() => loadHouse(HOUSE.replace('id: stud-1', 'id: wool'))).toThrow(/given twice/);
    expect(() => loadHouse(HOUSE.replace('confirmed: [position]', 'confirmed: [position], guessed: [position]').replace('guessed: [depth], ', ''))).toThrow(/both/);
  });

  test('drill check: exact distance, guessed vs confirmed, clearance', () => {
    const { house, raw } = load();
    const hit = drillCheck(house, raw, 'w-north', 1.23, 1.0);
    expect(hit.safe).toBe(false);
    expect(hit.conflicts).toHaveLength(1);
    expect(hit.conflicts[0]).toMatchObject({ id: 'kitchen-wire', distance: 0.03, gap: 0.02, position: 'confirmed', depthMark: 'guessed' });
    expect(hit.unverified).toHaveLength(0);
    expect(drillCheck(house, raw, 'w-north', 1.30, 1.0).safe).toBe(true);        // gap 0.09 > 0.05
    expect(drillCheck(house, raw, 'w-north', 1.30, 1.0, 0.1).safe).toBe(false);  // a wider clearance
    expect(drillCheck(house, raw, 'w-north', 1.23, 2.9).safe).toBe(true);        // above the run
    const loop = drillCheck(house, raw, 'w-north', 4.0, 0.1);                    // heating path crossing the wall, guessed
    expect(loop.conflicts[0]).toMatchObject({ id: 'loop-1', position: 'guessed' });
    expect(loop.unverified.map((c) => c.id)).toEqual(['loop-1']);
    expect(drillCheck(house, raw, 'w-north', 2.01, 1.0).conflicts[0].id).toBe('stud-1');   // inside the stud's width
    expect(drillCheck(house, raw, 'w-north', 2.05, 1.0).safe).toBe(true);
    expect(behind(house, raw, 'w-north', 1.2, 1.0, 0.5).items.map((i) => i.id)).toContain('wool');   // insulation is listed, never a conflict
    expect(() => drillCheck(house, raw, 'nope', 1, 1)).toThrow(/no wall/);
  });

  test('section lists crossing runs', () => {
    const { house, raw } = load();
    const s = wallSection(house, raw, 'w-north');
    expect(s.runs.map((r) => r.id)).toEqual(['wool', 'kitchen-wire', 'stud-1', 'loop-1']);
    expect(s.runs.find((r) => r.id === 'loop-1')!.along[0]).toBeCloseTo(4, 1);
  });

  test('CLI list, at (exit 3 on conflict), section', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hidden-')); const f = join(dir, 'h.yaml'); writeFileSync(f, HOUSE);
    expect(await quiet(() => runHidden([f, 'list']))).toBe(0);
    expect(await quiet(() => runHidden([f, 'at', 'w-north', '1.23', '1.0']))).toBe(3);
    expect(await quiet(() => runHidden([f, 'at', 'w-north', '1.5', '1.0', '--clearance', '0.05']))).toBe(0);
    expect(await quiet(() => runHidden([f, 'section', 'w-north', '--json']))).toBe(0);
    expect(await quiet(() => runHidden([f, 'section', 'bogus']))).toBe(1);
    // #729: a spot past the wall's end or above its top is refused, not answered "no conflicts"
    expect(await quiet(() => runHidden([f, 'at', 'w-north', '60', '1.0']))).toBe(1);
    expect(await quiet(() => runHidden([f, 'at', 'w-north', '1.5', '9']))).toBe(1);
    expect(await quiet(() => runHidden([f, 'at', 'w-north', '-0.5', '1']))).toBe(1);
  });

  test('feet and inches: every length of at and section is in the display units (#729)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hidden-')); const f = join(dir, 'h.yaml'); writeFileSync(f, HOUSE);
    const said = async (args: string[]) => { const lines: string[] = [], l = console.log; console.log = (s: string) => { lines.push(s); }; try { await runHidden([f, ...args]); } finally { console.log = l; } return lines.join('\n'); };
    const metric = await said(['section', 'w-north']);
    expect(metric).toMatch(/\d\.\d\d\.\.\d\.\d\d m, /);          // metres as before: the unit once
    expect(metric).toContain('at 2.00 m, 45 mm wide, ');         // #737
    expect(metric).not.toMatch(/distance|gap/);                  // a cut has no point to measure from
    setDisplayUnits('ft-in');
    try {
      const section = await said(['section', 'w-north']), at = await said(['at', 'w-north', '1.23', '1.0']);
      for (const text of [section, at]) expect(text).not.toMatch(/\d (m|mm)\b|\d\.\./);   // no metres, no bare number at the start of a range
      expect(section).toMatch(/0"\.\.19'[^,]*, 0"\.\..*["'] up/);
      expect(section).toContain(`at 6' 6 3/4", 1 3/4" wide, `);   // a stud: its place and width (#737)
      expect(at).toMatch(/within 1 15\/16"/);                      // the 50 mm clearance
      expect(at).toMatch(/behind within 1' 7 11\/16":/);           // 0.5 m
    } finally { setDisplayUnits('m'); }
  });

  test('exports carry no hidden runs or attachments by default', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hidden-')); const f = join(dir, 'h.yaml'); writeFileSync(f, HOUSE);
    await quiet(() => runRecords([f, 'set', 'kitchen-wire', 'photos+=SECRET-PHOTO.jpg', 'receipts+=SECRET-RECEIPT.pdf', 'notes=SECRET-NOTE']));
    expect(parseRecords(await Bun.file(sidecarPath(f)).text()).records['kitchen-wire'].photos).toEqual(['SECRET-PHOTO.jpg']);
    expect(orphans(parseRecords(await Bun.file(sidecarPath(f)).text()).records, parse(HOUSE))).toEqual([]);
    expect(exportFilter(parseRecords(await Bun.file(sidecarPath(f)).text()).records)).toEqual({});
    const strings = async (hidden: boolean) => {
      const loaded = loadHouse(hidden ? HOUSE.replace('house: T', 'house: T\nhidden_export: true') : HOUSE);
      const r = await build(loaded.house, { readFile: async () => new Uint8Array() });
      return { twin: JSON.stringify(r.twin), glb: Buffer.from(writeHouseGlb(r)).toString('latin1'), building: JSON.stringify(r.building) };
    };
    const off = await strings(false);
    for (const s of Object.values(off)) for (const needle of ['kitchen-wire', 'loop-1', 'to the hob', 'SECRET']) expect(s).not.toContain(needle);
    const draft = await makeDraft(f, { at: '2026-01-01T00:00:00Z' });
    for (const [, bytes] of draft.files) for (const needle of ['kitchen-wire', 'to the hob', 'SECRET-']) expect(Buffer.from(bytes).toString('latin1')).not.toContain(needle);
    const on = await strings(true);
    expect(on.twin).toContain('kitchen-wire');
    expect(on.twin).not.toContain('to the hob');
    expect(on.twin).not.toContain('SECRET');
    expect(on.glb).not.toContain('kitchen-wire');
  });
});

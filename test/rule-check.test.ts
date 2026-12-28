// The design rules (#827): one check of a house, the house's own levels and numbers, and leaving a result out.
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCommands } from '../src/app/commands.ts';
import { readLimit, ruleCommands } from '../src/app/design-rules.ts';
import { RULE_NAMES } from '../src/app/house-check-words.ts';
import { reportOf } from '../src/cli/health.ts';
import { runRules } from '../src/cli/rules.ts';
import { combine } from '../src/core/combine.ts';
import { HouseDocument } from '../src/core/document.ts';
import { PULL_OUT, WINDOW_COVER } from '../src/core/feasibility-checks.ts';
import { loadHouse } from '../src/core/index.ts';
import { houseIgnore, inspectHouse } from '../src/core/inspect/index.ts';
import { CLIP_TOL, FLOAT_GAP } from '../src/core/inspect/items.ts';
import { PASSAGE, WALKWAY } from '../src/core/inspect/layout.ts';
import { checkRules } from '../src/core/rule-check.ts';
import { ruleDef, RULES, type RuleDef } from '../src/core/rules.ts';

const TEXT = `house: T  # mine
floors:
  - id: ground
    z: 0
    height: 2.5
    rooms:
      - {key: a, name: A, rects: [[0, 0, 5, 4]], floor: oak}
    walls:
      - {from: [0, -0.1], to: [5, -0.1], thickness: 0.2, outer: true, openings: [{type: door, id: front, name: Front door, offset: 2, width: 0.9}]}
      - {from: [0, 4.1], to: [5, 4.1], thickness: 0.2, outer: true}
      - {from: [-0.1, -0.2], to: [-0.1, 4.2], thickness: 0.2, outer: true}
      - {from: [5.1, -0.2], to: [5.1, 4.2], thickness: 0.2, outer: true}
    furniture:
      - {type: table, id: desk, at: [2.4, 0.4], size: [1.2, 0.6, 0.7]}
      - {type: table, id: other, at: [4.5, 3.6], size: [0.8, 0.6, 0.7]}
      - {type: table, id: beside, at: [3.8, 3.6], size: [0.65, 0.6, 0.7]}
      - {type: chair, id: seat, at: [4.5, 3.15], size: [0.45, 0.45, 0.9]}
`;
const check = (doc: HouseDocument) => checkRules(loadHouse(doc.toString(), { lenient: true }).house, houseIgnore(doc.raw()));
const rules = (doc: HouseDocument) => check(doc).list.map((v) => `${v.level} ${v.rule}`);
const set = (doc: HouseDocument, ...c: Record<string, unknown>[]) => applyCommands(doc, c.map((x) => ({ op: 'rule.set', ...x })) as any);

test('the usual numbers are those the checks had, and every rule has words', () => {
  const usual = (id: string) => ruleDef(id)!.limit!.usual;
  expect([usual('door-blocked'), usual('walkway'), usual('chair-room'), usual('window-covered'), usual('overlap'), usual('in-wall'), usual('floating')])
    .toEqual([PASSAGE, WALKWAY, PULL_OUT, WINDOW_COVER, CLIP_TOL, CLIP_TOL, FLOAT_GAP]);
  for (const r of RULES as readonly RuleDef[]) expect([r.id, !!RULE_NAMES[r.id as keyof typeof RULE_NAMES].limit]).toEqual([r.id, !!r.limit]);
});

test('one list: what the tour finds, rooms without a window; a house without a roof is not told so', () => {
  const r = check(HouseDocument.parse(TEXT));
  expect(r.list[0]).toMatchObject({ rule: 'door-blocked', level: 'error', floor: 'ground', key: 'doors:ground.walls[0].openings[0]:blocked' });
  expect(r.list.map((v) => v.rule)).toContain('room-window');
  expect(r.list.map((v) => v.rule)).not.toContain('gaps');
  expect([r.errors, r.warnings]).toEqual([r.list.filter((v) => v.level === 'error').length, r.list.filter((v) => v.level === 'warning').length]);
});

test('a level and a limit of the house change the check, and the tour and health with it; null puts back the usual', async () => {
  const doc = HouseDocument.parse(TEXT);
  expect(rules(doc)).not.toContain('warning overlap');           // 2.5 cm, 3 are allowed
  set(doc, { rule: 'overlap', level: 'error', limit: '1 cm' }, { rule: 'door-blocked', level: 'off' }, { rule: 'gaps', level: 'warning' });
  expect((doc.raw() as any).inspect.rules).toEqual({ overlap: { level: 'error', limit: 0.01 }, 'door-blocked': { level: 'off' }, gaps: { level: 'warning' } });
  expect(doc.toString()).toContain('house: T  # mine');
  expect(rules(doc)).toContain('error overlap');
  expect(rules(doc)).toContain('warning gaps');
  expect(rules(doc).join()).not.toContain('door-blocked');
  const loaded = loadHouse(doc.toString(), { lenient: true }), tour = inspectHouse(loaded.house).findings;
  expect(loaded.problems).toEqual([]);
  expect(tour.some((f) => f.detector === 'doors')).toBe(false);
  expect(tour.find((f) => f.key.startsWith('clipping:other'))?.severity ?? tour.find((f) => f.key.startsWith('clipping:beside'))?.severity).toBe('high');
  const dir = mkdtempSync(join(tmpdir(), 'rules-'));
  try { expect((await reportOf(loaded, dir, '')).issues.some((i) => i.code === 'layout' && /Front door/.test(i.message))).toBe(false); } finally { rmSync(dir, { recursive: true }); }
  set(doc, { rule: 'overlap', level: null, limit: null }, { rule: 'door-blocked', level: null }, { rule: 'gaps', level: null });
  expect(doc.toString()).toBe(TEXT);            // the file is as it was
  expect(rules(doc)).toContain('error door-blocked');
});

test('each number is the one the check goes by', () => {
  const doc = HouseDocument.parse(TEXT), has = (rule: string) => check(doc).list.some((v) => v.rule === rule);
  applyCommands(doc, [{ op: 'item.set', id: 'desk', at: [2.4, 1.05] }] as any);     // 0.75 m in from the wall
  expect(has('door-blocked')).toBe(true);
  set(doc, { rule: 'door-blocked', limit: 0.5 });
  expect(check(doc).list.filter((v) => v.rule === 'door-blocked').every((v) => /swings open/.test(v.text))).toBe(true);
  expect(has('chair-room')).toBe(false);
  applyCommands(doc, [{ op: 'item.set', id: 'desk', at: [4.4, 2.35] }] as any);
  expect(has('chair-room')).toBe(true);
  set(doc, { rule: 'chair-room', limit: 0.5 });
  expect(has('chair-room')).toBe(false);
});

test('one left out stays out by its key, is listed apart, and comes back', () => {
  const doc = HouseDocument.parse(TEXT), all = check(doc), dark = all.list.find((v) => v.rule === 'room-window')!, door = all.list[0]!;
  applyCommands(doc, [{ op: 'inspect.ignore', key: dark.key }, { op: 'inspect.ignore', key: door.key }] as any);
  const r = check(doc);
  expect(r.list).toHaveLength(all.list.length - 2);
  expect(r.aside.map((x) => [x.violation.key, x.by]).sort()).toEqual([[dark.key, dark.key], [door.key, door.key]].sort());
  applyCommands(doc, [{ op: 'inspect.ignore', key: dark.key, on: false }, { op: 'inspect.ignore', key: door.key, on: false }] as any);
  expect(check(doc).list).toHaveLength(all.list.length);
  expect(() => applyCommands(doc, [{ op: 'inspect.ignore' } as any])).toThrow(/key/);
});

test('a rule that is not one, a level or a number that does not suit it is refused; in a file it is left as usual with a warning', () => {
  const doc = HouseDocument.parse(TEXT);
  expect(() => set(doc, { rule: 'nope', level: 'off' })).toThrow(/rule is one of/);
  expect(() => set(doc, { rule: 'walkway', level: 'loud' })).toThrow(/level is/);
  expect(() => set(doc, { rule: 'walkway', limit: 9 })).toThrow(/0\.3 to 1\.5/);
  expect(() => set(doc, { rule: 'far-off', limit: 1 })).toThrow(/no limit/);
  expect(() => set(doc, { rule: 'walkway' })).toThrow(/level or limit/);
  const l = loadHouse(`${TEXT}inspect: {rules: {later-rule: {level: off}, walkway: {limit: 9, level: error}}}\n`, { lenient: true });
  expect(l.problems).toEqual([]);
  expect(l.house.rules).toEqual({ walkway: { level: 'error' } });
  expect(l.warnings.join('\n')).toMatch(/later-rule[\s\S]*walkway\.limit/);
  expect(loadHouse(TEXT).house.rules).toBeUndefined();
});

test('the dialog: numbers as typed, and only what differs is written', () => {
  const walk = ruleDef('walkway')!, cover = ruleDef('window-covered')!;
  expect(readLimit(walk, '70')).toEqual({ ok: true, value: 0.7 });
  expect(readLimit(walk, '0.7 m')).toEqual({ ok: true, value: 0.7 });
  expect(readLimit(walk, '7 m').ok).toBe(false);
  expect(readLimit(walk, '').ok).toBe(false);
  expect(readLimit(cover, '40 %')).toEqual({ ok: true, value: 0.4 });
  expect(readLimit(cover, '').ok).toBe(false);
  const usual = new Map((RULES as readonly RuleDef[]).map((r) => [r.id, { level: r.level, ...(r.limit ? { limit: r.limit.usual } : {}) }] as any)) as any;
  expect(ruleCommands({}, usual)).toEqual([]);
  expect(ruleCommands({ walkway: { limit: 0.7 }, gaps: { level: 'error' } }, usual)).toEqual([{ op: 'rule.set', rule: 'walkway', limit: null }, { op: 'rule.set', rule: 'gaps', level: null }] as any);
});

test('combining two copies of the house keeps the rules', () => {
  const doc = HouseDocument.parse(TEXT);
  set(doc, { rule: 'walkway', limit: 0.7 });
  const other = TEXT.replace('house: T', 'house: Other');
  for (const r of [combine(TEXT, doc.toString(), other), combine(TEXT, other, doc.toString())] as any[]) {
    expect(HouseDocument.parse(r.text).raw()).toMatchObject({ house: 'Other', inspect: { rules: { walkway: { limit: 0.7 } } } });
  }
});

test('home-studio rules: the check, its exit code, and the rules', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rules-')), file = join(dir, 'house.yaml'), log = console.log, out: string[] = [];
  writeFileSync(file, `${TEXT}inspect: {rules: {walkway: {limit: 0.7}}}\n`);
  console.log = (s: string) => { out.push(s); };
  try {
    expect(await runRules([file, '--json'])).toBe(2);
    expect(JSON.parse(out[0]!).violations[0]).toMatchObject({ rule: 'door-blocked', level: 'error' });
    expect(await runRules([file, '--list', '--json'])).toBe(0);
    expect(JSON.parse(out[1]!).rules.find((r: any) => r.rule === 'walkway')).toMatchObject({ limit: 0.7, usual: 0.6, changed: true });
  } finally { console.log = log; rmSync(dir, { recursive: true }); }
});

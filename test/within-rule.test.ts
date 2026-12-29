// The building round a home (#917) in the check of the house: one design rule, as warnings, with a limit, a level and
// single results that can be left out.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HouseDocument } from '../src/core/document.ts';
import { applyCommands } from '../src/app/commands.ts';
import { checkRules } from '../src/core/rule-check.ts';
import { houseIgnore } from '../src/core/inspect/index.ts';

const TEXT = readFileSync(join(import.meta.dir, 'fixtures/within/house.yaml'), 'utf8');
const check = (doc: HouseDocument) => checkRules(doc.house(), houseIgnore(doc.raw()), doc);
const keys = (doc: HouseDocument) => check(doc).list.filter((v) => v.rule === 'home-in-building').map((v) => `${v.level} ${v.key}`);
/** The building's south wall at `y`. */
const doc = (y: number) => HouseDocument.parse(TEXT.replace('[[-14, -6], [22, -6],', `[[-14, ${y}], [22, ${y}],`));

test('a home that stands right says nothing, one that does not is a warning', () => {
  expect(keys(doc(-6))).toEqual([]);
  expect(keys(doc(-2))).toEqual(['warning home-in-building:out']);
  expect(keys(doc(-12))).toEqual([0, 1, 2].map((i) => `warning home-in-building:flat.walls[0].openings[${i}]`));
});

test('the rule has a limit and can be off, and one result can be left out', () => {
  const d = doc(-2);
  applyCommands(d, [{ op: 'rule.set', rule: 'home-in-building', limit: 4.5 } as never]);
  expect(keys(d)).toEqual([]);
  const e = doc(-12);
  applyCommands(e, [{ op: 'inspect.ignore', key: 'home-in-building:flat.walls[0].openings[0]', on: true } as never]);
  expect(keys(e).length).toBe(2);
  expect(check(e).aside.length).toBe(1);
  applyCommands(e, [{ op: 'rule.set', rule: 'home-in-building', level: 'off' } as never]);
  expect(keys(e)).toEqual([]);
});

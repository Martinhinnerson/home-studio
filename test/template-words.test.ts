// #710: a house made from a template in Swedish has Swedish names; everything else is as in English.
import { expect, test } from 'bun:test';
import { parse } from 'yaml';
import { loadHouse } from '../src/core/index.ts';
import { english, planHouse, templates, type Say } from '../src/core/templates.ts';
import { words } from '../src/app/lang/sv.ts';
import { roomSay, TEMPLATE_NAMES } from '../src/app/template-say.ts';

/** Enough answers for each template to write every name it has. */
const CASES: Record<string, Record<string, number>[]> = {
  villa: [{}, { width: 24, bedrooms: 8 }, { width: 6, bedrooms: 0 }],
  'two-storey': [{}, { storeys: 1 }, { storeys: 3, width: 24, bedrooms: 8 }, { storeys: 3, width: 12, bedrooms: 0 }],
  hillside: [{}, { storeys: 3, width: 24, bedrooms: 0 }],
  'one-and-a-half': [{}],
  apartment: [{}, { width: 24, bedrooms: 8 }],
  cottage: [{}],
  'small-cottage': [{}, { width: 6, depth: 6 }, { width: 8, depth: 5 }],
  garage: [{}, { cars: 2, storeys: 2 }],
  empty: [{}],
};
const cases = () => templates().flatMap((x) => (CASES[x.id] ?? [{}]).map((v) => [x.id, v] as const));
const swedish = roomSay((s, vars) => english(words[s] ?? s, vars));
/** Words that read the same in both languages. */
const SAME = /^(Hall|Garage)( \d+)?$/;
const NAMED = new Set(['name', 'building']);

/** The house's names taken out (in document order), and what is left. */
function split(text: string): { names: string[]; rest: unknown } {
  const names: string[] = [];
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== 'object') return v;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => (NAMED.has(k) && typeof x === 'string' ? (names.push(x), [k, '']) : [k, walk(x)])));
  };
  return { names, rest: walk(parse(text)) };
}

test('every template has its cases', () => {
  expect(Object.keys(CASES).sort()).toEqual(templates().map((x) => x.id).sort());
});

test('a Swedish house differs from the English one in its names only, and none is left in English', () => {
  for (const [id, values] of cases()) {
    const en = planHouse(id, values, { name: 'T' }).text, sv = planHouse(id, values, { name: 'T', say: swedish }).text;
    const a = split(en), b = split(sv);
    expect({ id, values, rest: b.rest }).toEqual({ id, values, rest: a.rest });
    expect(b.names.length).toBe(a.names.length);
    expect({ id, values, left: a.names.filter((n, i) => n === b.names[i] && !SAME.test(n)) }).toEqual({ id, values, left: [] });
    // comments stay as they are
    const comments = (s: string) => s.split('\n').filter((l) => /^\s*#/.test(l));
    expect(comments(sv)).toEqual(comments(en));
  }
});

test('every name a template writes goes through say, has Swedish and is listed in TEMPLATE_NAMES', () => {
  const used = new Set<string>();
  const mark: Say = (s, vars) => { used.add(s); return `«${english(s, vars)}»`; };
  for (const [id, values] of cases()) {
    const { names } = split(planHouse(id, values, { name: 'T', say: mark }).text);
    expect({ id, unsaid: names.filter((n) => !n.startsWith('«')) }).toEqual({ id, unsaid: [] });
  }
  expect([...used].sort()).toEqual([...TEMPLATE_NAMES].sort());
  expect(TEMPLATE_NAMES.filter((k) => !words[k])).toEqual([]);
});

test('the Swedish houses load, door names unique', () => {
  for (const t of templates()) {
    // the empty plot warns that nothing is built yet, in both
    const warnings = (say?: Say) => loadHouse(planHouse(t.id, {}, { say }).text).warnings.length;
    expect({ id: t.id, warnings: warnings(swedish) }).toEqual({ id: t.id, warnings: warnings() });
  }
});

test('without say the names are the English ones', () => {
  const names = (id: string) => [...new Set(split(planHouse(id).text).names)];
  expect(names('small-cottage')).toEqual(['Red paint', 'Window frame', 'Path', 'Tree', 'Birch', 'Ground floor', 'Front door', 'Bathroom door',
    'Cottage room', 'Bathroom', 'Kitchenette', 'Sofa bed', 'Cottage table', 'Cottage chair', 'Cottage chair 2', 'Cupboard', 'Shower', 'Toilet', 'Basin', 'Roof']);
  expect(names('two-storey')).toContain('Bedroom 2 wardrobe');
  expect(names('two-storey')).toContain('Shower room door');
  expect(planHouse('villa').text).toContain('(part of the hall)');
});

test('a room inside a sentence is in lower case', () => {
  expect(swedish('{room} door', { room: 'Sovrum 2' })).toBe('Dörr till sovrum 2');
  expect(english('{room} door', { room: 'Bedroom 2' })).toBe('Bedroom 2 door');
  expect(english('Landing|room')).toBe('Landing');
});

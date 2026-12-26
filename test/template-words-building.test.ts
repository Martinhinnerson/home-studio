// #710: a building or a design added from a template in the Swedish editor has Swedish names; ids and geometry are
// as in English, and without a translator (command line, agents) nothing is different.
import { expect, test } from 'bun:test';
import { parse } from 'yaml';
import { stageCommands, type EditCommand } from '../src/app/commands.ts';
import { houseWith, newDesign } from '../src/app/designs-logic.ts';
import { roomSay } from '../src/app/template-say.ts';
import { words } from '../src/app/lang/sv.ts';
import { loadHouse } from '../src/core/index.ts';
import { english, makeHouse } from '../src/core/templates.ts';

const say = roomSay((s, vars) => english(words[s] ?? s, vars));
const add = { op: 'building.import', name: 'Stuga', template: 'small-cottage' } as unknown as EditCommand;
/** A Swedish house, so its own front door has the name the cottage's would get. */
const host = makeHouse('villa', { plot_width: 60, plot_depth: 50 }, { say });

/** The names taken out, and what is left. */
function split(v: unknown, names: string[] = []): { names: string[]; rest: unknown } {
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk);
    if (!x || typeof x !== 'object') return x;
    return Object.fromEntries(Object.entries(x).map(([k, y]) => (k === 'name' && typeof y === 'string' ? (names.push(y), [k, '']) : [k, walk(y)])));
  };
  return { names, rest: walk(v) };
}

test('a building added with say: Swedish names, the same ids and geometry', () => {
  const en = stageCommands(host, [add]), sv = stageCommands(host, [add], false, { say });
  expect(split(sv.document.raw()).rest).toEqual(split(en.document.raw()).rest);
  expect(sv.changes).toEqual(en.changes);
  const made = sv.document.raw().floors.find((f: any) => f.building === 'Stuga');
  expect(made.name).toBe('Stuga');
  expect(made.rooms.map((r: any) => r.name)).toEqual(['Stugrum', 'Badrum']);
  const doors = made.walls.flatMap((w: any) => (w.openings ?? []).flatMap((o: any) => (o.door ? [o.door.name] : [])));
  expect(doors).toEqual(['Ytterdörr 2', 'Badrumsdörr']);        // the house's own keeps 'Ytterdörr'
  expect(loadHouse(sv.document.toString()).warnings).toEqual(loadHouse(en.document.toString()).warnings);
});

test('without say the building is English, as before', () => {
  const made = stageCommands(host, [add]).document.raw().floors.find((f: any) => f.building === 'Stuga');
  expect(made.rooms.map((r: any) => r.name)).toEqual(['Cottage room', 'Bathroom']);
});

test('a design from a template keeps its Swedish names wherever it is read', () => {
  const real = stageCommands(host, [add], false, { say }).document.toString();
  const asked = { name: 'd', title: 'd', kind: 'template' as const, template: 'cottage' };
  const en = newDesign(real, 'Stuga', asked), sv = newDesign(real, 'Stuga', { ...asked, say });
  expect([!!en.ops, !!en.text, !!sv.ops, !!sv.text]).toEqual([true, false, false, true]);
  const a = houseWith(real, en)!, b = houseWith(real, sv)!;
  const rooms = (h: typeof a) => h.floors.filter((f) => f.building === 'Stuga').flatMap((f) => f.rooms);
  expect(rooms(b).map((r) => r.key)).toEqual(rooms(a).map((r) => r.key));
  expect(rooms(b).map((r) => r.rects)).toEqual(rooms(a).map((r) => r.rects));
  expect(rooms(a).map((r) => r.name)).toContain('Living room');
  expect(rooms(b).map((r) => r.name)).toContain('Vardagsrum');
  expect(split(parse(sv.text!)).rest).toEqual(split(parse(stageCommands(real, en.ops as EditCommand[]).document.toString())).rest);
});

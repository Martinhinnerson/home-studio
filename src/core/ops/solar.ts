// Solar panels as commands (#878): solar.add, solar.set and solar.remove on the roofs' `solar:` lists. A group is laid in
// rows and columns on one slope: `side` (the slope, by the way it faces), `at` (its middle along the ridge), `up` (metres
// up the slope to its lower edge), `rows`, `columns`, `lay` (portrait or landscape), `panel` (one panel's sides) and
// `entity` (what they produce). Whether it fits is the roof builder's answer (src/geom/solar.ts).
// Identity: "roof.roofs[0].solar[1]", "<roof name>.solar[1]" or an alias.
import type { HouseDocument } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { toSite } from '../frame.ts';
import type { House, Side, SolarPanels } from '../spec.ts';
import { PEAK_W, SOLAR_DEFAULTS, SOLAR_LAYS, SOLAR_MOST, solarSum } from '../solar-panels.ts';
import { ceilingOf, roofFloor } from '../../geom/site.ts';
import { Materials } from '../../geom/materials.ts';
import { buildRoofs } from '../../geom/roof.ts';
import type { FloorBuild } from '../../geom/scene.ts';
import { solarAuto, solarNear, solarProblem, type SolarSite } from '../../geom/solar.ts';
import { checkRoofs, migrateRoofs, roofAt, roofIndex, roofNameAt, roofsOf, roofSrc } from './roof.ts';

export const SOLAR_FIELDS = ['side', 'at', 'up', 'rows', 'columns', 'lay', 'panel', 'peak_w', 'entity'] as const;
export type SolarCommand = { op: string; [k: string]: unknown };
export type SolarTarget = { kind: 'solar'; i: number; k: number };
type Aliases = Map<string, { kind: string } & Record<string, any>>;
type Len = (v: unknown, field: string, signed?: boolean) => number;

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const fail = (message: string, field?: string): never => { throw new OpError(message, field); };

/** What panels see of each roof they can lie on (not a flat one, nor one along curved walls), by the roof's src. */
export function solarSites(house: House): Map<string, SolarSite> {
  const out = new Map<string, SolarSite>(), floors = house.floors.map((f) => ({ key: f.id, knee: ceilingOf(f, house)?.knee ?? null, exterior: [] }) as unknown as FloorBuild);
  try { buildRoofs(house, floors, new Materials(house.materials, true), out); } catch { /* a roof that cannot be built has none; the build says why */ }
  return out;
}

/** A roof's slopes, the one with most sun first: nearest to due south (due north south of the equator). */
export function sunnySides(house: House, site: SolarSite): Side[] {
  const floor = roofFloor(site.roof, house), geo = house.site.geo, sun = (geo?.lat ?? 1) < 0 ? 0 : 180;
  const off = (s: Side) => {
    const v = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] }[s], a = toSite(floor?.frame, [0, 0]), b = toSite(floor?.frame, v);
    const bearing = (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI + (geo?.north ?? 0);
    return Math.round(Math.abs(((bearing - sun + 540) % 360 + 360) % 360 - 180));
  };
  return (['s', 'w', 'e', 'n'] as const).filter((s) => site.faces.some((f) => f.side === s)).sort((a, b) => off(a) - off(b));
}

function keysOf(c: SolarCommand, len: Len): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const put = (k: string, f: (v: unknown) => unknown) => { if (c[k] !== undefined) out[k] = c[k] === null ? null : f(c[k]); };
  const count = (k: string) => (v: unknown) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= SOLAR_MOST ? v : fail(`${k} is a whole number from 1 to ${SOLAR_MOST}`, k));
  put('side', (v) => (['n', 's', 'e', 'w'].includes(v as string) ? v : fail('side is the slope they lie on: n, s, e or w', 'side')));
  put('at', (v) => r3(len(v, 'at', true)));
  put('up', (v) => r3(len(v, 'up')));
  put('rows', count('rows'));
  put('columns', count('columns'));
  put('lay', (v) => (SOLAR_LAYS.includes(v as 'portrait') ? v : fail('lay is portrait (the long side up the slope) or landscape', 'lay')));
  put('panel', (v) => (Array.isArray(v) && v.length === 2 ? v.map((x) => r3(len(x, 'panel'))) : fail('panel is one panel\'s [short side, long side]', 'panel')));
  put('peak_w', (v) => (typeof v === 'number' && v >= PEAK_W[0] && v <= PEAK_W[1] ? v : fail(`peak_w is one panel's rated power, ${PEAK_W[0]} to ${PEAK_W[1]} watts`, 'peak_w')));
  put('entity', (v) => (typeof v === 'string' && v.includes('.') ? v : fail('entity is a Home Assistant entity id like sensor.solar_power', 'entity')));
  return out;
}

function place(doc: HouseDocument, v: unknown, aliases: Aliases): { i: number; k: number } {
  if (typeof v !== 'string' || !v) return fail('solar is "roof.roofs[0].solar[0]", "<roof name>.solar[0]" or an alias', 'solar');
  let i: number, k: number;
  if (v.startsWith('@')) {
    const t = aliases.get(v);
    if (t?.kind !== 'solar') return fail(`${v} is not a solar panels alias from this batch`, 'solar');
    ({ i, k } = t as unknown as SolarTarget);
  } else {
    const m = /^(.+)\.solar\[(\d+)\]$/.exec(v);
    if (!m) return fail(`expected solar panels like "roof.roofs[0].solar[0]" or "Main.solar[0]", not '${v}'`, 'solar');
    i = roofIndex(doc, m[1], aliases, 'solar');
    k = Number(m[2]);
  }
  if (!isObj(roofsOf(doc.raw())[i]?.solar?.[k])) fail(`there are no solar panels ${v}`, 'solar');
  return { i, k };
}
const idOf = (doc: HouseDocument, i: number, k: number) => `${roofSrc(doc, i)}.solar[${k}]`;
const sum = (p: SolarPanels) => { const { count, area } = solarSum([p]); return { panels: count, area: Math.round(area * 100) / 100 }; };

function siteAt(house: House, i: number): SolarSite {
  const roof = house.site.roofs[i]!;
  if (roof.type === 'flat') fail(`'${roof.name}' is a flat roof: it has no slope for solar panels`, 'roof');
  if (roof.outline) fail(`'${roof.name}' follows curved walls: a roof like that takes no solar panels`, 'roof');
  return solarSites(house).get(roof.src) ?? fail(`'${roof.name}' cannot be built as it is, so nothing can be put on it`, 'roof');
}

function add(doc: HouseDocument, c: SolarCommand, aliases: Aliases, len: Len): { change: Record<string, unknown>; target: SolarTarget } {
  const i = roofIndex(doc, c.roof, aliases), keys = keysOf(c, len), given = Object.fromEntries(Object.entries(keys).filter(([, v]) => v !== null));
  const house = doc.house(), site = siteAt(house, i), sides = sunnySides(house, site), among = site.roof.solar ?? [];
  let p = solarAuto(site, given, sides);
  if (!p) {                                          // say what is in the way of what was asked for
    const asked: SolarPanels = { ...SOLAR_DEFAULTS, at: (site.rect[0] + site.rect[2]) / 2, src: '', side: sides[0]!, ...given };
    if (given.at === undefined && !['n', 's'].includes(asked.side)) asked.at = (site.rect[1] + site.rect[3]) / 2;
    p = asked;
    fail(solarProblem(site, asked, among)?.text ?? 'the solar panels do not fit on the slope', given.side ? 'side' : 'roof');
  }
  const entry: Record<string, unknown> = {};
  for (const k of SOLAR_FIELDS) if (k in given || ['side', 'at', 'up', 'rows', 'columns', 'lay'].includes(k)) entry[k] = given[k] ?? p![k];
  const list = roofsOf(doc.raw())[i].solar, k = Array.isArray(list) ? list.length : 0;
  if (!Array.isArray(list) && list !== undefined) doc.remove(roofAt(doc, i, 'solar'));
  doc.insert(roofAt(doc, i, 'solar'), k, entry);
  const made = checkRoofs(doc, 'side').site.roofs[i]!.solar![k]!;
  return { change: { id: idOf(doc, i, k), roof: roofNameAt(roofsOf(doc.raw()), i), ...entry, ...sum(made) }, target: { kind: 'solar', i, k } };
}

function set(doc: HouseDocument, c: SolarCommand, aliases: Aliases, len: Len): { change: Record<string, unknown>; target: SolarTarget } {
  const { i, k } = place(doc, c.solar, aliases), keys = keysOf(c, len), fields = Object.keys(keys);
  if (!fields.length) fail(`give a field to set: ${SOLAR_FIELDS.join(', ')}`, 'solar');
  for (const f of ['side', 'at', 'up', 'rows', 'columns', 'lay']) if (keys[f] === null) fail(`solar panels keep their ${f}`, f);
  // more or fewer of them, or turned: round the same middle, or as near it as they fit
  const house = doc.house(), was = house.site.roofs[i]!.solar![k]!, moved: string[] = [];
  if (['side', 'rows', 'columns', 'lay', 'panel'].some((f) => f in keys)) {
    const site = siteAt(house, i), { panel, ...rest } = keys, among = site.roof.solar!.filter((_, j) => j !== k);
    const next = { ...was, ...rest, ...(panel ? { panel: panel as [number, number] } : {}) } as SolarPanels;
    if (panel === null) delete next.panel;
    if (site.faces.some((f) => f.side === next.side)) {
      const got = solarNear(site, next, among, { at: 'at' in keys, up: 'up' in keys });
      for (const f of ['at', 'up'] as const) if (got && got[f] !== next[f]) { keys[f] = got[f]; moved.push(f); }
    }
  }
  const path = roofAt(doc, i, 'solar', k), cur = roofsOf(doc.raw())[i].solar[k];
  for (const [f, v] of Object.entries(keys)) { if (v === null) { if (cur[f] !== undefined) doc.remove([...path, f]); } else doc.set([...path, f], v); }
  const made = checkRoofs(doc, fields[0]).site.roofs[i]!.solar![k]!;
  return { change: { id: idOf(doc, i, k), fields, ...(moved.length ? { moved: Object.fromEntries(moved.map((f) => [f, keys[f]])) } : {}), ...sum(made) }, target: { kind: 'solar', i, k } };
}

function remove(doc: HouseDocument, c: SolarCommand, aliases: Aliases): Record<string, unknown> {
  const { i, k } = place(doc, c.solar, aliases), id = idOf(doc, i, k), list = roofsOf(doc.raw())[i].solar;
  doc.remove(list.length === 1 ? roofAt(doc, i, 'solar') : roofAt(doc, i, 'solar', k));
  checkRoofs(doc);
  for (const [a, t] of aliases) if (t.kind === 'solar' && t.i === i) { if (t.k === k) aliases.delete(a); else if (t.k > k) aliases.set(a, { ...t, k: t.k - 1 }); }
  return { id };
}

export function solarCommand(doc: HouseDocument, c: SolarCommand, aliases: Aliases, len: Len): { change: Record<string, unknown>; target?: SolarTarget } {
  migrateRoofs(doc);
  if (c.op === 'solar.add') return add(doc, c, aliases, len);
  if (c.op === 'solar.set') return set(doc, c, aliases, len);
  return { change: remove(doc, c, aliases) };
}

/** After a chimney was put up, moved or made taller: it must not stand in the panels. */
export function solarStillFits(doc: HouseDocument, field: string): void {
  if (roofsOf(doc.raw()).some((r) => Array.isArray(r?.solar) && r.solar.length)) checkRoofs(doc, field);
}

export const SOLAR_COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'solar.add', fields: ['roof', ...SOLAR_FIELDS], summary: 'lay solar panels on a roof\'s slope in rows and columns: side (the way the slope faces; default the one nearest south), at (their middle along the ridge), up (metres up the slope from the wall line to their lower edge), rows and columns (default 2 and 4, fewer where they do not fit), lay (portrait, or landscape), panel (one panel\'s [short, long] sides; default 1.134 × 1.722 m), entity (what they produce: the twin lists it). What is left out is worked out; what is given is kept. Refused, with the reason, within 0.2 m of the slope\'s edges, 0.15 m of a roof window, dormer or chimney, under another roof, and on a flat roof. Alias names it', example: '{"op":"solar.add","roof":"Roof","side":"s","rows":2,"columns":5,"entity":"sensor.solar_power","as":"pv"}' },
  { op: 'solar.set', fields: ['solar', ...SOLAR_FIELDS], summary: 'change solar panels ("roof.roofs[0].solar[0]", "<roof>.solar[0]" or alias); with other rows, columns, lay, panel or side they stay where they are, or move as little as it takes to fit unless at and up are given too; null removes panel, peak_w (watts a panel) or entity', example: '{"op":"solar.set","solar":"Roof.solar[0]","rows":3}' },
  { op: 'solar.remove', fields: ['solar'], summary: 'remove a group of solar panels', example: '{"op":"solar.remove","solar":"Roof.solar[0]"}' },
];

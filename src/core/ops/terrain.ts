// Terrain as commands (#151, docs/terrain-plan.md): terrain.set, terrain.point.add/set/delete,
// terrain.line.add/set/delete and terrain.sculpt (the brushes, #246) on site.terrain (src/core/terrain.ts reads it, src/geom/terrain.ts solves it).
// Heights are above site.grade. Identity: a control is its uid (site:terrain:<name>, or its id), its name,
// "site.terrain.points[i]" / "site.terrain.lines[i]" or an alias.
import type { HouseDocument } from '../document.ts';
import type { Terrain } from '../spec.ts';
import { OpError } from '../edit-ops.ts';
import { TERRAIN_DEFAULTS, TERRAIN_LIMITS } from '../terrain.ts';
import { evalLength } from '../length-expr.ts';
import { groundAt, solveControls, solveTerrain, walls } from '../../geom/terrain.ts';
import { applyStroke, BRUSH_DEFAULTS, BRUSHES, offsetsOf, pinMask, rowsOf, sculptCell, type Brush } from '../../geom/terrain-sculpt.ts';

export type TerrainCommand = { op: string; [k: string]: unknown };
export type TerrainTarget = { kind: 'terrain.point' | 'terrain.line'; i: number };
type Aliases = Map<string, { kind: string } & Record<string, any>>;
type Len = (v: unknown, field: string, signed?: boolean) => number;
type List = 'points' | 'lines';

const fail = (message: string, field?: string): never => { throw new OpError(message, field); };
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

export const TERRAIN_SET_FIELDS = ['corners', 'step', 'tension', 'sculpt'];
export const TERRAIN_SCULPT_FIELDS = ['brush', 'points', 'radius', 'strength', 'falloff', 'height'];
export const TERRAIN_POINT_FIELDS = ['name', 'id', 'at', 'h', 'source'];
export const TERRAIN_LINE_FIELDS = ['name', 'id', 'points', 'h', 'closed', 'flat', 'source'];

export const TERRAIN_COMMANDS = [
  { op: 'terrain.set', fields: TERRAIN_SET_FIELDS,
    summary: `shape the ground over the plot: corners [sw, se, ne, nw] (heights above the garden's level at the plot's corners: a plain slope), step (the grid's spacing, ${TERRAIN_LIMITS.step[0]} to ${TERRAIN_LIMITS.step[1]} m, ${TERRAIN_DEFAULTS.step}), tension (0 smoothest .. 1 tight, ${TERRAIN_DEFAULTS.tension}); sculpt: null takes the brushes' work away; null removes a key, and a terrain left with nothing is removed (flat ground)`,
    example: '{"op":"terrain.set","corners":[0,0,-1.2,-1.2]}' },
  { op: 'terrain.point.add', fields: TERRAIN_POINT_FIELDS,
    summary: 'add a spot height: at [x, y] inside the plot, h (metres above the garden\'s level), name, id. Alias names it',
    example: '{"op":"terrain.point.add","name":"Knoll","at":[14,10],"h":1.4,"as":"knoll"}' },
  { op: 'terrain.point.set', fields: ['point', ...TERRAIN_POINT_FIELDS.filter((k) => k !== 'id')],
    summary: 'change a spot height (its uid, name, "site.terrain.points[i]" or alias): at, h, name; null removes the name',
    example: '{"op":"terrain.point.set","point":"Knoll","h":1.6}' },
  { op: 'terrain.point.delete', fields: ['point'], summary: 'delete a spot height', example: '{"op":"terrain.point.delete","point":"Knoll"}' },
  { op: 'terrain.line.add', fields: TERRAIN_LINE_FIELDS,
    summary: 'add a contour line: points (two or more [x, y] inside the plot; every point on the line is at h), h (metres above the garden\'s level), closed (a ring, three or more points), flat (closed only: a pad, the ground inside level at h), name, id. Alias names it',
    example: '{"op":"terrain.line.add","name":"Patio pad","points":[[0,-5],[6,-5],[6,-1],[0,-1]],"closed":true,"flat":true,"h":0,"as":"pad"}' },
  { op: 'terrain.line.set', fields: ['line', ...TERRAIN_LINE_FIELDS.filter((k) => k !== 'id')],
    summary: 'change a contour line (its uid, name, "site.terrain.lines[i]" or alias): points, h, closed, flat, name; null removes a key (closed and flat back to false)',
    example: '{"op":"terrain.line.set","line":"Bank top","h":0.7}' },
  { op: 'terrain.set-height', fields: ['handle', 'z', 'expression'],
    summary: 'move a spot height or contour line vertically (a profile handle: its uid or name): z is its new absolute height in metres, expression a relative one such as "+30 cm" (one undo)',
    example: '{"op":"terrain.set-height","handle":"Knoll","expression":"+30 cm"}' },
  { op: 'terrain.sculpt', fields: TERRAIN_SCULPT_FIELDS,
    summary: `one brush stroke on the ground: brush ${BRUSHES.join(', ')}; points, the path of one or more [x, y] inside the plot; radius (${TERRAIN_LIMITS.radius[0]} to ${TERRAIN_LIMITS.radius[1]} m, ${BRUSH_DEFAULTS.radius}); strength (raise and lower: the metres at the centre, ${BRUSH_DEFAULTS.raise}; smooth and flatten: 0 to 1, ${BRUSH_DEFAULTS.blend}); falloff (the share of the radius that fades out, 0 to 1, ${BRUSH_DEFAULTS.falloff}); height (flatten only: the height above the garden's level to go to; default the ground at the first point). The ground at spot heights, contour lines, pads, walls and graded paths stays where it is (docs/format.md, Sculpting)`,
    example: '{"op":"terrain.sculpt","brush":"raise","points":[[10,9],[12,10]],"radius":3,"strength":0.4}' },
  { op: 'terrain.import', fields: ['file', 'datum', 'garden_height', 'interval', 'replace', 'by', 'guess', 'units', 'crs', 'field', 'origin', 'rotate', 'exclude', 'keep_clear'],
    summary: 'the ground from a heights file (.asc, .tif or contour .geojson) in the house file\'s folder, as `terrain import` brings it in: placed by the survey points (site.registration), with by: "geo" by site.geo (the file must say its system, or crs), or by hand with origin [E, N] and rotate. datum: the height above the sea of the house\'s zero (z = 0); garden_height: that of the garden\'s level (site.grade; what `terrain import --datum` means); give at most one, only when the house does not know it (site.datum, survey points); guess: true instead, when nobody knows it, puts the ground at the house at the garden\'s level. replace: true takes the heights of an earlier file away; what was made by hand stays. interval: metres between contour lines. The heights keep two grid steps clear of what stays (controls made by hand, flat pads, pools, retaining walls, ramps and their width). exclude: outlines on the plan ([[x, y], ...], one or a list) and keep_clear: garden features (names or ids, e.g. a paving) where no heights from the file go either, with the same margin; both are kept in site.terrain.import, so a later import (and geo fetch-heights) keeps out too; [] takes them away. The file is read when the batch runs',
    example: '{"op":"terrain.import","file":"house.heights.tif","datum":24.6,"replace":true}' },
  { op: 'terrain.level', fields: ['points', 'feature', 'h', 'name'],
    summary: 'level an area (#771): a flat pad (a closed, flat contour line) over points (an outline of three or more [x, y]) or over an area feature (feature: its uid, name or "site.features[i]", e.g. a paving), at h metres above the garden\'s level; without h, at the ground\'s height there now (its mean over the outline). A flat pad with the same outline is changed instead of adding another (without h it is left as it is). Alias names it',
    example: '{"op":"terrain.level","feature":"Yard","h":0.4,"as":"pad"}' },
  { op: 'terrain.line.delete', fields: ['line'], summary: 'delete a contour line', example: '{"op":"terrain.line.delete","line":"Bank top"}' },
];

const terrainOf = (raw: any): Record<string, any> | null => (isObj(raw?.site?.terrain) ? raw.site.terrain : null);
const listOf = (raw: any, list: List): any[] => { const t = terrainOf(raw); return t && Array.isArray(t[list]) ? t[list] : []; };
const KIND = { points: 'terrain.point', lines: 'terrain.line' } as const;
const WHAT = { points: 'spot height', lines: 'contour line' } as const;

function normalized(doc: HouseDocument, field?: string): Terrain | null {
  try { return doc.house().site.terrain ?? null; } catch (e) { return fail((e as Error).message, field); }
}

/** The index of the control a command names. */
function at(doc: HouseDocument, list: List, v: unknown, aliases: Aliases): number {
  const field = list === 'points' ? 'point' : 'line';
  if (typeof v !== 'string' || !v) return fail(`${field} is a ${WHAT[list]}'s uid, name, "site.terrain.${list}[0]" or an alias`, field);
  if (v.startsWith('@')) {
    const t = aliases.get(v);
    if (!t || t.kind !== KIND[list]) fail(`${v} is not a ${WHAT[list]} alias from this batch`, field);
    return t!.i as number;
  }
  const m = new RegExp(`^site\\.terrain\\.${list}\\[(\\d+)\\]$`).exec(v);
  if (m) { if (!isObj(listOf(doc.raw(), list)[Number(m[1])])) fail(`there is no ${WHAT[list]} ${v}`, field); return Number(m[1]); }
  const all = normalized(doc, field)?.[list] ?? [];
  const i = all.findIndex((c) => c.uid === v || c.name === v);
  if (i < 0) fail(`there is no ${WHAT[list]} '${v}'${all.length ? `; they are ${all.map((c) => c.name).join(', ')}` : ''}`, field);
  return i;
}

function point(v: unknown, field: string, len: Len): [number, number] {
  if (!Array.isArray(v) || v.length !== 2) fail(`${field} is [x, y] in metres`, field);
  const q = v as unknown[];
  return [r3(len(q[0], field, true)), r3(len(q[1], field, true))];
}

/** The entry's keys from a command over the one there (`cur`). */
function entryOf(c: TerrainCommand, cur: Record<string, any>, list: List, len: Len): Record<string, unknown> {
  const out: Record<string, unknown> = { ...cur };
  const put = (k: string, f: (v: unknown) => unknown) => { if (c[k] === null) delete out[k]; else if (c[k] !== undefined) out[k] = f(c[k]); };
  put('name', (v) => { if (typeof v !== 'string' || !v.trim()) fail('name is a non-empty text', 'name'); return (v as string).trim(); });
  put('id', (v) => { if (typeof v !== 'string' || !/^[\w:.-]{1,60}$/.test(v)) fail('id is a short id (letters, digits, _ : . -)', 'id'); return v; });
  if (c.h === null) fail('h is needed: metres above the garden\'s level', 'h');
  put('source', (v) => { if (v !== 'import') fail('source is import', 'source'); return v; });
  put('h', (v) => r3(len(v, 'h', true)));
  if (list === 'points') {
    if (c.at === null) fail('at is needed: [x, y] inside the plot', 'at');
    put('at', (v) => point(v, 'at', len));
    if (out.at === undefined) fail('give at: [x, y] inside the plot', 'at');
  } else {
    if (c.points === null) fail('points are needed', 'points');
    put('points', (v) => {
      if (!Array.isArray(v) || v.length < 2) fail('points is a list of two or more [x, y] inside the plot', 'points');
      return (v as unknown[]).map((p) => point(p, 'points', len));
    });
    for (const k of ['closed', 'flat']) put(k, (v) => { if (typeof v !== 'boolean') fail(`${k} is true or false`, k); return v; });
    if (out.closed === false) delete out.closed;
    if (out.flat === false) delete out.flat;
    if (out.points === undefined) fail('give points: two or more [x, y] inside the plot', 'points');
    if (out.flat && !out.closed) fail('flat needs closed: true (a pad is a closed line)', 'flat');
  }
  if (out.h === undefined) fail('give h: metres above the garden\'s level', 'h');
  const order = list === 'points' ? ['name', 'id', 'at', 'h', 'source'] : ['name', 'id', 'points', 'h', 'closed', 'flat', 'source'];
  const ordered: Record<string, unknown> = {};
  for (const k of order) if (out[k] !== undefined) ordered[k] = out[k];
  for (const [k, v] of Object.entries(out)) if (ordered[k] === undefined && v !== undefined) ordered[k] = v;
  return ordered;
}

/** Makes sure site.terrain is a mapping (an empty one when it is missing). */
function ensure(doc: HouseDocument) {
  const raw = doc.raw();
  if (raw.site !== undefined && raw.site !== null && !isObj(raw.site)) fail('site is not a mapping', 'site');
  const t = raw.site?.terrain;
  if (t !== undefined && t !== null && !isObj(t)) fail('site.terrain is not a mapping', 'terrain');
  if (!isObj(t)) doc.set(['site', 'terrain'], {});
}

/** Removes site.terrain when nothing is left in it (flat ground, as without it). */
function tidy(doc: HouseDocument) {
  const t = terrainOf(doc.raw());
  if (!t) return;
  for (const k of ['points', 'lines'] as const) if (Array.isArray(t[k]) && !t[k].length) doc.remove(['site', 'terrain', k]);
  if (!Object.keys(terrainOf(doc.raw()) ?? {}).length) doc.remove(['site', 'terrain']);
}

/** Write entry i of a list (insert when it is new). */
function write(doc: HouseDocument, list: List, i: number, entry: Record<string, unknown>, isNew: boolean): void {
  ensure(doc);
  const t = terrainOf(doc.raw())!;
  if (t[list] !== undefined && !Array.isArray(t[list])) doc.remove(['site', 'terrain', list]);
  if (!isNew) {
    const current = listOf(doc.raw(), list)[i];
    for (const key of Object.keys(current)) if (!(key in entry)) doc.remove(['site', 'terrain', list, i, key]);
    for (const [key, value] of Object.entries(entry)) {
      if (JSON.stringify(current[key]) !== JSON.stringify(value)) doc.set(['site', 'terrain', list, i, key], value);
    }
    return;
  }
  doc.insert(['site', 'terrain', list], i, entry);
}

function report(doc: HouseDocument, list: List, i: number, field?: string): Record<string, unknown> {
  const t = normalized(doc, field);
  const c = t?.[list][i];
  if (!c) return fail(`the ${WHAT[list]} was not written`, field);
  if (list === 'points') { const p = c as Terrain['points'][number]; return { id: p.uid, name: p.name, src: p.src, at: p.at, h: p.h }; }
  const l = c as Terrain['lines'][number];
  return { id: l.uid, name: l.name, src: l.src, points: l.points.length, h: l.h, closed: l.closed, flat: l.flat };
}

function setTerrain(doc: HouseDocument, c: TerrainCommand, len: Len): Record<string, unknown> {
  const keys = TERRAIN_SET_FIELDS.filter((k) => c[k] !== undefined);
  if (!keys.length) fail(`give a setting to change: ${TERRAIN_SET_FIELDS.join(', ')}`, 'terrain');
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const v = c[k];
    if (v === null) { out[k] = null; continue; }
    if (k === 'sculpt') fail('sculpt: null takes the sculpting away; terrain.sculpt adds to it', k);
    if (k === 'corners') {
      if (!Array.isArray(v) || v.length !== 4) fail('corners is four heights [sw, se, ne, nw]: metres above the garden\'s level at the plot\'s corners', k);
      out[k] = (v as unknown[]).map((x) => r3(len(x, k, true)));
    } else if (k === 'step') {
      const s = r3(len(v, k));
      if (s < TERRAIN_LIMITS.step[0] || s > TERRAIN_LIMITS.step[1]) fail(`step is the grid's spacing, ${TERRAIN_LIMITS.step[0]} to ${TERRAIN_LIMITS.step[1]} m`, k);
      out[k] = s;
    } else {
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) fail('tension is a number from 0 (smoothest) to 1 (tight, no overshoot)', k);
      out[k] = v;
    }
  }
  if (keys.some((k) => out[k] !== null)) ensure(doc);
  for (const k of keys) {
    const t = terrainOf(doc.raw());
    if (out[k] === null) { if (t && t[k] !== undefined) doc.remove(['site', 'terrain', k]); }
    else doc.set(['site', 'terrain', k], out[k]);
  }
  tidy(doc);
  const t = normalized(doc, keys[0]);
  return { fields: out, terrain: t ? { corners: t.corners, step: t.step, tension: t.tension, points: t.points.length, lines: t.lines.filter((l) => !l.derived).length } : null };
}

/** terrain.sculpt: one stroke, merged into the offsets the earlier ones left. */
function sculpt(doc: HouseDocument, c: TerrainCommand, len: Len): Record<string, unknown> {
  const brush = c.brush as Brush;
  if (!BRUSHES.includes(brush)) fail(`brush is one of ${BRUSHES.join(', ')}`, 'brush');
  let house;
  try { house = doc.house(); } catch (e) { return fail((e as Error).message, 'points'); }
  const [x0, y0, x1, y1] = house.site.plot;
  if (!Array.isArray(c.points) || !c.points.length || c.points.length > TERRAIN_LIMITS.path) fail(`points is the stroke's path: 1 to ${TERRAIN_LIMITS.path} [x, y] inside the plot`, 'points');
  const points = (c.points as unknown[]).map((p) => {
    const q = point(p, 'points', len);
    if (q[0] < x0 - 1e-6 || q[0] > x1 + 1e-6 || q[1] < y0 - 1e-6 || q[1] > y1 + 1e-6) fail(`points [${q[0]}, ${q[1]}] is outside the plot [${house.site.plot.join(', ')}]`, 'points');
    return q;
  });
  const [rmin, rmax] = TERRAIN_LIMITS.radius;
  const radius = c.radius === undefined ? BRUSH_DEFAULTS.radius : r3(len(c.radius, 'radius'));
  if (!(radius >= rmin && radius <= rmax)) fail(`radius is the brush's, ${rmin} to ${rmax} m`, 'radius');
  const metres = brush === 'raise' || brush === 'lower';
  const strength = c.strength === undefined ? (metres ? BRUSH_DEFAULTS.raise : BRUSH_DEFAULTS.blend) : metres ? r3(len(c.strength, 'strength')) : c.strength as number;
  const most = metres ? TERRAIN_LIMITS.raise : 1;
  if (!(typeof strength === 'number' && strength > 0 && strength <= most)) fail(metres ? `strength is the metres a stroke ${brush}s the ground, above 0 to ${most}` : 'strength is how far a stroke goes, above 0 to 1', 'strength');
  const falloff = c.falloff === undefined ? BRUSH_DEFAULTS.falloff : c.falloff as number;
  if (!(typeof falloff === 'number' && falloff >= 0 && falloff <= 1)) fail('falloff is a number from 0 (a hard edge) to 1 (soft from the centre)', 'falloff');
  if (c.height !== undefined && brush !== 'flatten') fail('height goes with the flatten brush only', 'height');

  const had = house.site.terrain?.sculpt;
  const site = { ...house.site, terrain: house.site.terrain ?? { corners: null, points: [], lines: [], step: TERRAIN_DEFAULTS.step, tension: TERRAIN_DEFAULTS.tension } };
  const cell = had?.cell ?? sculptCell(site);
  const base = solveControls(site);
  const ground = (x: number, y: number) => (base ? groundAt(base, x, y) - site.grade : 0);
  const mask = pinMask(site, walls(site).flat());
  const offsets = offsetsOf(had);
  let height: number | undefined;
  if (brush === 'flatten') {
    const whole = solveTerrain(site);
    height = c.height === undefined ? r3(whole ? groundAt(whole, points[0][0], points[0][1]) - site.grade : 0) : r3(len(c.height, 'height', true));
    if (Math.abs(height) > 1000) fail('height is metres above the garden\'s level', 'height');
  }
  const nodes = applyStroke(site, offsets, cell, { brush, points, radius, strength, falloff, height }, ground, mask);
  if (nodes) writeSculpt(doc, offsets, cell, !!had);
  return { brush, nodes, radius, strength, ...(height === undefined ? {} : { height }) };
}

function writeSculpt(doc: HouseDocument, offsets: ReturnType<typeof offsetsOf>, cell: number, had: boolean): void {
  const rows = rowsOf(offsets, cell);
  if (!rows.length) { if (had) doc.remove(['site', 'terrain', 'sculpt']); tidy(doc); return; }
  ensure(doc);
  if (had && Array.isArray(terrainOf(doc.raw())!.sculpt?.rows)) doc.syncEntries(['site', 'terrain', 'sculpt', 'rows'], rows, 'y');
  else doc.set(['site', 'terrain', 'sculpt'], { cell, rows });
  normalized(doc, 'points');
}

/** terrain.set-height: the handle's absolute height (site.grade + h) becomes z, or the expression worked on its current height. */
function setHeight(doc: HouseDocument, c: TerrainCommand, aliases: Aliases, len: Len): { change: Record<string, unknown>; target: TerrainTarget } {
  const key = c.handle;
  if (typeof key !== 'string' || !key) fail('handle is a spot height or contour line: its uid or name', 'handle');
  const t = normalized(doc, 'handle');
  const grade = doc.house().site.grade;
  const pi = t?.points.findIndex((p) => p.uid === key || p.name === key) ?? -1;
  const li = pi >= 0 ? -1 : t?.lines.findIndex((l) => l.uid === key || l.name === key) ?? -1;
  if (pi < 0 && li < 0) {
    if (typeof key === 'string' && (key.startsWith('@') || key.startsWith('site.terrain.'))) {
      const list: List = key.includes('lines') ? 'lines' : key.startsWith('@') && aliases.get(key)?.kind === 'terrain.line' ? 'lines' : 'points';
      const i = at(doc, list, key, aliases);
      return apply(doc, list, i, c, len, grade);
    }
    return fail(`there is no spot height or contour line '${key}'`, 'handle');
  }
  return apply(doc, pi >= 0 ? 'points' : 'lines', pi >= 0 ? pi : li, c, len, grade);
}

function apply(doc: HouseDocument, list: List, i: number, c: TerrainCommand, len: Len, grade: number) {
  const cur = listOf(doc.raw(), list)[i];
  if (!isObj(cur)) fail('the handle is not in the file (a derived pad is not editable)', 'handle');
  const abs = grade + (cur.h as number);
  const v = c.expression ?? c.z;
  if (v === undefined || v === null) fail('give z (metres) or expression (e.g. "+30 cm")', 'z');
  let z: number;
  if (typeof v === 'string') {
    const r = evalLength(v, { signed: true, current: abs });
    if (!r.ok) return fail(`${c.expression !== undefined ? 'expression' : 'z'}: ${r.message}`, 'z');
    z = r.metres;
  } else z = len(v, 'z', true);
  const h = r3(z - grade);
  if (h !== cur.h && cur.source !== undefined) doc.remove(['site', 'terrain', list, i, 'source']);   // the person's own from now on
  doc.set(['site', 'terrain', list, i, 'h'], h);
  return { change: { ...report(doc, list, i, 'z'), z: r3(grade + h) }, target: { kind: KIND[list], i } };
}

export function terrainCommand(doc: HouseDocument, c: TerrainCommand, aliases: Aliases, len: Len): { change: Record<string, unknown>; target?: TerrainTarget } {
  if (c.op === 'terrain.set-height') return setHeight(doc, c, aliases, len);
  if (c.op === 'terrain.set') return { change: setTerrain(doc, c, len) };
  if (c.op === 'terrain.sculpt') return { change: sculpt(doc, c, len) };
  if (c.op === 'terrain.level') return level(doc, c, len);
  const m = /^terrain\.(point|line)\.(add|set|delete)$/.exec(c.op);
  if (!m) return fail(`unknown op ${c.op}`, 'op');
  const list: List = m[1] === 'point' ? 'points' : 'lines';
  const fields = list === 'points' ? TERRAIN_POINT_FIELDS : TERRAIN_LINE_FIELDS;
  switch (m[2]) {
    case 'add': {
      const i = listOf(doc.raw(), list).length;
      write(doc, list, i, entryOf(c, {}, list, len), true);
      return { change: report(doc, list, i), target: { kind: KIND[list], i } };
    }
    case 'set': {
      const i = at(doc, list, c[m[1]], aliases);
      if (!fields.some((k) => k !== 'id' && c[k] !== undefined)) fail(`give a field to set: ${fields.filter((k) => k !== 'id').join(', ')}`, m[1]);
      const cur = listOf(doc.raw(), list)[i], entry = entryOf(c, cur, list, len);
      // an imported height that is changed by hand is the person's own: the next file leaves it (#385)
      if (c.source === undefined && ['at', 'points', 'h', 'closed', 'flat'].some((k) => JSON.stringify(entry[k]) !== JSON.stringify(cur[k]))) delete entry.source;
      write(doc, list, i, entry, false);
      return { change: report(doc, list, i, fields.find((k) => c[k] !== undefined)), target: { kind: KIND[list], i } };
    }
    default: {
      const i = at(doc, list, c[m[1]], aliases);
      const name = listOf(doc.raw(), list)[i]?.name;
      if (listOf(doc.raw(), list).length === 1) doc.remove(['site', 'terrain', list]);
      else doc.remove(['site', 'terrain', list, i]);
      tidy(doc);
      for (const [k, t] of aliases) {
        if (t.kind !== KIND[list]) continue;
        if (t.i === i) aliases.delete(k); else if (t.i > i) aliases.set(k, { ...t, i: t.i - 1 });
      }
      return { change: { name, src: `site.terrain.${list}[${i}]` } };
    }
  }
}

/** The outline an area feature names (its uid, name or "site.features[i]"). */
function featureOutline(doc: HouseDocument, v: unknown): { points: [number, number][]; name: string } {
  if (typeof v !== 'string' || !v) return fail('feature is an area feature\'s uid, name or "site.features[0]"', 'feature');
  let fs: any[] = [];
  try { fs = doc.house().site.features ?? []; } catch (e) { fail((e as Error).message, 'feature'); }
  const m = /^site\.features\[(\d+)\]$/.exec(v);
  const f = m ? fs[Number(m[1])] : fs.find((x) => x.uid === v || x.name === v);
  if (!f) return fail(`there is no garden feature '${v}'`, 'feature');
  if (f.shape !== 'area') return fail(`'${f.name}' is a line; level an area (a paving, lawn, terrace...)`, 'feature');
  return { points: (f.points as [number, number][]).map((p) => [r3(p[0]), r3(p[1])]), name: String(f.name) };
}

/** The ground's mean height over an outline (its corners and its middle), above grade. */
export function groundOver(doc: HouseDocument, pts: [number, number][]): number {
  let site;
  try { site = doc.house().site; } catch (e) { return fail((e as Error).message, 'points'); }
  const grid = site.terrain && solveTerrain(site);
  if (!grid) return 0;
  const mid: [number, number] = [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
  const at = [...pts, mid].map((p) => groundAt(grid, p[0], p[1]) - site.grade);
  return r3(at.reduce((a, b) => a + b, 0) / at.length);
}

const sameRing = (a: [number, number][], b: unknown): boolean => {
  if (!Array.isArray(b) || b.length !== a.length) return false;
  const k = b.findIndex((q: any) => Math.abs(q[0] - a[0][0]) < 1e-3 && Math.abs(q[1] - a[0][1]) < 1e-3);
  if (k < 0) return false;
  const fwd = a.every((p, i) => { const q = b[(k + i) % b.length]; return Math.abs(q[0] - p[0]) < 1e-3 && Math.abs(q[1] - p[1]) < 1e-3; });
  const back = a.every((p, i) => { const q = b[(k - i + b.length) % b.length]; return Math.abs(q[0] - p[0]) < 1e-3 && Math.abs(q[1] - p[1]) < 1e-3; });
  return fwd || back;
};

function level(doc: HouseDocument, c: TerrainCommand, len: Len) {
  if ((c.points === undefined) === (c.feature === undefined)) fail('give points (an outline) or feature (an area feature), one of them', c.points === undefined ? 'points' : 'feature');
  let pts: [number, number][], name: string | undefined;
  if (c.feature !== undefined) ({ points: pts, name } = featureOutline(doc, c.feature));
  else {
    if (!Array.isArray(c.points) || c.points.length < 3) fail('points is an outline of three or more [x, y] inside the plot', 'points');
    pts = (c.points as unknown[]).map((p) => point(p, 'points', len));
  }
  const lines = listOf(doc.raw(), 'lines');
  const i = lines.findIndex((l) => isObj(l) && l.closed === true && l.flat === true && sameRing(pts, l.points));
  // a pad already there keeps its height unless one is given (it may be the owner's own)
  if (i >= 0 && (c.h === undefined || c.h === null)) return { change: { ...report(doc, 'lines', i, 'h'), kept: true }, target: { kind: KIND.lines, i } };
  const h = c.h === undefined || c.h === null ? groundOver(doc, pts) : r3(len(c.h, 'h', true));
  if (i >= 0) {
    if (lines[i].h !== h || lines[i].source !== undefined) {
      if (lines[i].source !== undefined) doc.remove(['site', 'terrain', 'lines', i, 'source']);
      doc.set(['site', 'terrain', 'lines', i, 'h'], h);
    }
    return { change: { ...report(doc, 'lines', i, 'h'), kept: true }, target: { kind: KIND.lines, i } };
  }
  const entry: Record<string, unknown> = {};
  if (typeof c.name === 'string' && c.name.trim()) entry.name = c.name.trim();
  else if (name) entry.name = `${name} pad`;
  Object.assign(entry, { points: pts, h, closed: true, flat: true });
  const n = lines.length;
  write(doc, 'lines', n, entry, true);
  return { change: report(doc, 'lines', n, 'points'), target: { kind: KIND.lines, i: n } };
}

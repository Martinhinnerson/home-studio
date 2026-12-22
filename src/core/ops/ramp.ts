// Ramps as commands (#122): ramp.add, ramp.set and ramp.delete on site.ramps: a sloping drive down to a
// garage door between retaining walls (src/core/outbuild.ts reads it, src/geom/outbuild.ts builds it).
// Identity: a ramp is its uid (site:ramp:<name>, or its id), its name, "site.ramps[i]" or an alias.
import type { HouseDocument } from '../document.ts';
import { normalize } from '../normalize.ts';
import type { Ramp } from '../spec.ts';
import { OpError } from '../edit-ops.ts';
import { rampLength, rampSlope } from '../outbuild.ts';
import { Materials } from '../../geom/materials.ts';
import { buildOutbuild } from '../../geom/outbuild.ts';

export type RampCommand = { op: string; [k: string]: unknown };
export type RampTarget = { kind: 'ramp'; i: number };
type Aliases = Map<string, { kind: string } & Record<string, any>>;
type Len = (v: unknown, field: string, signed?: boolean) => number;

const fail = (message: string, field?: string): never => { throw new OpError(message, field); };
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

export const RAMP_FIELDS = ['name', 'id', 'points', 'levels', 'from', 'to', 'slope', 'width', 'material', 'walls', 'wall_height', 'wall_thickness', 'wall_material', 'wall_sides', 'entity'];
const ORDER = ['name', 'id', 'points', 'levels', 'width', 'material', 'walls', 'entity'];

export const RAMP_COMMANDS = [
  { op: 'ramp.add', fields: RAMP_FIELDS,
    summary: 'add a ramp: a drive sloping down between retaining walls (to a garage door below the garden). points: its centre line from the top end down (2 or more); the surface\'s heights above the garden\'s level as levels (one per point), or from (default 0) and to, or from and slope (percent, down along the line); a flat part is two points at one level. width (3, between the walls), material (pavers), wall_height (0.3 above the ground beside it), wall_thickness (0.2), wall_material (concrete), wall_sides both|left|right, walls: false for none. Alias names it',
    example: '{"op":"ramp.add","name":"Driveway ramp","points":[[-6.8,-0.65],[-0.6,-0.65],[1.2,-0.65]],"levels":[0,-1.8,-1.8],"width":3.7,"wall_height":0.3,"as":"ramp"}' },
  { op: 'ramp.set', fields: ['ramp', ...RAMP_FIELDS.filter((k) => k !== 'id')],
    summary: 'change a ramp (its uid, name, "site.ramps[i]" or alias): any key of ramp.add; new points keep the levels when the count is the same, else give levels, to or slope; null removes a key (back to the default)',
    example: '{"op":"ramp.set","ramp":"Driveway ramp","width":3.4,"wall_height":0.4}' },
  { op: 'ramp.delete', fields: ['ramp'], summary: 'delete a ramp', example: '{"op":"ramp.delete","ramp":"Driveway ramp"}' },
];

const rampsOf = (raw: any): any[] => (Array.isArray(raw?.site?.ramps) ? raw.site.ramps : []);

function rampAt(doc: HouseDocument, v: unknown, aliases: Aliases): number {
  if (typeof v !== 'string' || !v) return fail('ramp is a ramp\'s uid, name, "site.ramps[0]" or an alias', 'ramp');
  if (v.startsWith('@')) {
    const t = aliases.get(v);
    if (!t || t.kind !== 'ramp') fail(`${v} is not a ramp alias from this batch`, 'ramp');
    return t!.i as number;
  }
  const m = /^site\.ramps\[(\d+)\]$/.exec(v);
  const list = rampsOf(doc.raw());
  if (m) { if (!isObj(list[Number(m[1])])) fail(`there is no ramp ${v}`, 'ramp'); return Number(m[1]); }
  let rs: Ramp[] = [];
  try { rs = normalize(doc.raw()).site.ramps ?? []; } catch (e) { fail((e as Error).message, 'ramp'); }
  const i = rs.findIndex((r) => r.uid === v || r.name === v);
  if (i < 0) fail(`there is no ramp '${v}'${rs.length ? `; the ramps are ${rs.map((r) => r.name).join(', ')}` : ''}`, 'ramp');
  return i;
}

/** The entry's keys from a command over the one there (`cur`). */
function entryOf(c: RampCommand, cur: Record<string, any>, len: Len): Record<string, unknown> {
  const out: Record<string, unknown> = { ...cur };
  const put = (k: string, f: (v: unknown) => unknown) => { if (c[k] === null) delete out[k]; else if (c[k] !== undefined) out[k] = f(c[k]); };
  put('name', (v) => { if (typeof v !== 'string' || !v.trim()) fail('name is a non-empty text', 'name'); return (v as string).trim(); });
  put('id', (v) => { if (typeof v !== 'string' || !/^[\w:.-]{1,60}$/.test(v)) fail('id is a short id (letters, digits, _ : . -)', 'id'); return v; });
  put('points', (v) => {
    if (!Array.isArray(v) || v.length < 2) fail('points is its centre line: at least two [x, y], from the top end down', 'points');
    return (v as unknown[]).map((p) => { if (!Array.isArray(p) || p.length !== 2) fail('points is a list of [x, y] in metres', 'points'); const q = p as unknown[]; return [r3(len(q[0], 'points', true)), r3(len(q[1], 'points', true))]; });
  });
  put('width', (v) => { const w = r3(len(v, 'width')); if (w < 0.5) fail('width is at least 0.5 m', 'width'); return w; });
  put('material', (v) => { if (typeof v !== 'string' || !v) fail('material is a material id or "#rrggbb"', 'material'); return v; });
  put('entity', (v) => { if (typeof v !== 'string' || !/^[a-z_]+\.[a-z0-9_]+$/.test(v)) fail('entity is an entity id (cover.garage_door)', 'entity'); return v; });
  const pts = out.points as [number, number][] | undefined;
  if (!pts) fail('give points: its centre line from the top end down', 'points');
  // the levels: given, or from the ends' heights, or from a slope; else the old ones when the points still match
  const given = ['levels', 'to', 'slope'].filter((k) => c[k] !== undefined && c[k] !== null);
  if (given.length > 1) fail(`give one of levels, to, slope (not ${given.join(' and ')})`, given[1]);
  const cum = [0];
  for (let k = 1; k < pts!.length; k++) cum.push(cum[k - 1] + Math.hypot(pts![k][0] - pts![k - 1][0], pts![k][1] - pts![k - 1][1]));
  const L = cum[cum.length - 1] || 1;
  const old = Array.isArray(cur.levels) ? cur.levels as number[] : null;
  const from = c.from !== undefined && c.from !== null ? r3(len(c.from, 'from', true)) : old ? old[0] : 0;
  if (c.levels !== undefined && c.levels !== null) {
    if (!Array.isArray(c.levels) || c.levels.length !== pts!.length) fail(`levels: one height per point (${pts!.length}), metres above the garden's level`, 'levels');
    out.levels = (c.levels as unknown[]).map((v) => r3(len(v, 'levels', true)));
  } else if (c.to !== undefined && c.to !== null) {
    const to = r3(len(c.to, 'to', true));
    out.levels = cum.map((s) => r3(from + ((to - from) * s) / L));
  } else if (c.slope !== undefined && c.slope !== null) {
    if (typeof c.slope !== 'number' || !(c.slope > 0 && c.slope <= 100)) fail('slope is percent down along the line, above 0 and up to 100', 'slope');
    out.levels = cum.map((s) => r3(from - ((c.slope as number) / 100) * s));
  } else if (c.from !== undefined && old && old.length === pts!.length) {
    out.levels = old.map((v) => r3(v - old[0] + from));
  } else if (!old || old.length !== pts!.length) fail('give levels (a height per point), to (the low end\'s height) or slope (percent)', 'levels');
  delete out.from; delete out.to;
  // the walls
  const wk: [string, string][] = [['wall_height', 'height'], ['wall_thickness', 'thickness'], ['wall_material', 'material'], ['wall_sides', 'sides']];
  if (c.walls === false) { out.walls = false; if (wk.some(([k]) => c[k] !== undefined)) fail('walls: false has no wall keys', 'walls'); }
  else {
    let w: Record<string, unknown> = isObj(cur.walls) ? { ...cur.walls } : {};
    if (c.walls === true || c.walls === null) w = {};
    else if (isObj(c.walls)) w = { ...w, ...c.walls };
    else if (c.walls !== undefined) fail('walls is false (none), true, or {height, thickness, material, sides}', 'walls');
    for (const [k, key] of wk) {
      if (c[k] === null) delete w[key];
      else if (c[k] !== undefined) {
        if (key === 'sides') { if (!['both', 'left', 'right'].includes(c[k] as string)) fail('wall_sides is both, left or right (looking down the ramp)', k); w[key] = c[k]; }
        else if (key === 'material') { if (typeof c[k] !== 'string' || !c[k]) fail(`${k} is a material id or "#rrggbb"`, k); w[key] = c[k]; }
        else w[key] = r3(len(c[k], k));
      }
    }
    if (Object.keys(w).length) out.walls = w; else if (cur.walls === false && c.walls === undefined && !wk.some(([k]) => c[k] !== undefined)) out.walls = false; else delete out.walls;
  }
  const ordered: Record<string, unknown> = {};
  for (const k of ORDER) if (out[k] !== undefined) ordered[k] = out[k];
  for (const [k, v] of Object.entries(out)) if (ordered[k] === undefined && v !== undefined) ordered[k] = v;
  return ordered;
}

function check(doc: HouseDocument, i: number, field?: string): Record<string, unknown> {
  let r: Ramp;
  try {
    const house = normalize(doc.raw());
    r = house.site.ramps![i];
    buildOutbuild(house, new Materials(house.materials));   // an unknown material is refused here, not in the editor's build
  } catch (e) { return fail((e as Error).message, field); }
  return { id: r.uid, name: r.name, src: r.src, length: r3(rampLength(r)), drop: r3(r.levels[0] - r.levels[r.levels.length - 1]), slope: rampSlope(r), width: r.width };
}

/** Write entry i of site.ramps (insert when it is new). */
function write(doc: HouseDocument, i: number, entry: Record<string, unknown>, isNew: boolean): void {
  const raw = doc.raw();
  if (raw.site?.ramps !== undefined && !Array.isArray(raw.site.ramps)) doc.remove(['site', 'ramps']);
  if (!isNew) {
    if (rampsOf(doc.raw()).length === 1) doc.remove(['site', 'ramps']);
    else doc.remove(['site', 'ramps', i]);
  }
  doc.insert(['site', 'ramps'], i, entry);
}

export function rampCommand(doc: HouseDocument, c: RampCommand, aliases: Aliases, len: Len): { change: Record<string, unknown>; target?: RampTarget } {
  switch (c.op) {
    case 'ramp.add': {
      const i = rampsOf(doc.raw()).length;
      const entry = entryOf(c, { name: 'Ramp' }, len);
      write(doc, i, entry, true);
      return { change: check(doc, i), target: { kind: 'ramp', i } };
    }
    case 'ramp.set': {
      const i = rampAt(doc, c.ramp, aliases);
      if (!RAMP_FIELDS.some((k) => c[k] !== undefined)) fail(`give a field to set: ${RAMP_FIELDS.join(', ')}`, 'ramp');
      const entry = entryOf(c, rampsOf(doc.raw())[i], len);
      write(doc, i, entry, false);
      return { change: check(doc, i, RAMP_FIELDS.find((k) => c[k] !== undefined)), target: { kind: 'ramp', i } };
    }
    case 'ramp.delete': {
      const i = rampAt(doc, c.ramp, aliases);
      const name = rampsOf(doc.raw())[i]?.name;
      if (rampsOf(doc.raw()).length === 1) doc.remove(['site', 'ramps']);
      else doc.remove(['site', 'ramps', i]);
      for (const [k, t] of aliases) {
        if (t.kind !== 'ramp') continue;
        if (t.i === i) aliases.delete(k); else if (t.i > i) aliases.set(k, { ...t, i: t.i - 1 });
      }
      return { change: { name, src: `site.ramps[${i}]` } };
    }
  }
  return fail(`unknown op ${c.op}`, 'op');
}

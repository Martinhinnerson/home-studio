// stair.add, stair.set and stair.delete (#120): stairs through the document, so the editor's Stair
// tool and `home-studio edit` share them. A stair is "<floor>.stairs[k]". Same rules as edit-ops.ts:
// validate, change the file through the document (comments and order stay), throw OpError and leave
// the caller to drop the staged text. A stair climbs to the next floor up unless `rise` is given; the
// result carries warnings about steep, shallow or uneven steps and a top that misses the floor above.
import type { HouseDocument, Path } from '../document.ts';
import { HouseError } from '../normalize.ts';
import type { House, Stair } from '../spec.ts';
import { OpError, floorIndex } from '../edit-ops.ts';
import { stairChecks, stairLayout, FLOOR_STRUCTURE } from '../../geom/stair-layout.ts';
import { stackOf } from '../outbuild.ts';
import { componentProblem, railingComponentProblem } from '../components.ts';

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const MATERIAL = /^(#[0-9a-fA-F]{6}|[A-Za-z][\w-]*)$/;

export interface StairT { fi: number; k: number }
export const STAIR_REF = /^([^.\s]+)\.stairs\[(\d+)\]$/;
/** Every key a stair has in the file, in the order stair.add writes them. */
export const STAIR_KEYS = ['rect', 'up', 'shape', 'turn', 'width', 'landing', 'winders', 'degrees', 'pole', 'z', 'rise', 'steps', 'flights', 'material', 'railing', 'railing_material', 'under', 'under_material', 'component'] as const;
/** The fields given in metres (lengths: numbers or text like "90 cm"). */
export const STAIR_LENGTHS = ['width', 'landing', 'pole', 'z', 'rise'] as const;
/** stair.add's fields besides `floor`: the keys, and `to` (the floor it climbs to). */
export const STAIR_ADD_FIELDS = [...STAIR_KEYS, 'to'] as const;
export const STAIR_SET_FIELDS = [...STAIR_KEYS, 'to'] as const;

export type StairFields = Partial<Record<(typeof STAIR_KEYS)[number], unknown>> & { to?: string | null };

export const stairSrc = (raw: any, t: StairT) => `${raw.floors[t.fi].id}.stairs[${t.k}]`;
const stairPath = (t: StairT): Path => ['floors', t.fi, 'stairs', t.k];

export function parseStairRef(raw: any, s: string, field = 'stair'): StairT {
  const m = STAIR_REF.exec(s);
  if (!m) throw new OpError(`expected a stair like "ground.stairs[0]" (inspect --kind stair), not '${s}'`, field);
  const fi = floorIndex(raw, m[1]), k = Number(m[2]);
  if (!isObj(raw.floors[fi].stairs?.[k])) throw new OpError(`there is no stair ${s}`, field);
  return { fi, k };
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The floor `to` (or the next one up) over floor fi: its id and how far above fi's level it is. */
export function floorAbove(h: House, fi: number, to?: string): { id: string; gap: number } | undefined {
  const z = h.floors[fi].z;
  if (to !== undefined) {
    const f = h.floors.find((x) => x.id === to);
    if (!f) throw new OpError(`there is no floor '${to}'`, 'to');
    if (!(f.z > z)) throw new OpError(`floor ${to} is not above floor ${h.floors[fi].id}`, 'to');
    return { id: f.id, gap: f.z - z };
  }
  const above = stackOf(h.floors, h.floors[fi]).filter((f) => f.z > z + 1e-6).sort((a, b) => a.z - b.z)[0];   // within its own building (#122)
  return above && { id: above.id, gap: above.z - z };
}

function check(f: StairFields) {
  const bad = (field: string, msg: string): never => { throw new OpError(msg, field); };
  if (f.rect !== undefined) {
    const r = f.rect as number[];
    if (!Array.isArray(r) || r.length !== 4 || !r.every(Number.isFinite)) bad('rect', 'rect is [x0, y0, x1, y1] in metres');
    if (!(r[2] > r[0] && r[3] > r[1])) bad('rect', 'rect is [x0, y0, x1, y1] with x1 > x0 and y1 > y0');
  }
  if (f.up != null && !['n', 's', 'e', 'w'].includes(f.up as string)) bad('up', 'up is n, s, e or w: the way you walk going up');
  if (f.shape != null && !['straight', 'l', 'u', 'spiral'].includes(f.shape as string)) bad('shape', 'shape is straight, l, u or spiral');
  if (f.turn != null && f.turn !== 'left' && f.turn !== 'right') bad('turn', 'turn is left or right: the way it turns going up');
  if (f.railing != null && !['left', 'right', 'both', 'none'].includes(f.railing as string) && !(isObj(f.railing) && f.railing.component !== undefined)) bad('railing', 'railing is left, right, both or none, or {component: <railing component>, side: left|right|both}');
  // a single step is a straight stair's (a step up onto a deck, #793); one that turns or has a landing needs two
  const least = f.shape === 'l' || f.shape === 'u' || f.landing != null ? 2 : 1;
  if (f.steps != null && !(Number.isInteger(f.steps) && (f.steps as number) >= least && (f.steps as number) <= 100)) bad('steps', `steps is a whole number, ${least} to 100`);
  if (f.flights != null) {
    const n = f.shape === 'l' || f.shape === 'u' || f.landing != null ? 2 : 1;
    const fl = f.flights as unknown[];
    if (!Array.isArray(fl) || !fl.every((c) => Number.isInteger(c) && (c as number) >= (f.winders === undefined || f.winders ? 0 : 1))) bad('flights', 'flights is a list of whole step counts, 1 or more, one per flight');
    if (f.shape !== undefined && fl.length !== n) bad('flights', `flights needs ${n} entr${n > 1 ? 'ies' : 'y'}, one per flight (a straight stair has 1, with a landing or an l or u shape 2)`);
  }
  if (f.winders != null && !(Number.isInteger(f.winders) && (f.winders as number) >= 2 && (f.winders as number) <= 12)) bad('winders', 'winders is how many wedge steps the stair turns on: 2 to 6 for an l stair, an even number from 4 to 12 for a u stair');
  if (f.degrees != null && !((f.degrees as number) >= 90 && (f.degrees as number) <= 1080)) bad('degrees', 'degrees is how far a spiral stair turns, 90 to 1080 (once round is 360)');
  for (const k of ['width', 'landing', 'pole', 'rise'] as const) if (f[k] != null && !((f[k] as number) > 0)) bad(k, `${k} must be more than 0`);
  if (f.z != null && !Number.isFinite(f.z)) bad('z', 'z is a height in metres');
  if (f.under != null && f.under !== 'solid' && !((f.under as number) > 0)) bad('under', 'under is solid or a depth in metres');
  for (const k of ['material', 'railing_material', 'under_material'] as const) if (f[k] != null && (typeof f[k] !== 'string' || !MATERIAL.test(f[k] as string))) bad(k, `${k} is a material id or "#rrggbb"`);
}

/** A stair's `component` (a stair component, #222) and a railing mapping's (a railing component). */
function componentChecks(raw: any, f: StairFields) {
  if (f.component != null) { const why = componentProblem(raw, f.component, 'stair'); if (why) throw new OpError(why, 'component'); }
  const rc = railingComponentProblem(raw, f.railing);
  if (rc) throw new OpError(rc, 'railing');
}

/** Tidy a stair entry after a change: the keys its shape does not take go, an l or u stair gets a
 *  turn, defaults are not written. Returns the entry in STAIR_KEYS order. */
function tidy(e: Record<string, any>): Record<string, any> {
  const shape = e.shape ?? 'straight';
  if (shape === 'straight') { delete e.turn; delete e.width; delete e.shape; }
  else if (!e.turn) e.turn = 'right';
  if (shape === 'l' || e.winders) delete e.landing;
  if (shape === 'straight' || shape === 'spiral') delete e.winders;
  if (shape === 'spiral') {
    delete e.width; delete e.landing; delete e.flights;
    // the railing goes with the outer edge: the other side is the pole's
    const out = e.turn === 'left' ? 'right' : 'left';
    if (typeof e.railing === 'string' && e.railing !== 'none') e.railing = out;
    else if (isObj(e.railing) && e.railing.side && e.railing.side !== 'none') e.railing = { ...e.railing, side: out };
  } else { delete e.degrees; delete e.pole; delete e.well_shape; }
  // a stair that follows a component (#222) may take its railing or under from it: its own materials stay
  if (e.railing === 'none' || (!e.railing && !e.component)) { delete e.railing; delete e.railing_material; }
  if (e.under == null && !e.component) { delete e.under; delete e.under_material; }
  if (e.up === 'n') delete e.up;
  if (e.z === 0) delete e.z;
  const out: Record<string, any> = {};
  for (const k of STAIR_KEYS) if (e[k] !== undefined && e[k] !== null) out[k] = typeof e[k] === 'number' && k !== 'steps' ? r3(e[k]) : e[k];
  for (const k of Object.keys(e)) if (!(STAIR_KEYS as readonly string[]).includes(k) && e[k] !== undefined) out[k] = e[k];   // keys this op does not know stay
  return out;
}

function house(doc: HouseDocument): House {
  try { return doc.house(); } catch (e) {
    if (e instanceof HouseError) throw new OpError(e.message);
    throw e;
  }
}

/** What a stair is like as walked, and the warnings (see stairChecks). */
export function stairSummary(h: House, fi: number, k: number, to?: string) {
  const st: Stair = h.floors[fi].stairs[k];
  const L = stairLayout(st, h.floors[fi].height);
  const above = floorAbove(h, fi, to), wedge = L.parts.find((p) => p.wedges);
  const warnings = stairChecks(st, h.floors[fi].height, above);
  if (!above && st.rise === undefined) warnings.push(`no floor above ${h.floors[fi].id}: it rises the floor's height + ${FLOOR_STRUCTURE} (${r3(L.rise)} m)`);
  return {
    rise: r3(L.rise), steps: L.steps, riser: r3(L.riser),
    going: L.parts.filter((p) => p.flight).map((p) => r3(p.going ?? 0)),
    ...(wedge ? { walking_line: r3(wedge.going ?? 0) } : {}),        // the wedge steps' depth there
    ...(above ? { to: above.id } : {}),
    ...(warnings.length ? { warnings } : {}),
  };
}

/** The rise that takes a stair from z on floor fi to the floor `to` (or the next one up). */
function riseTo(h: House, fi: number, z: number, to?: string): number | undefined {
  const above = floorAbove(h, fi, to);
  if (!above) return undefined;
  const rise = above.gap - z;
  if (!(rise > 0.05)) throw new OpError(`it starts at ${r3(z)} m, at or above floor ${above.id} (${r3(above.gap)} m up)`, 'z');
  return r3(rise);
}

/** stair.add: a stair on floor fi from rect, up the way `up`, climbing to the floor `to` (the next one up). */
export function addStair(doc: HouseDocument, fi: number, f: StairFields) {
  if (f.rect === undefined) throw new OpError('give the stair\'s rect [x0, y0, x1, y1]', 'rect');
  check(f);
  const raw = doc.raw();
  componentChecks(raw, f);
  const e: Record<string, any> = {};
  for (const k of STAIR_KEYS) if (f[k] !== undefined && f[k] !== null) e[k] = f[k];
  if (e.rise === undefined) {
    const rise = riseTo(house(doc), fi, Number(e.z ?? 0), f.to ?? undefined);
    if (rise !== undefined) e.rise = rise;
  } else if (f.to != null) throw new OpError('give rise or to, not both', 'to');
  const list = Array.isArray(raw.floors[fi].stairs) ? raw.floors[fi].stairs : [];
  const k = list.length;
  doc.insert(['floors', fi, 'stairs'], k, tidy(e));
  const h = house(doc);
  return { t: { fi, k }, change: { id: stairSrc(raw, { fi, k }), rect: (e.rect as number[]).map(r3), ...stairSummary(h, fi, k, f.to ?? undefined) } };
}

/** stair.set: change keys (null removes one); `to` sets the rise to reach that floor (or, `to: null`, the next one up). */
export function setStair(doc: HouseDocument, t: StairT, f: StairFields) {
  check(f);
  const raw = doc.raw();
  componentChecks(raw, f);
  const before = raw.floors[t.fi].stairs[t.k];
  const e: Record<string, any> = { ...before };
  const fields: string[] = [];
  for (const k of STAIR_KEYS) {
    if (f[k] === undefined) continue;
    if (f[k] === null) delete e[k]; else e[k] = f[k];
    fields.push(k);
  }
  if (f.flights != null && f.steps === undefined && 'steps' in e) { delete e.steps; fields.push('steps'); }   // the flights' total is the steps
  if (f.to !== undefined) {
    if (f.rise != null) throw new OpError('give rise or to, not both', 'to');
    const rise = riseTo(house(doc), t.fi, Number(e.z ?? 0), f.to ?? undefined);
    if (rise === undefined) throw new OpError(`there is no floor above ${raw.floors[t.fi].id}`, 'to');
    e.rise = rise;
    fields.push('rise');
  } else if (f.z !== undefined && f.rise === undefined && before.rise !== undefined) {
    // a stair that met the floor above still does when it starts higher or lower
    const above = floorAbove(house(doc), t.fi);
    if (above && Math.abs(Number(before.z ?? 0) + Number(before.rise) - above.gap) < 0.005) { e.rise = r3(above.gap - Number(e.z ?? 0)); fields.push('rise'); }
  }
  if (!fields.length) throw new OpError(`give a field to set: ${STAIR_SET_FIELDS.join(', ')}`, 'stair');
  const next = tidy(e);
  const path = stairPath(t);
  for (const k of Object.keys(before)) if (!(k in next)) doc.remove([...path, k]);
  for (const [k, v] of Object.entries(next)) if (JSON.stringify(before[k]) !== JSON.stringify(v)) doc.set([...path, k], v);
  return { id: stairSrc(raw, t), fields: [...new Set(fields)], ...stairSummary(house(doc), t.fi, t.k) };
}

export function deleteStair(doc: HouseDocument, t: StairT) {
  const raw = doc.raw();
  const id = stairSrc(raw, t), own = raw.floors[t.fi].stairs[t.k]?.id, fl = raw.floors[t.fi].id;
  // the railings that follow it go with it (#764); those that name a later stair of this floor by its place follow it down
  const feats: any[] = Array.isArray(raw.site?.features) ? raw.site.features : [];
  const gone: number[] = [];
  feats.forEach((e, i) => {
    if (!isObj(e) || e.type !== 'railing' || typeof e.stair !== 'string') return;
    if (e.stair === id || (own && e.stair === own)) { gone.push(i); return; }
    const m = STAIR_REF.exec(e.stair);
    if (m && m[1] === fl && Number(m[2]) > t.k) doc.set(['site', 'features', i, 'stair'], `${fl}.stairs[${Number(m[2]) - 1}]`);
  });
  for (const i of gone.reverse()) doc.remove(['site', 'features', i]);
  if (gone.length && !(doc.raw().site.features?.length)) doc.remove(['site', 'features']);
  doc.remove(stairPath(t));
  if (!(raw.floors[t.fi].stairs.length > 1)) doc.remove(['floors', t.fi, 'stairs']);
  return { id, removed: true };
}

// ---- the commands ------------------------------------------------------------------------------

export type StairTarget = { kind: 'stair'; fi: number; k: number };
type Aliases = Map<string, { kind: string; [k: string]: unknown }>;
export type StairCommand = { op: 'stair.add' | 'stair.set' | 'stair.delete'; floor?: string; stair?: string; as?: string; [field: string]: unknown };

/** For COMMANDS in src/app/commands.ts (edit --help). */
export const STAIR_COMMANDS = [
  { op: 'stair.add', fields: ['floor', ...STAIR_ADD_FIELDS], summary: 'add a stair on floor from rect [x0,y0,x1,y1], walking `up` (n|s|e|w) on its first flight; shape straight|l|u (turn left|right, width, landing, or winders: that many wedge steps instead of the landing, l 2-6, u 4-12 even) or spiral (turn, a square rect: its diameter, degrees it turns, default 360, pole diameter; `up` is the way one walks on the first step), z (start above the floor), steps, flights [n per flight, e.g. [6,7]; a landing is the last step of the flight before it; their total, and winders, is steps], railing left|right|both (or {component: <railing component>, side}), under solid|depth, component (a stair component: its materials, under and railing, never its geometry). It climbs to the next floor up (or `to`) unless rise is given; warns about steep, shallow or uneven steps and a top that misses the floor above. Alias names it', example: '{"op":"stair.add","floor":"ground","rect":[3.74,6.52,5.89,8.65],"up":"w","shape":"u","turn":"left","width":1.06,"landing":0.93,"steps":16,"railing":"right","as":"hall"}' },
  { op: 'stair.set', fields: ['stair', ...STAIR_SET_FIELDS], summary: 'change a stair (null removes a key; a shape change drops the keys the new shape does not take, and to spiral needs a square rect; `to` sets the rise to reach that floor; a new z keeps a stair that met the floor above on it)', example: '{"op":"stair.set","stair":"ground.stairs[0]","railing":"both","under":0.2}' },
  { op: 'stair.delete', fields: ['stair'], summary: 'delete a stair', example: '{"op":"stair.delete","stair":"ground.stairs[0]"}' },
];

function stairTarget(doc: HouseDocument, v: unknown, aliases: Aliases): StairT {
  if (typeof v !== 'string' || !v) throw new OpError('stair must be a stair like "ground.stairs[0]"', 'stair');
  if (v.startsWith('@')) {
    const t = aliases.get(v);
    if (!t || t.kind !== 'stair') throw new OpError(`${v} is not a stair alias from this batch`, 'stair');
    return { fi: t.fi as number, k: t.k as number };
  }
  return parseStairRef(doc.raw(), v);
}

/** Parse a command's fields: lengths in metres or text ("90 cm"), the rect's four. */
function fieldsOf(c: StairCommand, len: (v: unknown, field: string, signed?: boolean) => number): StairFields {
  const f: StairFields = {};
  for (const k of STAIR_KEYS) if (c[k] !== undefined) (f as any)[k] = c[k];
  for (const k of STAIR_LENGTHS) if (c[k] !== undefined && c[k] !== null) f[k] = len(c[k], k, k === 'z');
  if (c.rect !== undefined && c.rect !== null) {
    if (!Array.isArray(c.rect) || c.rect.length !== 4) throw new OpError('rect is [x0, y0, x1, y1] in metres', 'rect');
    f.rect = c.rect.map((v) => len(v, 'rect', true));
  }
  if (typeof c.under === 'string' && c.under !== 'solid') f.under = len(c.under, 'under');
  if (c.to !== undefined) {
    if (c.to !== null && (typeof c.to !== 'string' || !c.to)) throw new OpError('to is a floor id', 'to');
    f.to = c.to as string | null;
  }
  return f;
}

/** Run one stair command: the change to report and the target an alias (`as`) names. */
export function stairCommand(doc: HouseDocument, c: StairCommand, aliases: Aliases, len: (v: unknown, field: string, signed?: boolean) => number): { change: Record<string, unknown>; target?: StairTarget } {
  if (c.op === 'stair.add') {
    if (typeof c.floor !== 'string' || !c.floor) throw new OpError('floor must be a floor id', 'floor');
    const fi = floorIndex(doc.raw(), c.floor);
    const r = addStair(doc, fi, fieldsOf(c, len));
    return { change: r.change, target: { kind: 'stair', ...r.t } };
  }
  const t = stairTarget(doc, c.stair, aliases);
  if (c.op === 'stair.set') return { change: setStair(doc, t, fieldsOf(c, len)), target: { kind: 'stair', ...t } };
  const change = deleteStair(doc, t);
  // aliases of this stair go; those after it on its floor shift
  for (const [k, a] of aliases) {
    if (a.kind !== 'stair' || a.fi !== t.fi) continue;
    if (a.k === t.k) aliases.delete(k); else if ((a.k as number) > t.k) aliases.set(k, { ...a, k: (a.k as number) - 1 });
  }
  return { change };
}

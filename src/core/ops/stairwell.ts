// stairwell.set (#132): the opening a stair leaves in the floor it climbs to, and the balustrade
// round it. The opening is automatic (geom/stairwell.ts); this switches it off, or the balustrade
// off, and sets the balustrade's height and material. The keys live on the stair (`well`,
// `well_rail`, `well_rail_height`, `well_rail_material`), so it is "<floor>.stairs[k]" that is set.
// Defaults are not written: `open: true` removes `well`, `rail: true` removes `well_rail`.
import type { HouseDocument } from '../document.ts';
import { HouseError } from '../normalize.ts';
import { OpError } from '../edit-ops.ts';
import { WELL_RAIL, floorReached } from '../../geom/stairwell.ts';
import { parseStairRef, stairSrc, type StairT } from './stair.ts';

const MATERIAL = /^(#[0-9a-fA-F]{6}|[A-Za-z][\w-]*)$/;
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

export interface StairwellFields { open?: boolean; rail?: boolean; height?: number | null; material?: string | null; shape?: 'round' | 'square' | null }
export type StairwellCommand = { op: 'stairwell.set'; stair?: string; open?: unknown; rail?: unknown; height?: unknown; material?: unknown; shape?: unknown; as?: string };

/** For COMMANDS in src/app/commands.ts (edit --help). */
export const STAIRWELL_COMMANDS = [
  { op: 'stairwell.set', fields: ['stair', 'open', 'rail', 'height', 'material', 'shape'], summary: 'the opening a stair leaves in the floor it climbs to (automatic: the floor and room floors over its treads are cut away) and the balustrade round it on that floor: open false closes the floor over the stair; rail false/true removes/restores the balustrade; height (default 0.9 m) and material (default steel; null restores them); shape round (default) or square, over a spiral stair. Reports the floor it opens and the balustrade length', example: '{"op":"stairwell.set","stair":"ground.stairs[0]","rail":true,"height":1.0,"material":"#2b2f33"}' },
];

export function setStairwell(doc: HouseDocument, t: StairT, f: StairwellFields) {
  const raw = doc.raw();
  const before = raw.floors[t.fi].stairs[t.k];
  const path = ['floors', t.fi, 'stairs', t.k];
  const fields: string[] = [];
  const write = (key: string, value: unknown) => {
    if (value === undefined || value === null) { if (key in before) { doc.remove([...path, key]); fields.push(key); } }
    else if (JSON.stringify(before[key]) !== JSON.stringify(value)) { doc.set([...path, key], value); fields.push(key); }
  };
  if (f.height != null && !(f.height > 0 && f.height <= 3)) throw new OpError('height is the balustrade\'s height in metres, up to 3', 'height');
  if (f.material != null && !MATERIAL.test(f.material)) throw new OpError('material is a material id or "#rrggbb"', 'material');
  if (f.shape != null && f.shape !== 'round' && f.shape !== 'square') throw new OpError('shape is round or square', 'shape');
  if (f.shape != null && before.shape !== 'spiral') throw new OpError('only the opening over a spiral stair can be round or square: another stair\'s follows its steps', 'shape');
  if (f.open === undefined && f.rail === undefined && f.height === undefined && f.material === undefined && f.shape === undefined) throw new OpError('give open, rail, height, material or shape', 'stair');
  if (f.open !== undefined) write('well', f.open ? null : false);
  if (f.rail !== undefined) write('well_rail', f.rail ? null : false);
  if (f.height !== undefined) write('well_rail_height', f.height === null || Math.abs(f.height - WELL_RAIL) < 1e-9 ? null : r3(f.height));
  if (f.material !== undefined) write('well_rail_material', f.material);
  if (f.shape !== undefined) write('well_shape', f.shape === 'round' ? null : f.shape);
  let h;
  try { h = doc.house(); } catch (e) { if (e instanceof HouseError) throw new OpError(e.message); throw e; }
  const st = h.floors[t.fi].stairs[t.k];
  const to = floorReached(h.floors, t.fi, st);
  const well = to >= 0 ? h.floors[to].wells?.find((w) => w.src === st.src) : undefined;
  const length = well ? r3(well.rail.reduce((a, [x0, y0, x1, y1]) => a + Math.hypot(x1 - x0, y1 - y0), 0)) : 0;
  return {
    id: stairSrc(raw, t), fields,
    opens: well ? h.floors[to].id : null,
    ...(!well ? { note: to < 0 ? 'this stair does not climb to a floor, so there is no opening' : st.well === false ? 'the opening is off' : 'no tread is under the floor above' } : {}),
    rail: well ? { length, height: well.height, material: well.material ?? 'steel' } : null,
  };
}

/** Run stairwell.set: the change to report and the stair it names (for an alias). */
export function stairwellCommand(doc: HouseDocument, c: StairwellCommand, aliases: Map<string, { kind: string; [k: string]: unknown }>,
  len: (v: unknown, field: string, signed?: boolean) => number): { change: Record<string, unknown>; target: { kind: 'stair'; fi: number; k: number } } {
  if (typeof c.stair !== 'string' || !c.stair) throw new OpError('stair must be a stair like "ground.stairs[0]"', 'stair');
  let t: StairT;
  if (c.stair.startsWith('@')) {
    const a = aliases.get(c.stair);
    if (!a || a.kind !== 'stair') throw new OpError(`${c.stair} is not a stair alias from this batch`, 'stair');
    t = { fi: a.fi as number, k: a.k as number };
  } else t = parseStairRef(doc.raw(), c.stair);
  const bool = (v: unknown, k: string) => {
    if (v !== undefined && typeof v !== 'boolean') throw new OpError(`${k} is true or false`, k);
    return v as boolean | undefined;
  };
  const f: StairwellFields = {
    open: bool(c.open, 'open'), rail: bool(c.rail, 'rail'),
    height: c.height === undefined ? undefined : c.height === null ? null : len(c.height, 'height'),
    material: c.material === undefined ? undefined : c.material === null ? null : String(c.material),
    shape: c.shape === undefined ? undefined : c.shape as 'round' | 'square' | null,
  };
  return { change: setStairwell(doc, t, f), target: { kind: 'stair', ...t } };
}

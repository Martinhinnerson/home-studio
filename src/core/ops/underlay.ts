// underlay.set and underlay.remove (#224): the floor's plan image and its calibration. `underlay.set`
// creates it (image and width needed) or changes the keys given. Defaults are not written.
import type { HouseDocument } from '../document.ts';
import { OpError, floorIndex } from '../edit-ops.ts';
import { parseLength } from '../units.ts';
import { UNDERLAY_OPACITY, cropProblem, normalDeg, sourceProblem, underlayPathProblem } from '../underlay.ts';

export const UNDERLAY_FIELDS = ['image', 'at', 'width', 'rot', 'opacity', 'locked', 'crop', 'source', 'credit'] as const;
export type UnderlayCommand = { op: 'underlay.set' | 'underlay.remove'; floor?: string; [field: string]: unknown };

/** For COMMANDS in src/app/commands.ts (edit --help). */
export const UNDERLAY_COMMANDS = [
  { op: 'underlay.set', fields: ['floor', ...UNDERLAY_FIELDS], summary: 'a plan image to trace over on a floor (editor only, never built or exported): image (PNG, JPEG or WebP path next to the house file), at [x, y] of its centre, width (metres), rot (degrees counter-clockwise), opacity (0.05 to 1, default 0.5), locked, crop [left, top, right, bottom] as fractions cut from the picture\'s edges ([0,0,0,0]: the whole picture; at and width still mean the whole picture), source (the PDF page the picture was made from, like references/plan.pdf#page=2, for information; null removes it, as does another image without one), credit (who made the picture, drawn with it: a map\'s attribution, #693; null removes it, as does another image without one). image may also be map:esri/<z>/<x0>/<y0>/<x1>/<y1>, an aerial photo fetched again each time it is shown (Underlay ▸ From map). image and width are needed the first time; later only what changes', example: '{"op":"underlay.set","floor":"ground","image":"assets/references/plan.png","at":[5,4],"width":12}' },
  { op: 'underlay.remove', fields: ['floor'], summary: 'remove a floor\'s plan image and its calibration (the image file stays)', example: '{"op":"underlay.remove","floor":"ground"}' },
];

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

function metres(v: unknown, field: string, signed: boolean): number {
  if (typeof v === 'number' && Number.isFinite(v) && (signed || v >= 0)) return r3(v);
  if (typeof v === 'string') { const r = parseLength(v, { signed }); if (r.ok) return r3(r.metres); }
  throw new OpError(`${field} must be a length in metres`, field);
}

export function underlayCommand(doc: HouseDocument, c: UnderlayCommand) {
  if (typeof c.floor !== 'string' || !c.floor) throw new OpError('floor is a floor id', 'floor');
  const raw = doc.raw();
  const fi = floorIndex(raw, c.floor);
  const floor = String(raw.floors[fi].id);
  const before = raw.floors[fi].underlay as Record<string, unknown> | undefined;
  const path = ['floors', fi, 'underlay'];
  if (c.op === 'underlay.remove') {
    if (!before) throw new OpError(`floor ${floor} has no underlay`, 'floor');
    doc.remove(path);
    return { floor, removed: before.image };
  }
  const given = UNDERLAY_FIELDS.filter((k) => c[k] !== undefined);
  if (!given.length) throw new OpError(`give ${UNDERLAY_FIELDS.join(', ')}`, 'floor');
  const out: Record<string, unknown> = {};
  for (const k of given) {
    const v = c[k];
    if (k === 'image') {
      const problem = underlayPathProblem(v);
      if (problem) throw new OpError(problem, k);
      out[k] = v;
    } else if (k === 'credit') {
      if (v === null || v === '') { out[k] = undefined; continue; }
      if (typeof v !== 'string' || v.length > 300 || /[\r\n]/.test(v)) throw new OpError('credit is one line of text, at most 300 characters', k);
      out[k] = v;
    } else if (k === 'source') {
      if (v === null || v === '') { out[k] = undefined; continue; }
      const problem = sourceProblem(v);
      if (problem) throw new OpError(problem, k);
      out[k] = v;
    } else if (k === 'at') {
      if (!Array.isArray(v) || v.length !== 2) throw new OpError('at is [x, y] in metres', k);
      out[k] = [metres(v[0], k, true), metres(v[1], k, true)];
    } else if (k === 'width') {
      const w = metres(v, k, false);
      if (!(w >= 0.1 && w <= 10000)) throw new OpError('width is the image\'s width in metres, 0.1 to 10000', k);
      out[k] = w;
    } else if (k === 'rot') {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new OpError('rot is degrees', k);
      out[k] = r3(normalDeg(v));
    } else if (k === 'opacity') {
      if (typeof v !== 'number' || !(v >= 0.05 && v <= 1)) throw new OpError('opacity is 0.05 to 1', k);
      out[k] = r3(v);
    } else if (k === 'crop') {
      const problem = cropProblem(v);
      if (problem) throw new OpError(problem, k);
      out[k] = (v as number[]).map((n) => Math.round(n * 10000) / 10000);
    } else {
      if (typeof v !== 'boolean') throw new OpError('locked is true or false', k);
      out[k] = v;
    }
  }
  const isDefault = (k: string, v: unknown) => ((k === 'source' || k === 'credit') && v === undefined) || (k === 'rot' && v === 0) || (k === 'opacity' && v === UNDERLAY_OPACITY) || (k === 'locked' && v === false)
    || (k === 'crop' && (v as number[] | undefined)?.every((n) => n === 0) === true);
  if (!before) {
    if (out.image === undefined || out.width === undefined) throw new OpError('a new underlay needs image and width', out.image === undefined ? 'image' : 'width');
    out.at ??= [0, 0];
    doc.set(path, Object.fromEntries(UNDERLAY_FIELDS.filter((k) => out[k] !== undefined && !isDefault(k, out[k])).map((k) => [k, out[k]])));
  } else {
    for (const k of given) {
      if (isDefault(k, out[k])) { if (k in before) doc.remove([...path, k]); }
      else if (JSON.stringify(before[k]) !== JSON.stringify(out[k])) doc.set([...path, k], out[k]);
    }
    // where another picture came from is not where this one did
    for (const k of ['source', 'credit'] as const) if (out.image !== undefined && out.image !== before.image && !given.includes(k) && k in before) doc.remove([...path, k]);
  }
  return { floor, fields: out };
}

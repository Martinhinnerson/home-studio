// foundation.set (#379, F3): how the house meets the ground, as one validated op on the house's `foundation:` block.
// Keys given are changed, null removes one. One undo step: it goes through the document like any op.
import type { HouseDocument } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { parseLength } from '../units.ts';

export const FOUNDATION_FIELDS = ['type', 'level', 'axis', 'steps', 'spacing', 'crawl', 'sill', 'slab', 'wall'] as const;
const TYPES = ['slab', 'stepped', 'walkout', 'piers', 'raised'];
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

function len(v: unknown, k: string, o: { signed?: boolean; min?: number; max?: number; above?: boolean } = {}): number {
  let n: number;
  if (typeof v === 'number' && Number.isFinite(v)) n = v;
  else if (typeof v === 'string') { const r = parseLength(v, { signed: true }); if (!r.ok) throw new OpError(`${k}: ${r.message}`, k); n = r.metres; }
  else throw new OpError(`${k} must be a length: metres or text like "15 cm"`, k);
  if (!o.signed && (o.above ? n <= 0 : n < 0)) throw new OpError(`${k} must be ${o.above ? 'above' : 'at least'} 0`, k);
  if (o.max !== undefined && n > o.max) throw new OpError(`${k} must be at most ${o.max} m`, k);
  return r3(n);
}

export function setFoundation(doc: HouseDocument, fields: Record<string, unknown>) {
  const keys = Object.keys(fields).filter((k) => fields[k] !== undefined);
  if (!keys.length) throw new OpError(`give a setting to change: ${FOUNDATION_FIELDS.join(', ')}`, 'foundation');
  const raw = doc.raw();
  if (raw.foundation !== undefined && raw.foundation !== null && !isObj(raw.foundation)) throw new OpError('foundation is not a mapping', 'foundation');
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const v = fields[k];
    if (!(FOUNDATION_FIELDS as readonly string[]).includes(k)) throw new OpError(`foundation.set has no setting '${k}'; use ${FOUNDATION_FIELDS.join(', ')}`, k);
    if (v === null) { if (k === 'type') throw new OpError('type cannot be removed; use type "slab" for the default', k); out[k] = null; continue; }
    switch (k) {
      case 'type': if (typeof v !== 'string' || !TYPES.includes(v)) throw new OpError(`type is one of ${TYPES.join(', ')}`, k); out[k] = v; break;
      case 'axis': if (v !== 'x' && v !== 'y') throw new OpError('axis is x or y', k); out[k] = v; break;
      case 'level': out[k] = len(v, k, { signed: true }); break;
      case 'steps': {
        if (!Array.isArray(v) || !v.every((s) => isObj(s) && s.at !== undefined && s.level !== undefined)) throw new OpError('steps is a list of {at, level}', k);
        out[k] = v.map((s) => ({ at: len(s.at, 'steps.at', { signed: true }), level: len(s.level, 'steps.level', { signed: true }) })).sort((a, b) => a.at - b.at);
        break;
      }
      case 'spacing': out[k] = len(v, k, { above: true }); break;
      case 'crawl': case 'sill': out[k] = len(v, k); break;
      case 'slab': case 'wall': out[k] = len(v, k, { above: true, max: 2 }); break;
    }
  }
  const type = out.type ?? raw.foundation?.type ?? 'slab';
  if (raw.foundation === undefined || raw.foundation === null) {
    doc.set(['foundation'], Object.fromEntries(Object.entries({ type, ...out }).filter(([, v]) => v !== null)));
  } else {
    for (const [k, v] of Object.entries(out)) {
      if (v === null) { if (raw.foundation[k] !== undefined) doc.remove(['foundation', k]); }
      // a step added or taken away: the others are told apart by `at`, so each keeps its own comment
      else if (k === 'steps' && Array.isArray(raw.foundation.steps) && raw.foundation.steps.length !== (v as unknown[]).length) doc.syncEntries(['foundation', k], v as Record<string, unknown>[], 'at');
      else doc.set(['foundation', k], v);
    }
  }
  return { foundation: doc.raw().foundation };
}

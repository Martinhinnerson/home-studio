// What a copy leaves behind (#209, #854): every Home Assistant entity id in an entry, at any depth.
import { DOMAINS, ENTITY_ID } from '../../ha/match.ts';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The entry without anything that names a Home Assistant entity (at any depth) or area; what went is in `dropped`. */
export function unbound(value: any, dropped: string[]): any {
  const entity = (v: unknown) => typeof v === 'string' && ENTITY_ID.test(v) && DOMAINS.has(v.split('.')[0]);
  const walk = (v: any): any => {
    if (entity(v)) { dropped.push(v); return undefined; }
    if (Array.isArray(v)) { const n = dropped.length, out = v.map(walk).filter((x) => x !== undefined); return out.length || n === dropped.length ? out : undefined; }
    if (!isObj(v)) return v;
    const n = dropped.length, out: Record<string, any> = {};
    for (const [k, x] of Object.entries(v)) { const was = dropped.length, y = walk(x); if (y !== undefined && !(k === 'segments' && dropped.length > was)) out[k] = y; }   // a strip's segments are nothing without their lights (#966)
    return Object.keys(out).length || n === dropped.length ? out : undefined;
  };
  return walk(value) ?? {};
}

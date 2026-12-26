// The owner's limits (#687): limit.set adds or changes one entry of `site.limits` by its name, limit.delete removes
// it, and a renamed building is renamed in them (renameInLimits). The rules of the file are core/limits.ts.
import type { HouseDocument } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { LIMIT_KEYS, parseLimits } from '../limits.ts';

export type LimitCommand = { op: 'limit.set' | 'limit.delete'; [field: string]: unknown };
type Len = (v: unknown, field: string) => number;

/** For COMMANDS in src/app/commands.ts (edit --help). */
export const LIMIT_COMMANDS = [
  { op: 'limit.set', fields: [...LIMIT_KEYS, 'to'], summary: 'add or change one of the owner\'s limits on the plot (site.limits), found by name: buildings (names), options [{count, footprint_each (m²)}] (met when any one is), height_max (ridge above ground), height_from (a ground level that replaces the average), distance_min (to other buildings); null removes a key; to renames it. Only the owner\'s own numbers', example: '{"op":"limit.set","name":"Outbuildings","buildings":["Cottage 1","Cottage 2"],"options":[{"count":2,"footprint_each":20},{"count":1,"footprint_each":35}],"height_max":4,"distance_min":4.5}' },
  { op: 'limit.delete', fields: ['name'], summary: 'remove a limit (site.limits)', example: '{"op":"limit.delete","name":"Outbuildings"}' },
];

const AT = ['site', 'limits'];
const listOf = (doc: HouseDocument): any[] => { const v = (doc.raw() as any)?.site?.limits; return Array.isArray(v) ? v : []; };
const fail = (m: string): never => { throw new OpError(m, m.match(/\.(\w+)[:[]/)?.[1] ?? 'name'); };

export function limitCommand(doc: HouseDocument, c: LimitCommand, len: Len): Record<string, unknown> {
  const name = typeof c.name === 'string' && c.name.trim() ? c.name.trim() : fail('name: what the limit is called');
  const list = listOf(doc), i = list.findIndex((l) => String(l?.name).trim() === name);
  const names = list.map((l) => String(l?.name)).join(', ');
  if (c.op === 'limit.delete') {
    if (i < 0) fail(`there is no limit '${name}'${names ? `; the limits are ${names}` : ''}`);
    doc.remove(list.length > 1 ? [...AT, i] : AT);
    return { name, removed: true };
  }
  const given: Record<string, unknown> = {};
  for (const k of LIMIT_KEYS) if (k !== 'name' && c[k] !== undefined) {
    given[k] = c[k] === null ? null : k === 'height_max' || k === 'distance_min' || k === 'height_from' ? len(c[k], k) : c[k];
  }
  if (c.to !== undefined) given.name = typeof c.to === 'string' && c.to.trim() ? c.to.trim() : fail('to: the new name');
  if (!Object.keys(given).length) fail(`give ${LIMIT_KEYS.slice(1).join(', ')} or to`);
  const next: Record<string, unknown> = { ...(i < 0 ? { name } : list[i]), ...given };
  for (const [k, v] of Object.entries(next)) if (v === null) delete next[k];
  parseLimits([...list.filter((_, k) => k !== i), next], fail);
  if (i < 0) { if (list.length) doc.insert(AT, list.length, next); else doc.set(AT, [next]); }
  else for (const [k, v] of Object.entries(given)) {       // key by key, so comments stay
    if (v === null) { if (listOf(doc)[i]?.[k] !== undefined) doc.remove([...AT, i, k]); }
    else if (JSON.stringify(list[i]![k]) !== JSON.stringify(v)) doc.set([...AT, i, k], v);
  }
  return { name: next.name, added: i < 0 };
}

/** A building took a new name: the limits that name it follow. Returns the limits changed. */
export function renameInLimits(doc: HouseDocument, from: string, to: string): string[] {
  const changed: string[] = [];
  listOf(doc).forEach((l, i) => {
    const b: unknown[] = Array.isArray(l?.buildings) ? l.buildings : [];
    const k = b.indexOf(from);
    if (k < 0 || from === to) return;
    if (b.includes(to)) doc.remove([...AT, i, 'buildings', k]);      // the new name was already listed (planned)
    else doc.set([...AT, i, 'buildings', k], to);
    changed.push(String(l.name));
  });
  return changed;
}

// Durable references for walls, openings and rooms (D5, #206). Positions (`main.walls[3]`,
// `main.walls[3].openings[1]`) move when a wall is deleted, reordered or split; an optional `id:` key
// does not. Ids are written only by an intentional edit (the command layer stamps the walls, openings
// and rooms an op changes or creates), so a legacy file keeps building byte-identically until edited:
// the build never reads these ids.
//
// Resolution is never a guess. An id names one target or it is an error: two entries with the same id
// (a copy-pasted wall) are reported as ambiguous, never resolved to the first. A legacy positional
// reference carries a content fingerprint; when its position no longer holds that content it resolves
// to the one entry on the floor that does, or reports the target as gone or ambiguous.
import type { HouseDocument, Path } from './document.ts';

export type StableKind = 'wall' | 'opening' | 'room';
export const ID_RE = /^[A-Za-z][\w-]{0,40}$/;

/** Why a floor cannot be called this (#903), else null. `site` is the word for the garden where a floor is asked
 *  for, and `@` marks a name given within a list of changes, so some commands could not reach such a floor. A new
 *  or changed id is refused; a file that already has one opens with a warning. */
export function floorIdProblem(id: string): string | null {
  if (id === 'site') return "a floor cannot be called 'site': that word means the garden. Give the floor another id";
  if (id.startsWith('@')) return `a floor id cannot start with @: that marks a name given in a list of changes (got '${id}'). Give the floor another id`;
  return null;
}

const PREFIX: Record<StableKind, string> = { wall: 'w', opening: 'o', room: 'r' };

export class StableRefError extends Error {
  constructor(message: string, readonly code: 'missing' | 'ambiguous' | 'stale') { super(message); }
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);

export interface StableHit { kind: StableKind; path: Path; floor: string; fi: number; wi?: number; j?: number; ri?: number }

/** Every durable id in the house, with each place that carries it (more than one place: ambiguous). */
export function stableIds(raw: any): Map<string, StableHit[]> {
  const out = new Map<string, StableHit[]>();
  const add = (id: unknown, hit: StableHit) => { const s = text(id); if (!s) return; const l = out.get(s); if (l) l.push(hit); else out.set(s, [hit]); };
  (raw?.floors ?? []).forEach((f: any, fi: number) => {
    if (!isObj(f)) return;
    const floor = String(f.id);
    (Array.isArray(f.walls) ? f.walls : []).forEach((w: any, wi: number) => {
      if (!isObj(w)) return;
      add(w.id, { kind: 'wall', path: ['floors', fi, 'walls', wi], floor, fi, wi });
      (Array.isArray(w.openings) ? w.openings : []).forEach((o: any, j: number) => {
        if (isObj(o)) add(o.id, { kind: 'opening', path: ['floors', fi, 'walls', wi, 'openings', j], floor, fi, wi, j });
      });
    });
    (Array.isArray(f.rooms) ? f.rooms : []).forEach((r: any, ri: number) => {
      if (isObj(r)) add(r.id, { kind: 'room', path: ['floors', fi, 'rooms', ri], floor, fi, ri });
    });
  });
  return out;
}

/** The one entry carrying `id` (of `kind`, when given); null when no entry has it. Throws when two do. */
export function findStable(raw: any, id: string, kind?: StableKind): StableHit | null {
  if (!ID_RE.test(id)) return null;
  const hits = (stableIds(raw).get(id) ?? []).filter((h) => !kind || h.kind === kind);
  if (hits.length > 1) {
    throw new StableRefError(`id '${id}' is on ${hits.length} entries (${hits.map(srcOf(raw)).join(', ')}): ids are unique, so it is ambiguous; give one of them another id`, 'ambiguous');
  }
  return hits[0] ?? null;
}

/** The positional name of a hit: "main.walls[2]", "main.walls[2].openings[0]", "main.rooms[1]". */
export const srcOf = (raw: any) => (h: StableHit) => {
  const f = String(raw.floors[h.fi].id);
  return h.kind === 'room' ? `${f}.rooms[${h.ri}]` : h.kind === 'wall' ? `${f}.walls[${h.wi}]` : `${f}.walls[${h.wi}].openings[${h.j}]`;
};

// FNV-1a: small, deterministic and the same in Bun and the browser.
function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/** A fresh id for `kind`: "w-", "o-" or "r-" and six base-36 characters. Seeded by the whole file and
 *  the place, so deleting a target and adding an identical one gives a different id (a stale reference
 *  to the old one never lands on the new one). Never an id, floor id or room key the house already has. */
export function newStableId(raw: any, kind: StableKind, seed: string, taken: Set<string> = new Set()): string {
  const used = new Set<string>([...stableIds(raw).keys(), ...taken]);
  for (const f of raw?.floors ?? []) {
    if (!isObj(f)) continue;
    used.add(String(f.id));
    for (const r of Array.isArray(f.rooms) ? f.rooms : []) if (isObj(r)) used.add(String(r.key));
  }
  for (let n = 0; ; n++) {
    const id = `${PREFIX[kind]}-${(fnv(`${seed}|${kind}|${n}`) % 2176782336).toString(36).padStart(6, '0')}`;
    if (!used.has(id)) return id;
  }
}

/** Gives the entry at `path` a durable id when it has none, and returns it. Null when it cannot have
 *  one: a short-form wall ([x0, y0, x1, y1]) stays short unless `expand` (then it becomes {from, to, id}),
 *  and an entry shared through a YAML alias (one node on several floors) would carry one id twice. */
export function ensureStableId(doc: HouseDocument, kind: StableKind, path: Path, expand = false): string | null {
  const v = doc.get(path) as any;
  if (isObj(v) && text(v.id)) return String(v.id);
  if ((Array.isArray(v) && !expand) || (!Array.isArray(v) && !isObj(v))) return null;
  const raw = doc.raw();
  const id = newStableId(raw, kind, doc.seedText() + '|' + path.join('/'));
  const before = doc.seedText();
  if (Array.isArray(v)) doc.set(path, { from: [v[0], v[1]], to: [v[2], v[3]], id });
  else doc.set([...path, 'id'], id);
  if ((stableIds(doc.raw()).get(id)?.length ?? 0) !== 1) { doc.set(path, v); if (doc.seedText() !== before) throw new StableRefError(`could not take back the id at ${path.join('.')}`, 'stale'); return null; }
  return id;
}

/** The durable id of the entry at `path`, or null. */
export function stableIdAt(raw: any, path: Path): string | null {
  const v = path.reduce<any>((o, k) => (o == null ? undefined : o[k]), raw);
  return isObj(v) ? text(v.id) : null;
}

// ---- legacy positional references --------------------------------------------------------------

/** What a wall, opening or room is, without where it is in its list: the fingerprint a positional
 *  reference carries so a later revision can tell whether its position still holds the same thing. */
export function fingerprint(value: unknown): string {
  const norm = (v: any): any => Array.isArray(v) ? v.map(norm) : isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, norm(v[k])])) : v;
  // a wall's openings are their own targets, and an id stamped later is not a change of content
  let top: unknown = value;
  if (Array.isArray(value)) top = { from: [value[0], value[1]], to: [value[2], value[3]] };
  else if (isObj(value)) { const { id: _i, openings: _o, ...rest } = value; top = rest; }
  return fnv(JSON.stringify(norm(top) ?? null)).toString(36);
}

export interface PositionalRef { kind: StableKind; floor: string; wall?: number; index: number; fp: string }

/** A positional reference to the entry at `path`, with its fingerprint. Prefer the id when it has one. */
export function positionalRef(raw: any, kind: StableKind, path: Path): PositionalRef {
  const fi = path[1] as number, f = raw.floors[fi];
  const value = path.reduce<any>((o, k) => o?.[k], raw);
  return kind === 'opening'
    ? { kind, floor: String(f.id), wall: path[3] as number, index: path[5] as number, fp: fingerprint(value) }
    : { kind, floor: String(f.id), index: path[3] as number, fp: fingerprint(value) };
}

/** Where a legacy positional reference points now: its own position when that still holds the same
 *  content, else the single entry on the floor with that content. Throws `missing` when none does and
 *  `ambiguous` when several do: a positional reference is never moved onto a different target. */
export function resolvePositional(raw: any, ref: PositionalRef): Path {
  const fi = (raw?.floors ?? []).findIndex((f: any) => isObj(f) && String(f.id) === ref.floor);
  if (fi < 0) throw new StableRefError(`there is no floor '${ref.floor}'`, 'missing');
  const f = raw.floors[fi];
  const walls: any[] = Array.isArray(f.walls) ? f.walls : [];
  const name = ref.kind === 'opening' ? `${ref.floor}.walls[${ref.wall}].openings[${ref.index}]` : `${ref.floor}.${ref.kind === 'room' ? 'rooms' : 'walls'}[${ref.index}]`;
  const candidates: Path[] = [];
  if (ref.kind === 'wall') walls.forEach((_, wi) => candidates.push(['floors', fi, 'walls', wi]));
  else if (ref.kind === 'room') (Array.isArray(f.rooms) ? f.rooms : []).forEach((_: unknown, ri: number) => candidates.push(['floors', fi, 'rooms', ri]));
  else walls.forEach((w, wi) => (isObj(w) && Array.isArray(w.openings) ? w.openings : []).forEach((_: unknown, j: number) => candidates.push(['floors', fi, 'walls', wi, 'openings', j])));
  const at = (p: Path) => p.reduce<any>((o, k) => o?.[k], raw);
  const own: Path = ref.kind === 'opening' ? ['floors', fi, 'walls', ref.wall!, 'openings', ref.index] : ['floors', fi, ref.kind === 'room' ? 'rooms' : 'walls', ref.index];
  const same = candidates.filter((p) => fingerprint(at(p)) === ref.fp);
  if (same.some((p) => p.join('/') === own.join('/'))) return own;   // still there, unchanged
  if (same.length === 1) return same[0];
  if (!same.length) throw new StableRefError(`${name} has changed or is gone since that reference was taken; inspect again`, 'missing');
  throw new StableRefError(`${name} is ambiguous: ${same.length} ${ref.kind}s on ${ref.floor} now look the same; give them ids or inspect again`, 'ambiguous');
}

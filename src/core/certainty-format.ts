// How sure the house file is of each measurement (#362): per element, `confirmed:` lists the quantities a
// person measured or confirmed (the truth: never changed without the owner's say-so and an `unlock`) and
// `guessed:` the rough estimates (expected to be corrected). Anything in neither list is unmarked.
// Either list is `all` or a list of quantity names, which depend on the kind of element:
//
//   kind     where in the file                          quantities
//   wall     floors[].walls[] (the mapping form)         length, height, thickness, position (both ends), angle
//   opening  floors[].walls[].openings[]                 width, height, sill, offset (along the wall from `from`)
//   floor    floors[]                                    z, height
//   room     floors[].rooms[]                            size (its outline's width and depth), area
//   item     floors[].furniture/devices/lamps[], site.outdoor[]   size, position (at/rect centre and z), rot
//   feature  site.features[]                             position (its points), width, height
//   parcel   site.parcel                                 position (every corner), length (of every side), setback
//
// This module only reads and checks the marks (normalize calls checkMarks); src/core/certainty.ts measures
// the quantities and guards edits. No imports from normalize, so normalize can import this.

export type CertaintyKind = 'wall' | 'opening' | 'floor' | 'room' | 'item' | 'feature' | 'parcel';
export type Mark = 'confirmed' | 'guessed' | 'unmarked';
export const MARK_KEYS = ['confirmed', 'guessed'] as const;

export const QUANTITIES: Record<CertaintyKind, readonly string[]> = {
  wall: ['length', 'height', 'thickness', 'position', 'angle'],
  opening: ['width', 'height', 'sill', 'offset'],
  floor: ['z', 'height'],
  room: ['size', 'area'],
  item: ['size', 'position', 'rot'],
  feature: ['position', 'width', 'height'],
  parcel: ['position', 'length', 'setback'],
};

/** The quantities that matter most to measure first (the report's "key dimensions"). */
export const KEY_QUANTITIES: Partial<Record<CertaintyKind, readonly string[]>> = {
  wall: ['length'],
  opening: ['width', 'height', 'sill'],
  floor: ['height'],
};

export class MarkError extends Error {}

// ---- provenance (#317): where a quantity's value comes from -------------------------------------------
//   provenance: {length: measured, height: {kind: specified, source: "drawing A-101", date: 2026-05-01}}
// A kind, or a mapping with `kind` and optional `source` (text) and `date` (YYYY-MM-DD). `confirmed:`/`guessed:` stay the
// guard's marks; provenance only says where a value came from. A quantity with no entry is `confirmed` when in `confirmed:`,
// else `estimated` (`calculated` for a room's area).
export const PROVENANCE_KINDS = ['measured', 'imported', 'specified', 'estimated', 'calculated', 'confirmed', 'live'] as const;
export type ProvenanceKind = (typeof PROVENANCE_KINDS)[number];
export interface Provenance { kind: ProvenanceKind; source?: string; date?: string }

/** A `provenance:` value as {quantity: Provenance}. Throws MarkError with `where` in it. */
export function parseProvenance(v: unknown, kind: CertaintyKind, where: string): Record<string, Provenance> {
  const out: Record<string, Provenance> = {};
  if (v === undefined || v === null) return out;
  if (!isObj(v)) throw new MarkError(`${where}: provenance is a mapping of quantity to a kind (${PROVENANCE_KINDS.join(', ')}) or {kind, source, date}`);
  for (const [q, e] of Object.entries(v)) {
    if (!QUANTITIES[kind].includes(q)) throw new MarkError(`${where} provenance: ${JSON.stringify(q)} is not a ${kind} quantity; use ${QUANTITIES[kind].join(', ')}`);
    const k = isObj(e) ? e.kind : e;
    if (typeof k !== 'string' || !(PROVENANCE_KINDS as readonly string[]).includes(k)) throw new MarkError(`${where} provenance ${q}: kind must be one of ${PROVENANCE_KINDS.join(', ')}`);
    const p: Provenance = { kind: k as ProvenanceKind };
    if (isObj(e)) {
      for (const key of Object.keys(e)) if (!['kind', 'source', 'date'].includes(key)) throw new MarkError(`${where} provenance ${q}: unknown key ${key} (kind, source, date)`);
      if (e.source !== undefined && e.source !== null) { if (typeof e.source !== 'string') throw new MarkError(`${where} provenance ${q}: source is text`); p.source = e.source; }
      if (e.date !== undefined && e.date !== null) {
        const d = e.date instanceof Date ? e.date.toISOString().slice(0, 10) : e.date;
        if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new MarkError(`${where} provenance ${q}: date is YYYY-MM-DD`);
        p.date = d;
      }
    }
    out[q] = p;
  }
  return out;
}

/** The compact YAML form of a Provenance: the bare kind when it has no source or date. */
export const provenanceValue = (p: Provenance): string | Provenance => (p.source === undefined && p.date === undefined ? p.kind : p);

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** A `confirmed:` or `guessed:` value as quantity names (`all` expanded). Throws MarkError with `where` in it. */
export function parseMarkList(v: unknown, kind: CertaintyKind, where: string): string[] {
  const names = QUANTITIES[kind];
  if (v === 'all') return [...names];
  const list = typeof v === 'string' ? [v] : v;
  if (!Array.isArray(list)) throw new MarkError(`${where}: expected \`all\` or a list of quantities (${names.join(', ')})`);
  const out: string[] = [];
  for (const q of list) {
    if (q === 'all') throw new MarkError(`${where}: write \`all\` on its own, not in a list`);
    if (typeof q !== 'string' || !names.includes(q)) throw new MarkError(`${where}: ${JSON.stringify(q)} is not a ${kind} quantity; use ${names.join(', ')} or all`);
    if (out.includes(q)) throw new MarkError(`${where}: ${q} is listed twice`);
    out.push(q);
  }
  return out;
}

/** The marks on one element's raw value: {confirmed, guessed} as sets. Throws when a quantity is in both. */
export function marksOf(value: unknown, kind: CertaintyKind, where: string): { confirmed: Set<string>; guessed: Set<string> } {
  const confirmed = new Set<string>(), guessed = new Set<string>();
  if (!isObj(value)) return { confirmed, guessed };
  if (value.confirmed !== undefined && value.confirmed !== null) for (const q of parseMarkList(value.confirmed, kind, `${where} confirmed`)) confirmed.add(q);
  if (value.guessed !== undefined && value.guessed !== null) for (const q of parseMarkList(value.guessed, kind, `${where} guessed`)) guessed.add(q);
  const both = [...confirmed].filter((q) => guessed.has(q));
  if (both.length) throw new MarkError(`${where}: ${both.join(', ')} cannot be both confirmed and guessed`);
  return { confirmed, guessed };
}

export interface MarkedPlace { kind: CertaintyKind; path: (string | number)[]; where: string; value: any }

/** Every place in a raw house that can carry marks, with a readable `where` ("main.walls[2]"). */
export function markablePlaces(raw: any): MarkedPlace[] {
  const out: MarkedPlace[] = [];
  const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
  list(raw?.floors).forEach((f: any, fi: number) => {
    if (!isObj(f)) return;
    const fid = String(f.id);
    out.push({ kind: 'floor', path: ['floors', fi], where: `floor ${fid}`, value: f });
    list(f.walls).forEach((w: any, wi: number) => {
      if (!isObj(w)) return;
      out.push({ kind: 'wall', path: ['floors', fi, 'walls', wi], where: `${fid}.walls[${wi}]`, value: w });
      list(w.openings).forEach((o: any, j: number) => {
        if (isObj(o)) out.push({ kind: 'opening', path: ['floors', fi, 'walls', wi, 'openings', j], where: `${fid}.walls[${wi}].openings[${j}]`, value: o });
      });
    });
    list(f.rooms).forEach((r: any, ri: number) => { if (isObj(r)) out.push({ kind: 'room', path: ['floors', fi, 'rooms', ri], where: `${fid}.rooms[${ri}]`, value: r }); });
    for (const lst of ['furniture', 'devices', 'lamps']) list(f[lst]).forEach((e: any, i: number) => {
      if (isObj(e)) out.push({ kind: 'item', path: ['floors', fi, lst, i], where: `${fid}.${lst}[${i}]`, value: e });
    });
  });
  const site = isObj(raw?.site) ? raw.site : {};
  list(site.outdoor).forEach((e: any, i: number) => { if (isObj(e)) out.push({ kind: 'item', path: ['site', 'outdoor', i], where: `site.outdoor[${i}]`, value: e }); });
  list(site.features).forEach((e: any, i: number) => { if (isObj(e)) out.push({ kind: 'feature', path: ['site', 'features', i], where: `site.features[${i}]`, value: e }); });
  if (isObj(site.parcel)) out.push({ kind: 'parcel', path: ['site', 'parcel'], where: 'site.parcel', value: site.parcel });
  return out;
}

/** Checks every `confirmed:`/`guessed:` in a raw house (names per kind, no quantity in both). Throws MarkError. */
export function checkMarks(raw: any): void {
  for (const p of markablePlaces(raw)) { marksOf(p.value, p.kind, p.where); parseProvenance(p.value?.provenance, p.kind, p.where); }
}

/** Writes a set of quantities the short way: `all` when it holds every quantity of the kind, else the list in table order. */
export function markValue(kind: CertaintyKind, qs: Iterable<string>): string[] | 'all' | null {
  const set = new Set(qs);
  const names = QUANTITIES[kind];
  if (!set.size) return null;
  if (names.every((q) => set.has(q))) return 'all';
  return names.filter((q) => set.has(q));
}

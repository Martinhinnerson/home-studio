// Building designs (#607, #686, docs/design/building-designs.md). A design is an alternative with `building: <name>`:
// it may change only that detached building (its floors, the roofs on them, its `buildings:` entry, and new
// definitions it needs). Here: the scope check, ids of its own for what a design adds, and putting shown designs on
// the present house in memory. Pure: texts in, texts out, nothing is read or written.
//
// - composeDesigns(current, [{alt, text}])  the house with these designs shown, with conflicts and clashes
// - mergeDesign(alt, text, current)         the same for one design, as a MergeResult (core/adopt.ts takeOnto)
// - designOf(alt, current, edited, shown)   the design as it is after `edited` (a shown house that was changed)
// - outsideShown(shown, edited, buildings)  what that change did that no shown design keeps
// `text` is always the design's own house: its snapshot, or its ops replayed on its base (cli/alt.ts altText).
import { parse } from 'yaml';
import { moveRoofsToLevel } from '../migrate/roof-level.ts';
import { AltError, diffElements, elements, floorKey, floorOfKey, mergeAlt, type Alternative, type Change, type Conflict, type MergeResult } from './alternatives.ts';
import { HouseDocument } from './document.ts';
import { normalize, slug } from './normalize.ts';
import { renameBuilding, stemOf, takenIds } from './ops/building-rename.ts';
import { hasOldRoofs, rawRoofs, roofLevelIndex, roofsPath } from './roof-level.ts';
import { revisionOf } from './sha256.ts';

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const canon = (v: unknown): string => JSON.stringify(v ?? null, (_k, x) => (isObj(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const same = (a: unknown, b: unknown) => canon(a) === canon(b);
/** Definitions a design may add (a template brings its paints and models), never change. */
const DEFS = ['materials', 'components', 'opening_styles', 'models'] as const;

/** What every id a design adds starts with: `Cottage 1` -> `cottage-1-`. */
export const designPrefix = (building: string): string => `${stemOf(building)}-`;

/** The detached buildings of a raw house. */
export const buildingNames = (raw: any): string[] => [...new Set(list(raw?.floors).map((f) => f?.building).filter((b): b is string => typeof b === 'string' && !!b))];

const floorsOfBuilding = (raw: any, b: string): Obj[] => list(raw?.floors).filter((f) => isObj(f) && f.building === b);
const levelId = (raw: any): string | null => { const k = roofLevelIndex(raw); return k >= 0 ? String(raw.floors[k].id) : null; };

/** Is a roof one of the building's: it rests on one of its floors, or on a wall of one. Looks at all of `raws`. */
function roofFilter(raws: any[], b: string): (r: unknown) => boolean {
  const floors = new Set<string>(), walls = new Set<string>();
  for (const raw of raws) for (const f of floorsOfBuilding(raw, b)) {
    floors.add(String(f.id));
    list(f.walls).forEach((w, i) => { walls.add(`${f.id}.walls[${i}]`); if (isObj(w) && w.id) walls.add(String(w.id)); });
  }
  return (r) => isObj(r) && (floors.has(String(r.floor)) || (typeof r.wall === 'string' && walls.has(r.wall)));
}

/** Floor ids that are the building's in both houses: a floor moved in or out of it is not. */
function ownFloors(base: any, design: any, b: string): Set<string> {
  const find = (raw: any, id: string) => list(raw?.floors).find((f) => String(f?.id) === id);
  const out = new Set<string>();
  for (const raw of [base, design]) for (const f of floorsOfBuilding(raw, b)) {
    const id = String(f.id), a = find(base, id), z = find(design, id);
    if ((!a || a.building === b) && (!z || z.building === b)) out.add(id);
  }
  return out;
}

/** Is a change of a garden thing one of what belongs to building `b` (#857): before and after it, where it is. */
function siteThingsOf(B: any, D: any): (key: string, b: string) => boolean {
  let was: ReturnType<typeof elements> | undefined, now: typeof was;
  return (key, b) => {
    if (!key.startsWith('@site/features/') && !key.startsWith('@site/outdoor/')) return false;
    was ??= elements(B); now ??= elements(D, B);
    const a = was.get(key)?.value, z = now.get(key)?.value;
    const gone = !floorsOfBuilding(D, b).length;          // left out: its things stay without the reference
    return (a || z) !== undefined && (!a || a.building === b) && (!z || z.building === b || (gone && !!a && z.building === undefined));
  };
}

const isRoofKey = (k: string, levels: Set<string>) => k.startsWith('@site/roofs/') || [...levels].some((l) => k.startsWith(`${floorKey(l)}/roofs/`));
const siteMeta = (raw: any) => { const { roofs: _, ...rest } = isObj(raw?.site) ? raw.site : ({} as Obj); return Object.fromEntries(Object.entries(rest).filter(([, v]) => !(Array.isArray(v) && (!v.length || v.some(isObj))))); };

function words(c: Change): string {
  const verb = { add: 'added', change: 'changed', remove: 'removed' }[c.op];
  const k = c.key;
  if (k.startsWith('@buildings/')) return `where ${k.slice(11).replace(/^name:/, '')} stands (${verb})`;
  if (k.startsWith('@site/')) { const [, l, id] = k.split('/'); return `the site's ${l} ${id!.replace(/^name:/, '')} (${verb})`; }
  if (k.startsWith('top/')) return `the house's ${k.slice(4)} (${verb})`;
  const p = k.split('/'), floor = floorOfKey(k);
  if (p[1] === 'floor') return `floor ${floor} (${verb})`;
  return `floor ${floor}: ${p.slice(1).filter((x) => x !== 'o').join(' ').replace(/name:/g, '')} (${verb})`;
}

/** What `design` changes against `base` that is not the building's, in plain words. Empty: it is a design of it. */
export function outsideBuilding(baseText: string, designText: string, building: string, opts: { allowRemovedDefinitions?: boolean } = {}): string[] {
  const B = parse(baseText) ?? {}, D = parse(designText) ?? {};
  const mine = ownFloors(B, D, building), isMine = roofFilter([B, D], building);
  const levels = new Set([levelId(B), levelId(D)].filter((x): x is string => !!x));
  const out: string[] = [];
  const things = siteThingsOf(B, D);
  for (const c of diffElements(B, D)) {
    const k = c.key, floor = floorOfKey(k);
    if (things(k, building)) continue;                                    // what belongs to it (#857)
    if (isRoofKey(k, levels)) continue;                                   // compared below, as a whole
    if (k === `@buildings/name:${building}`) continue;
    if (k === 'top/buildings' && !list(B.buildings).length && !list(D.buildings).length) continue;
    if (k === 'top/site' && same(siteMeta(B), siteMeta(D))) continue;
    if (k.startsWith('top/') && (DEFS as readonly string[]).includes(k.slice(4))) {
      const was = isObj(B[k.slice(4)]) ? B[k.slice(4)] : {}, now = isObj(D[k.slice(4)]) ? D[k.slice(4)] : {};
      for (const id of Object.keys(was)) {
        if (!(id in now)) { if (!opts.allowRemovedDefinitions) out.push(`the ${k.slice(4)} ${id} (removed)`); } else if (!same(was[id], now[id])) out.push(`the ${k.slice(4)} ${id} (changed)`);
      }
      continue;
    }
    if (floor !== null && levels.has(floor) && k === `${floorKey(floor)}/floor`) {
      // the roof level itself may come with a building's first roof, and go with the house's last
      if (c.op === 'add' && !levelId(B)) continue;
      if (c.op === 'change') {
        const meta = (raw: any) => { const { roofs: _, ...rest } = raw.floors[roofLevelIndex(raw)] ?? {}; return rest; };
        if (same(meta(B), meta(D))) continue;
      }
      out.push(words(c));
      continue;
    }
    if (floor !== null && mine.has(floor)) continue;
    out.push(words(c));
  }
  const others = (raw: any) => rawRoofs(raw).filter((r) => !isMine(r));
  const was = others(B), now = others(D);
  if (!same(was, now)) {
    const names = new Set<string>();
    const has = (l: any[], r: unknown) => l.some((x) => same(x, r));
    for (const r of [...was.filter((r) => !has(now, r)), ...now.filter((r) => !has(was, r))]) names.add(String((r as Obj)?.name ?? 'without a name'));
    out.push(`roofs not on ${building}: ${[...names].join(', ') || 'their order'}`);
  }
  return out;
}

export const outsideRefusal = (building: string, outside: string[]): string =>
  `this design is for ${building} and may change only that building. It also changes:\n  ${outside.join('\n  ')}`;

// ---- ids of a design's own (decision 5) -----------------------------------------------------------------------

/** The ids, room keys and floor ids of the building's floors. */
function idsIn(raw: any, b: string): Set<string> {
  const floors = floorsOfBuilding(raw, b);
  const out = new Set([...takenIds({ floors })].filter((x) => !x.includes(':')));
  for (const f of floors) out.add(String(f.id));
  return out;
}

const roofNamesOf = (roofs: any[]) => new Set(roofs.map((r) => (isObj(r) && typeof r.name === 'string' ? r.name : '')).filter(Boolean));

/** Writes what differs between `was` and `now` leaf by leaf, so the rest keeps its text. */
function writeLeaves(doc: HouseDocument, path: (string | number)[], was: any, now: any): void {
  if (JSON.stringify(was) === JSON.stringify(now)) return;
  if (isObj(was) && isObj(now) && same(Object.keys(was), Object.keys(now))) for (const k of Object.keys(now)) writeLeaves(doc, [...path, k], was[k], now[k]);
  else if (Array.isArray(was) && Array.isArray(now) && was.length === now.length && now.some((v) => v && typeof v === 'object')) now.forEach((v, i) => writeLeaves(doc, [...path, i], was[i], v));
  else doc.set(path, now);
}

/** The design's house with everything it adds given the building's prefix (`cottage-1-bench`), and the references
 *  to it. What the base already had keeps its id. The same input gives the same text; unchanged when nothing is new. */
export function designText(baseText: string, text: string, building: string): string {
  const B = parse(baseText) ?? {}, doc = HouseDocument.parse(text), D: any = doc.raw();
  const prefix = designPrefix(building), stem = stemOf(building);
  const known = idsIn(B, building), isMine = roofFilter([D], building);
  const knownRoofs = roofNamesOf(rawRoofs(B).filter(roofFilter([B], building)));
  // (the building's own name as an id, as building.add keys its room, is its own already)
  const fresh = (id: string, was: Set<string>) => !was.has(id) && !id.startsWith(prefix) && slug(id) !== stem;
  const all = idsIn(D, building);
  const mineRoofs = rawRoofs(D).map((r, i) => [r, i] as const).filter(([r]) => isMine(r));
  if (![...all].some((id) => fresh(id, known)) && ![...roofNamesOf(mineRoofs.map(([r]) => r))].some((n) => fresh(n, knownRoofs))) return text;

  const fis = list(D.floors).flatMap((f, i) => (isObj(f) && f.building === building ? [i] : []));
  const floors = fis.map((i) => structuredClone(D.floors[i])), roofs = mineRoofs.map(([r]) => structuredClone(r));
  const pin = Object.fromEntries([...all].filter((id) => !fresh(id, known)).map((id) => [id, id]));
  const renamed = renameBuilding({ raw: {}, floors, roofs, to: building, prefix, pin });
  // door names are what people and Home Assistant call them: they are not ids
  renamed.floors.forEach((f, k) => list(f.walls).forEach((w, i) => list(w?.openings).forEach((o, j) => {
    const was = D.floors[fis[k]!].walls[i].openings[j];
    if (was?.name !== undefined) o.name = was.name;
    if (isObj(o.door) && was.door?.name !== undefined) o.door.name = was.door.name;
  })));
  const roofName = (n: unknown) => (typeof n === 'string' && fresh(n, knownRoofs) && roofNamesOf(mineRoofs.map(([r]) => r)).has(n) ? prefix + n : n);
  renamed.roofs.forEach((r, k) => {
    const was = mineRoofs[k]![0] as Obj;
    if (was.name !== undefined) r.name = roofName(was.name);
    for (const k of ['joins', 'continues']) if (was[k] !== undefined && was[k] !== null) r[k] = roofName(was[k]);
  });
  renamed.floors.forEach((f, k) => writeLeaves(doc, ['floors', fis[k]!], D.floors[fis[k]!], f));
  const base = roofsPath(D);
  renamed.roofs.forEach((r, k) => writeLeaves(doc, [...base, mineRoofs[k]![1]], mineRoofs[k]![0], r));
  return doc.toString();
}

// ---- taking a building from a design onto a house --------------------------------------------------------------

interface Taken { text: string; changes: Change[]; conflicts: Conflict[]; /** ids that would be given twice */ clashes: string[]; /** ids this adds */ added: string[] }

const conflict = (key: string, base: unknown, alternative: unknown, current: unknown): Conflict => ({ key, base, alternative, current });

/** The building's roofs: as `to` has them, when the current ones are as `from` had them. */
function takeRoofs(doc: HouseDocument, D: any, from: any[], to: any[], b: string, isMine: (r: unknown) => boolean): Conflict | null {
  const now = rawRoofs(doc.raw()).filter(isMine);
  if (same(from, to) || same(now, to)) return null;
  if (!same(now, from)) return conflict(`the roofs of ${b}`, from, to, now);
  const at = (): number[] => rawRoofs(doc.raw()).flatMap((r, i) => (isMine(r) ? [i] : []));
  const unique = (l: any[], n: unknown) => typeof n === 'string' && l.filter((r) => r?.name === n).length === 1;
  const pairs: (number | null)[] = to.map((r, i) => {
    if (unique(to, r.name) && unique(now, r.name)) return now.findIndex((x) => x.name === r.name);
    return i < now.length && !unique(to, now[i]!.name) ? i : null;
  });
  const mine = at();
  // edits first (places in the list hold), then removals from the back, then the new ones
  to.forEach((r, i) => {
    const k = pairs[i];
    if (k === null || k === undefined) return;
    const path = [...roofsPath(doc.raw()), mine[k]!], was = now[k] as Obj;
    for (const [key, v] of Object.entries(r as Obj)) if (!same(was[key], v)) doc.set([...path, key], v);
    for (const key of Object.keys(was)) if (!(key in r)) doc.remove([...path, key]);
  });
  for (const k of now.map((_, k) => k).reverse()) if (!pairs.includes(k)) doc.remove([...roofsPath(doc.raw()), mine[k]!]);
  const add = to.filter((_, i) => pairs[i] === null);
  if (add.length && roofLevelIndex(doc.raw()) < 0) {
    if (hasOldRoofs(doc.raw())) return conflict(`the roofs of ${b}`, from, to, 'the house writes its roofs the old way: run home-studio migrate first');
    moveRoofsToLevel(doc, { create: true, ...(levelId(D) && !list(doc.raw().floors).some((f) => String(f?.id) === levelId(D)) ? { id: levelId(D)! } : {}) });
  }
  for (const r of add) {
    const path = roofsPath(doc.raw());
    if (Array.isArray(doc.get(path))) doc.insert(path, rawRoofs(doc.raw()).length, r); else doc.set(path, [r]);
  }
  if (from.length && !rawRoofs(doc.raw()).length && doc.get(roofsPath(doc.raw())) !== undefined) doc.remove(roofsPath(doc.raw()));
  return null;
}

/** The changes of building `b` between two states of a house: its floors, its place and its roofs. */
function changesOf(B: any, D: any, b: string, isMine: (r: unknown) => boolean, was?: ReturnType<typeof elements>): { elements: Change[]; all: Change[]; diff: Change[] } {
  const mine = ownFloors(B, D, b), levels = new Set([levelId(B), levelId(D)].filter((x): x is string => !!x)), diff = diffElements(B, D, was);
  const things = siteThingsOf(B, D);
  const elements = diff.filter((c) => {
    const floor = floorOfKey(c.key) ?? '';
    return !isRoofKey(c.key, levels) && !levels.has(floor) && (c.key === `@buildings/name:${b}` || mine.has(floor) || things(c.key, b));
  });
  const roofs = (raw: any) => rawRoofs(raw).filter(isMine);
  return { elements, all: [...elements, ...diff.filter((c) => isRoofKey(c.key, levels) && !same(roofs(B), roofs(D)))], diff };
}

/** Whether building `b` is another in `text` than in `baseText`; what changed elsewhere in the house does not count. */
export function buildingChanged(baseText: string, text: string, b: string): boolean {
  if (baseText === text) return false;
  const B = parse(baseText) ?? {}, D = parse(text) ?? {}, isMine = roofFilter([B, D], b);
  return changesOf(B, D, b, isMine).elements.length > 0 || !same(rawRoofs(B).filter(isMine), rawRoofs(D).filter(isMine));
}

/** Takes what `design` does to building `b` (against `base`) onto `current`. Nothing outside the building is taken. */
function takeBuilding(baseText: string, text: string, current: string, b: string, wanted: (kind: string, id: string) => boolean = () => true): Taken {
  let B = parse(baseText) ?? {};
  const D = parse(text) ?? {}, C = parse(current) ?? {};
  // the house no longer has the building (removed, or its only floor deleted) and the design does: all of the
  // design's building is new to it, not only what differs from the base it was made on (#746)
  const stands = (raw: any) => list(raw.floors).some((f: any) => f?.building === b);
  if (!stands(C) && stands(D) && stands(B)) { B = C; baseText = current; }
  const isMine = roofFilter([B, D, C], b);
  const { elements: elementChanges, all: changes } = changesOf(B, D, b, isMine);
  const roofs = (raw: any) => rawRoofs(raw).filter(isMine);

  const conflicts: Conflict[] = [];
  // a floor the design takes away must not carry something that was added to it since
  const gone = elementChanges.filter((c) => c.op === 'remove' && c.key.endsWith('/floor')).map((c) => c.key.split('/')[0]!);
  if (gone.length) {
    const since = diffElements(B, C).filter((c) => c.op === 'add' && gone.includes(c.key.split('/')[0]!));
    const floors = floorsOfBuilding(C, b).filter((f) => !list(B.floors).some((x) => x?.id === f.id));
    for (const c of since) conflicts.push(conflict(c.key, null, null, 'added since'));
    for (const f of floors) conflicts.push(conflict(`${floorKey(String(f.id))}/floor`, null, null, 'added since'));
  }

  // new ids must be new in this house too
  const before = idsIn(B, b), beforeRoofs = roofNamesOf(rawRoofs(B).filter(roofFilter([B], b)));
  const added = [...idsIn(D, b)].filter((id) => !before.has(id));
  const addedRoofs = [...roofNamesOf(roofs(D))].filter((n) => !beforeRoofs.has(n));
  const elsewhere = list(C.floors).filter((f) => isObj(f) && f.building !== b);
  const used = takenIds({ floors: elsewhere, site: C.site });
  for (const f of elsewhere) used.add(String(f.id));
  const usedRoofs = roofNamesOf(rawRoofs(C).filter((r) => !isMine(r)));
  const clashes = [...added.filter((id) => used.has(id)), ...addedRoofs.filter((n) => usedRoofs.has(n))];

  let out = current;
  if (!conflicts.length && elementChanges.length) {
    const m = mergeAlt(baseText, text, current, { only: elementChanges.map((c) => c.key) });
    conflicts.push(...m.conflicts);
    if (m.text !== undefined) out = m.text;
  }
  if (!conflicts.length) {
    const doc = HouseDocument.parse(out);
    const bad = takeRoofs(doc, D, roofs(B), roofs(D), b, isMine);
    if (bad) conflicts.push(bad);
    for (const kind of DEFS) for (const [id, v] of Object.entries(isObj(D[kind]) ? D[kind] : {})) {
      if ((isObj(B[kind]) && id in B[kind]) || !wanted(kind, id)) continue;
      const there = doc.raw()[kind]?.[id];
      if (there !== undefined) { if (!same(there, v)) clashes.push(`${kind}.${id}`); continue; }
      if (isObj(doc.raw()[kind])) doc.set([kind, id], v); else doc.set([kind], { [id]: v });
    }
    if (list(C.buildings).length && Array.isArray(doc.raw().buildings) && !doc.raw().buildings.length) doc.remove(['buildings']);
    out = doc.toString();
  }
  return { text: conflicts.length || clashes.length ? current : out, changes, conflicts, clashes, added: [...added, ...addedRoofs.map((n) => `roof ${n}`)] };
}

// ---- the interface ------------------------------------------------------------------------------------------------

export interface DesignInput { alt: Alternative; /** the design's own house: snapshot, or ops replayed on its base */ text: string }
export interface Composed {
  /** the present house with every applied design shown; never written anywhere by this function */
  text: string;
  applied: { name: string; building: string; changes: Change[] }[];
  /** changed both by the design and since its base: the design is not shown */
  conflicts: { design: string; building: string; elements: Conflict[] }[];
  /** an id two of them (or the design and the house) would both give: the later design is not shown */
  clashes: { id: string; between: [string, string] }[];
  /** not a design of one building, two for one building, or a house that would not load: not shown */
  refused: { design: string; building?: string; reason: string }[];
}

/** The design's house as it counts (ids of its own), checked to touch nothing but its building. Throws AltError. */
function checked(d: DesignInput): { building: string; text: string } {
  const building = d.alt.building;
  if (!building) throw new AltError(`'${d.alt.name}' is not a design of a building (it has no building:)`, 'invalid_input');
  // a kept present state (restore) brings back ids the building had: they are not new ones
  const text = d.alt.restore ? d.text : designText(d.alt.base.text, d.text, building);
  const outside = outsideBuilding(d.alt.base.text, text, building, { allowRemovedDefinitions: d.alt.restore });
  if (outside.length) throw new AltError(`alternative '${d.alt.name}': ${outsideRefusal(building, outside)}`, 'invalid_input');
  return { building, text };
}

/** One design onto `current`, as core/adopt.ts takes an alternative. Throws AltError when it reaches outside. */
export function mergeDesign(alt: Alternative, text: string, current: string): MergeResult {
  const d = checked({ alt, text });
  // the kept present state (decision 4), taken back before anything else changed: exactly the file it was
  if (alt.restore && current === alt.base.text) return { mode: 'direct', changes: diffElements(parse(current), parse(d.text)), conflicts: [], text: d.text };
  const t = takeBuilding(alt.base.text, d.text, current, d.building);
  const conflicts = [...t.conflicts, ...t.clashes.map((id) => conflict(`id ${id} is already used`, null, id, id))];
  if (conflicts.length) return { mode: 'conflict', changes: t.changes, conflicts };
  return { mode: 'rebased', changes: t.changes, conflicts: [], text: t.text };
}

export function composeDesigns(current: string, designs: DesignInput[]): Composed {
  const out: Composed = { text: current, applied: [], conflicts: [], clashes: [], refused: [] };
  const owner = new Map<string, string>();   // id added by an applied design -> its name
  const shown = new Set<string>();
  for (const d of designs) {
    const name = d.alt.name;
    try {
      const c = checked(d);
      if (shown.has(c.building)) { out.refused.push({ design: name, building: c.building, reason: `another design of ${c.building} is shown already: one per building` }); continue; }
      const t = takeBuilding(d.alt.base.text, c.text, out.text, c.building);
      const twice = t.added.filter((id) => owner.has(id));
      if (twice.length || t.clashes.length) {
        for (const id of twice) out.clashes.push({ id, between: [owner.get(id)!, name] });
        for (const id of t.clashes) if (!twice.includes(id)) out.clashes.push({ id, between: [owner.get(id) ?? 'the house', name] });
        continue;
      }
      if (t.conflicts.length) { out.conflicts.push({ design: name, building: c.building, elements: t.conflicts }); continue; }
      try { normalize(parse(t.text)); } catch (e) { out.refused.push({ design: name, building: c.building, reason: `the house would not load: ${(e as Error).message}` }); continue; }
      shown.add(c.building);
      for (const id of t.added) owner.set(id, name);
      out.text = t.text;
      out.applied.push({ name, building: c.building, changes: t.changes });
    } catch (e) {
      out.refused.push({ design: name, ...(d.alt.building ? { building: d.alt.building } : {}), reason: (e as Error).message });
    }
  }
  return out;
}

/** What a change of a shown house (`shown` became `edited`) did outside the shown buildings `bs`, in plain words.
 *  Empty: all of it can be kept in their designs. A change that no design would keep at all is listed too. */
export function outsideShown(shown: string, edited: string, bs: string[]): string[] {
  let acc = shown, touched = false;
  for (const b of bs) {
    const t = takeBuilding(shown, edited, acc, b);
    if (t.conflicts.length || t.clashes.length) return [...t.conflicts.map((c) => c.key), ...t.clashes.map((id) => `id ${id} is already used`)];
    touched ||= t.changes.length > 0;
    acc = t.text;
  }
  const E = parse(edited) ?? {};
  const differs = (from: string) => {
    const F = parse(from) ?? {};
    return diffElements(F, E).filter((c) => !(c.key === 'top/buildings' && !list(F.buildings).length && !list(E.buildings).length));
  };
  const rest = differs(acc);
  // e.g. only a new material: no building was touched, so nothing would hold it
  return (rest.length || touched ? rest : differs(shown)).map(words);
}

/** Whether a house (raw data) certainly changes only building `b` against `shown`, which is read once: then outsideShown of
 *  it is empty. False: not certain (a first roof, a new id that may be taken, anything elsewhere), outsideShown says. */
export function staysIn(shown: string, b: string): (edited: unknown) => boolean {
  const S = parse(shown) ?? {}, was = elements(S), known = idsIn(S, b), prefix = designPrefix(b), stem = stemOf(b), stood = floorsOfBuilding(S, b).length > 0;
  return (edited) => {
    const E: any = edited ?? {};
    if (!stood || !floorsOfBuilding(E, b).length) return false;
    const isMine = roofFilter([S, E], b), roofs = rawRoofs(S), now = rawRoofs(E), rest = (l: any[]) => l.filter((r) => !isMine(r));
    if (roofs.length !== now.length || !same(rest(roofs), rest(now)) || !same([...roofNamesOf(roofs)], [...roofNamesOf(now)])) return false;
    const { all, diff } = changesOf(S, E, b, isMine, was), ours = new Set(all);
    if (!ours.size) return false;
    for (const c of diff) {
      if (ours.has(c)) continue;
      const kind = c.key.slice(4), had = S[kind], has = E[kind];
      // new materials and models go with it, those that were there stay as they are
      if (!(c.key.startsWith('top/') && (DEFS as readonly string[]).includes(kind) && isObj(has) && Object.entries(isObj(had) ? had : {}).every(([id, v]) => same(has[id], v)))) return false;
    }
    const added = [...idsIn(E, b)].filter((id) => !known.has(id));
    if (!added.length) return true;
    // what is new gets the building's name in front (designText): nothing elsewhere may have such an id
    const elsewhere = list(E.floors).filter((f) => isObj(f) && f.building !== b), used = [...takenIds({ floors: elsewhere, site: E.site }), ...elsewhere.map((f) => String(f.id))];
    return added.every((id) => { const to = id.startsWith(prefix) || slug(id) === stem ? id : prefix + id; return !used.some((u) => u.startsWith(to)); });
  };
}

/** The ids of definitions that the building's floors and roofs name, also through other definitions. */
function referenced(raw: any, b: string): Set<string> {
  const defs = new Map<string, unknown>();
  for (const kind of DEFS) for (const [id, v] of Object.entries(isObj(raw?.[kind]) ? raw[kind] : {})) defs.set(id, v);
  const out = new Set<string>(), isMine = roofFilter([raw], b);
  const walk = (v: unknown): void => {
    if (typeof v === 'string') { if (defs.has(v) && !out.has(v)) { out.add(v); walk(defs.get(v)); } return; }
    if (Array.isArray(v)) v.forEach(walk);
    else if (isObj(v)) Object.values(v).forEach(walk);
  };
  walk([floorsOfBuilding(raw, b), rawRoofs(raw).filter(isMine)]);
  return out;
}

/** The design after a house it was shown in was changed (`shown` became `edited`): its building as `edited` has it, on
 *  `current`, rebased there, its ops replaced by a snapshot. Of the definitions only those the design already had
 *  (`own`, its own house text), that its building names or that the change added are taken. `outside` names what the
 *  change did elsewhere, which the design does not keep: the caller should refuse such a change. `others` are the other
 *  shown buildings, whose changes are not "outside". */
export function designOf(alt: Alternative, current: string, edited: string, shown: string,
  o: { own?: string; others?: string[] } = {}): { design: Alternative; outside: string[] } {
  const b = alt.building;
  if (!b) throw new AltError(`'${alt.name}' is not a design of a building (it has no building:)`, 'invalid_input');
  const own = parse(o.own ?? alt.text ?? alt.base.text) ?? {}, was = parse(shown) ?? {}, named = referenced(parse(edited) ?? {}, b);
  const has = (raw: any, kind: string, id: string) => isObj(raw[kind]) && id in raw[kind];
  const t = takeBuilding(current, edited, current, b, (kind, id) => has(own, kind, id) || !has(was, kind, id) || named.has(id));
  if (t.conflicts.length || t.clashes.length) throw new AltError(`the edit cannot be kept in '${alt.name}': ${[...t.conflicts.map((c) => c.key), ...t.clashes].join(', ')}`, 'conflict');
  const { ops: _o, text: _t, copy: _c, partial: _p, adopted: _a, ...rest } = alt;
  return { design: { ...rest, base: { revision: revisionOf(current), text: current }, text: t.text }, outside: outsideShown(shown, edited, [b, ...(o.others ?? [])]) };
}

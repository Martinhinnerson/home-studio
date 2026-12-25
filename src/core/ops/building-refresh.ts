// building.refresh (#641): a building placed from another house file (building.import with `file`) keeps a link to it,
// `buildings: [{name, source: {file, building, hash, ids}}]`. Refreshing brings that file's present state in again:
// the same floors and roofs re-imported where the building now stands (its place, turn and height are read from the
// copy here, so a building.move or .turn since then is kept), with the same ids for the same elements of the file
// (`ids`), fresh ones for new elements, and what the file no longer has removed. Its name, its `buildings:` entry
// (place, foundation) stay.
//
// Confirmed measurements here win (#362): an element whose confirmed quantity the file would change, or that the file
// no longer has, is kept as it is here and listed in `conflicts`. Anything else edited here since it was placed is
// replaced by the file: when the file is unchanged since then those are exactly the differences, listed in
// `overwritten`; when the file changed too, the two cannot be told apart without its old text, and `warning` says so,
// unless `source.copy_hash` shows the copy is untouched since (building-link.ts). Home Assistant bindings on the copy
// (entities, areas, installs) are real twin data and always stay, by id.
// The core reads no files: the command line and the editor pass the file's text.
import type { HouseDocument } from '../document.ts';
import { normalize } from '../normalize.ts';
import { OpError } from '../edit-ops.ts';
import { hasOldRoofs, rawRoofs, roofLevelIndex, roofsPath } from '../roof-level.ts';
import { moveRoofsToLevel } from '../../migrate/roof-level.ts';
import { certaintyCheck, findMarked, refusalText } from '../certainty.ts';
import { hiddenRuns, showRun } from '../hidden-certainty.ts';
import { diffElements } from '../alternatives.ts';
import { at as turnAt, type Frame } from '../rigid.ts';
import { buildingEntry } from '../building-foundation.ts';
import { bring, chooseIn, sourceOf, textHash, type BuildingSource, type Chosen, type Source } from './building-import.ts';
import { carryBindings, copyHash } from './building-link.ts';
import type { House } from '../spec.ts';

type Command = { op: string; [k: string]: unknown };

export const REFRESH_COMMAND = {
  op: 'building.refresh', fields: ['building', 'text'],
  summary: 'bring a building placed from another house file (it has buildings: [{name, source}]) up to date with that file: text is the file\'s present contents (the command line reads it for you). It stays where it is, with its name and the same ids; new rooms and walls come in, removed ones go. A confirmed measurement here is kept and listed in conflicts; other edits made here since it was placed are replaced (overwritten, or a warning when the file changed too)',
  example: '{"op":"building.refresh","building":"Guest cottage","text":"floors: ..."}',
};

const fail = (message: string, field?: string): never => { throw new OpError(message, field); };
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const clone = <T,>(v: T): T => structuredClone(v);
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** A building's link to its file, or null when it has none. */
export function sourceOfBuilding(raw: any, b: string): BuildingSource | null {
  const s = raw?.buildings?.[buildingEntry(raw, b)]?.source;
  return isObj(s) && typeof s.file === 'string' ? (s as BuildingSource) : null;
}

/** The building's floors (indexes into raw.floors) and the roofs on them (indexes into the roof list). */
function partsOf(raw: any, b: string): { fis: number[]; ris: number[] } {
  const fis = list(raw.floors).flatMap((f, i) => (isObj(f) && f.kind !== 'roof' && f.building === b ? [i] : []));
  const ids = fis.map((i) => String(raw.floors[i].id));
  const ris = rawRoofs(raw).flatMap((r, i) => (isObj(r) && (ids.includes(String(r.floor)) || (typeof r.wall === 'string' && ids.some((id) => r.wall.startsWith(id + '.')))) ? [i] : []));
  return { fis, ris };
}

/** The raw index of a normalized wall ("ground.walls[3]" -> 3). */
const wallIndex = (src: string): number => { const m = /\.walls\[(\d+)\]/.exec(src); return m ? Number(m[1]) : -1; };

/** How the copy here sits against the file: the quarter turn and shift that take the file's walls onto the copy's
 *  (the one most walls agree on, so a few walls changed on either side do not matter), and how much higher it is. */
function placement(here: House, raw: any, src: Source, ch: Chosen, ids: Record<string, string>): { f: Frame; raised: number } {
  const votes = new Map<string, { f: Frame; n: number }>(), dz = new Map<number, number>();
  const sfloors = list(src.raw.floors);
  for (const fi of ch.fis) {
    const sf = sfloors[fi], sid = String(sf.id), pid = ids[sid] ?? sid;
    const pf = list(raw.floors).find((x) => isObj(x) && String(x.id) === pid);
    const sh = src.house.floors.find((x) => x.id === sid), ph = here.floors.find((x) => x.id === pid);
    if (!pf || !sh || !ph) continue;
    const d = r3(Number(pf.z ?? 0) - Number(sf.z ?? 0));
    dz.set(d, (dz.get(d) ?? 0) + 1);
    const pw = list(pf.walls);
    const placedIndex = (j: number): number => {
      const id = sfloors[fi].walls?.[j]?.id;
      if (typeof id !== 'string') return j;
      const want = ids[id] ?? id;
      return pw.findIndex((w) => isObj(w) && w.id === want);
    };
    const mid = (r: number[]) => [(r[0]! + r[2]!) / 2, (r[1]! + r[3]!) / 2];
    const byIndex = (ws: House['floors'][number]['walls']) => { const m = new Map<number, number[][]>(); for (const w of ws) { const j = wallIndex(w.src); if (j >= 0) m.set(j, [...(m.get(j) ?? []), mid(w.rect)]); } return m; };
    const sw = byIndex(sh.walls), pws = byIndex(ph.walls);
    for (const [j, pts] of sw) {
      const other = pws.get(placedIndex(j));
      if (!other || other.length !== pts.length) continue;
      pts.forEach((p, k) => {
        for (const q of [0, 1, 2, 3] as const) {
          const t = turnAt({ q, k: [0, 0] }, p), o = other[k]!;
          const f: Frame = { q, k: [r3(o[0]! - t[0]!), r3(o[1]! - t[1]!)] };
          const key = `${q}:${f.k[0]}:${f.k[1]}`;
          const v = votes.get(key);
          if (v) v.n++; else votes.set(key, { f, n: 1 });
        }
      });
    }
  }
  const best = [...votes.values()].sort((a, b) => b.n - a.n)[0];
  if (!best) return fail(`none of ${ch.b ?? 'its'} walls in ${src.what} match the building here, so where it stands cannot be told: place it again with building.import`, 'building');
  const raised = [...dz].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  return { f: { q: best.f.q, k: [best.f.k[0] + 0, best.f.k[1] + 0] }, raised };
}

const childList = (v: unknown) => Array.isArray(v) && v.some(isObj);
/** `now` takes `was`'s own keys (its measurements and marks), keeping its own child lists (a wall's openings, a floor's walls). */
function keepOwn(now: Record<string, any>, was: Record<string, any>): void {
  for (const k of Object.keys(now)) if (!childList(now[k]) && !(k in was)) delete now[k];
  for (const [k, v] of Object.entries(was)) if (!childList(v)) now[k] = clone(v);
}

const at = (root: any, path: (string | number)[]) => path.reduce((v: any, k) => (v == null ? v : v[k]), root);

export interface Conflict { id: string; quantity?: string; here?: string; file?: string; removed_in_file?: true }

/** A marked element by id, a hidden run too (its marks are its own: hidden-certainty.ts). */
const find = (raw: any, id: string): { value: any; path: (string | number)[]; confirmed: Iterable<string> } | null =>
  findMarked(raw, id) ?? ((r) => (r ? { value: r.value, path: r.path, confirmed: r.run.confirmed ?? [] } : null))(hiddenRuns(raw).get(id));

/** A run kept as it is here keeps the wall it is in: one the file no longer has comes back with it, as for an opening. */
function keepWall(trial: any, raw: any, id: string): void {
  const was = hiddenRuns(raw).get(id);
  if (!was?.wall || hiddenRuns(trial).get(id)?.wall) return;
  const into = trial.floors.find((x: any) => isObj(x) && String(x.id) === was.floor);
  if (into) (into.walls ??= []).push(clone(was.wall));
}

/** building.refresh into the document. A refusal throws before anything is written. */
export function refreshBuilding(doc: HouseDocument, c: Command): { change: Record<string, unknown>; building: string } {
  if (typeof c.building !== 'string' || !c.building.trim()) fail('building is the placed building\'s name', 'building');
  const name = (c.building as string).trim();
  const raw = doc.raw();
  if (!list(raw.floors).some((f) => isObj(f) && f.building === name)) fail(`there is no detached building '${name}'`, 'building');
  const link = sourceOfBuilding(raw, name) ?? fail(`${name} was not placed from a file (it has no source in buildings:), so there is nothing to refresh it from`, 'building');
  if (typeof c.text !== 'string') fail(`text is the present contents of ${link.file}`, 'text');
  if (hasOldRoofs(raw)) fail('this house\'s roofs are written the old way (site.roofs): run home-studio migrate first', 'building');
  const pin = isObj(link.ids) ? link.ids : {};
  const src = sourceOf({ op: 'building.import', text: c.text, file: link.file });
  const ch = chooseIn(src, typeof link.building === 'string' ? link.building : null, 'text');
  let here: House;
  try { here = normalize(raw); } catch (e) { return fail(`this house does not load: ${(e as Error).message}`, 'building'); }
  const { f, raised } = placement(here, raw, src, ch, pin);

  // the house without the building: where the new copy goes
  const { fis, ris } = partsOf(raw, name);
  const without = clone(raw);
  const roofs = rawRoofs(without);
  for (const i of [...ris].reverse()) roofs.splice(i, 1);
  for (const i of [...fis].reverse()) without.floors.splice(i, 1);
  const got = bring(without, src, ch, { name, f, raised, keep: link.keep_entities === true, prefix: '', pin });

  // the house with the new copy, as it would be
  const trial = clone(without);
  trial.floors.splice(fis[0]!, 0, ...got.floors);
  if (got.roofs.length) {
    if (roofLevelIndex(trial) < 0) trial.floors.push({ id: 'roof', kind: 'roof', roofs: [] });
    const rl = trial.floors[roofLevelIndex(trial)];
    rl.roofs = [...list(rl.roofs), ...got.roofs];
  }
  for (const [kind, id, v] of got.defs) (trial[kind] ??= {})[id] = v;

  // the copy's Home Assistant bindings are real twin data: they stay, by id (the file's only where the copy has none)
  const oldFloors = fis.map((i) => raw.floors[i]), oldRoofs = ris.map((i) => rawRoofs(raw)[i]);
  let bindings = 0;
  for (const nf of got.floors) bindings += carryBindings(oldFloors.find((x) => String(x.id) === String(nf.id)), nf);
  for (const nr of got.roofs) bindings += carryBindings(oldRoofs.find((x) => isObj(x) && x.name !== undefined && x.name === nr.name), nr);
  // was anything edited here since it was placed or last refreshed? (a move or turn does not count)
  const untouched = typeof link.copy_hash === 'string' && copyHash(oldFloors, oldRoofs, f, raised) === link.copy_hash;

  // confirmed measurements here win: keep each element whose confirmed quantity would change, or that would go
  const conflicts: Conflict[] = [];
  for (let round = 0; round < 5; round++) {
    let r;
    try { r = certaintyCheck(raw, trial); } catch (e) { return fail(`${src.what} does not fit here: ${(e as Error).message}`, 'text'); }
    if (!r.violations.length && !r.deleted.length) break;
    if (round === 4) fail(refusalText(r), 'text');
    for (const v of r.violations) {
      const now = find(trial, v.id), was = find(raw, v.id);
      if (!now || !was || !isObj(now.value) || !isObj(was.value)) fail(refusalText(r), 'text');
      keepOwn(now!.value, was!.value);
      if (v.kind === 'hidden') keepWall(trial, raw, v.id);
      if (v.why === 'changed' && !conflicts.some((x) => x.id === v.id && x.quantity === v.quantity)) conflicts.push({ id: v.id, quantity: v.quantity, here: v.from, file: v.to });
    }
    for (const d of r.deleted) {
      const was = find(raw, d.id);
      if (!was || was.path[0] !== 'floors') continue;
      const floorId = String(raw.floors[was.path[1] as number]?.id);
      const into = trial.floors.find((x: any) => isObj(x) && String(x.id) === floorId);
      const rest = was.path.slice(2);
      if (!rest.length) trial.floors.splice(fis[0]!, 0, clone(raw.floors[was.path[1] as number]));
      else if (!into) fail(`${d.id} is confirmed here, and ${src.what} no longer has its floor ${floorId}: unlock it or remove it here first`, 'text');
      else if (rest[2] === 'openings') {
        const wall = at(raw, was.path.slice(0, 4));
        const host = list(into[rest[0] as string]).find((w) => isObj(w) && isObj(wall) && wall.id !== undefined && w.id === wall.id);
        if (host) (host.openings ??= []).push(clone(was.value));
        else (into[rest[0] as string] ??= []).push(clone(wall));
      } else (into[rest[0] as string] ??= []).push(clone(was.value));
      if (d.kind === 'hidden') keepWall(trial, raw, d.id);
      conflicts.push({ id: d.id, ...(d.confirmed.length ? { quantity: d.confirmed.join(',') } : {}), removed_in_file: true });
    }
  }

  // a confirmed run kept here must still fit the wall the file now has
  for (const [id, at] of hiddenRuns(trial)) {
    if (!at.wall || !hiddenRuns(raw).get(id)?.run.confirmed?.length) continue;
    const al = at.run.in_wall!.along, end = Array.isArray(al) ? al[1] : al;
    const [a, b] = Array.isArray(at.wall) ? [at.wall.slice(0, 2), at.wall.slice(2, 4)] : [at.wall.from, at.wall.to];
    if (!at.wall.bulge && end > Math.hypot(b[0] - a[0], b[1] - a[1]) + 0.002) fail(`${id} is confirmed here (${showRun(at.run, 'position')}), and ${src.what} has that wall too short for it: unlock it or remove it here first`, 'text');
  }

  // what changes, element by element
  const view = (floors: any[], rs: any[]) => ({ floors: [...floors, { id: '@roofs', roofs: rs }] });
  const before = view(oldFloors, oldRoofs);
  const newFloors = trial.floors.filter((x: any) => isObj(x) && x.kind !== 'roof' && x.building === name);
  const newRoofs = rawRoofs(trial).filter((r) => got.roofs.includes(r));
  const diff = diffElements(before, view(newFloors, newRoofs));
  const keys = (op: string) => diff.filter((d) => d.op === op).map((d) => d.key);
  const hash = textHash(c.text as string);
  const same = link.hash === hash;
  const kept = new Set(conflicts.map((x) => x.id));
  const overwritten = same && !untouched ? diff.map((d) => d.key).filter((k) => !kept.has(k.split('/').pop()!)) : [];

  // write it: the old copy out, the new one in at the same place in the list, the link brought up to date
  const R = rawRoofs(raw).length, base = roofsPath(raw);
  if (ris.length && ris.length === R && !got.roofs.length) doc.remove(base);
  else for (const i of [...ris].reverse()) doc.remove([...base, i]);
  for (const i of [...fis].reverse()) doc.remove(['floors', i]);
  newFloors.forEach((e: any, k: number) => {   // as insertFloor does it (building-move.ts), at the old copy's place
    const i = fis[0]! + k, { walls, ...head } = e;
    doc.insert(['floors'], i, { ...head, walls: [{ x: 0 }] });
    if (walls === undefined) doc.remove(['floors', i, 'walls']); else doc.set(['floors', i, 'walls'], walls);
  });
  if (newRoofs.length) {
    if (roofLevelIndex(doc.raw()) < 0) moveRoofsToLevel(doc, { create: true });
    for (const e of newRoofs) doc.insert(roofsPath(doc.raw()), rawRoofs(doc.raw()).length, e);
  }
  for (const [kind, id, v] of got.defs) {
    if (isObj(doc.raw()[kind])) doc.set([kind, id], v);
    else doc.set([kind], { [id]: v });
  }
  const entry = buildingEntry(doc.raw(), name);
  doc.set(['buildings', entry, 'source'], { ...link, hash, ids: got.all, copy_hash: copyHash(newFloors, newRoofs, f, raised) });
  try { doc.house(); } catch (e) { fail((e as Error).message, 'text'); }
  return {
    change: {
      building: name, file: link.file, added: keys('add'), removed: keys('remove'), changed: keys('change'), conflicts, overwritten,
      ...(same || untouched ? {} : { warning: `edits made here to ${name} since it was placed, other than confirmed measurements, are replaced by ${link.file}` }),
      hash, unchanged_file: same, untouched, ...(bindings ? { bindings_kept: bindings } : {}), ...(got.needs.length ? { needs: got.needs } : {}), ...(Object.keys(got.dropped).length ? { dropped: got.dropped } : {}),
    },
    building: name,
  };
}

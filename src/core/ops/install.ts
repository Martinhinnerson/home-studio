// replace, confirm and history of an element's installation (#319, src/core/installs.ts says what they mean). They change
// the file through the document, so comments and order stay. The command layer (src/app/commands.ts) can dispatch
// `installCommand` for the editor; the CLI (src/cli/install.ts) calls it directly.
//   {"op":"install.replace","id":"ground:lamp:hall","entity":"light.hall_2","date":"2026-03-02","note":"new bulb"}
//   {"op":"install.confirm","id":"ground:lamp:hall"}
import type { HouseDocument, Path } from '../document.ts';
import { uids } from '../normalize.ts';
import { ENTITY, InstallError, UNKNOWN_DATE, currentIndex, dateAfter, isInstallDate, installsOf, isConfirmed, isOpen as open, pendingIndex, record, srcOf, type Install, type InstallRecord } from '../installs.ts';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

export type InstallCommand =
  | { op: 'install.replace'; id: string; entity: string; date?: string | null; note?: string; device?: string }
  | { op: 'install.confirm'; id: string };

/** For COMMANDS in src/app/commands.ts (edit --help). */
export const INSTALL_COMMANDS = [
  { op: 'install.replace', fields: ['id', 'entity', 'date', 'note', 'device'], summary: 'a new device in the place of a lamp, device or bound element: closes the current install (to: date, a day, month or year; default today; null: not known) and adds the new entity unconfirmed. Until install.confirm nothing is bound there (twin, live states and controls skip it)', example: '{"op":"install.replace","id":"ground:lamp:hall","entity":"light.hall_2","date":"2026-03-02","note":"new bulb"}' },
  { op: 'install.confirm', fields: ['id'], summary: 'confirm the replacement waiting at an element: it becomes the binding', example: '{"op":"install.confirm","id":"ground:lamp:hall"}' },
];

export function installCommand(doc: HouseDocument, c: InstallCommand) {
  if (c.op === 'install.replace') return { change: replaceInstall(doc, c.id, c) };
  return { change: confirmInstall(doc, c.id) };
}


export interface Bound { path: Path; el: Record<string, any>; src: string; uid?: string }

/** The bound element `ref` names: a uid (`ground:lamp:hall`, a device's id) or a place in the file (`ground.lamps[0]`,
 *  `ground.walls[2].openings[0]` — a door's binding is on its `door:` — `ground.motion[1]`). */
export function findBound(doc: HouseDocument, ref: string): Bound {
  const raw = doc.raw();
  let path: Path | null = doc.findItem(ref)?.path ?? null;
  let uid: string | undefined = path ? ref : undefined;
  if (!path) {
    try { path = doc.pathOf(ref); } catch { path = null; }
    if (path && !isObj(doc.get(path))) path = null;
  }
  if (!path) throw new InstallError(`'${ref}' is no lamp, device or bound element (a uid like ground:lamp:hall, or a place like ground.lamps[0])`);
  let el = doc.get(path) as Record<string, any>;
  if (!('entity' in el) && !('installs' in el) && isObj(el.door)) { path = [...path, 'door']; el = el.door; }
  if (!uid) { const m = /^floors,(\d+),(\w+),(\d+)$|^site,(\w+),(\d+)$/.exec(path.join(',')); if (m) uid = uids(raw).get(m[1] !== undefined ? `${raw.floors[Number(m[1])].id}|${m[2]}|${m[3]}` : `site|${m[4]}|${m[5]}`); }
  return { path, el, src: srcOf(raw, path), ...(uid ? { uid } : {}) };
}

// ---- replace and confirm ------------------------------------------------------------------------------------------

const today = () => new Date().toISOString().slice(0, 10);
const writeList = (l: Install[]) => l.map((i) => {
  const o: Record<string, unknown> = { entity: i.entity };
  for (const k of ['device', 'from', 'to', 'note'] as const) if (i[k] !== undefined) o[k] = i[k];
  if (i.confirmed === false) o.confirmed = false;
  return o;
});

function checkDate(d: string) { if (!isInstallDate(d)) throw new InstallError(`'${d}' is not a date like 2026-03-02, 2026-03 or 2026`); }

/** The history so far, starting one from a plain `entity:` (installed: unknown) when there is none. */
function historyOf(el: Record<string, any>): Install[] {
  const l = installsOf(el.installs);
  if (!l.length && typeof el.entity === 'string' && el.entity) return [{ entity: el.entity }];
  return l;
}

/** A lamp's name, and so its uid, follows its entity when it has neither `id` nor `name`: write the name it has now,
 *  so the place keeps its identity when the entity changes. */
function pinIdentity(doc: HouseDocument, b: Bound) {
  if (b.el.id !== undefined || b.el.name !== undefined || b.path.at(-2) !== 'lamps') return;
  const e = typeof b.el.entity === 'string' && b.el.entity ? b.el.entity : null;
  if (e) doc.set([...b.path, 'name'], e.slice(e.indexOf('.') + 1));
}

/** Writes the history and the element's `entity` (its current binding, or none). */
function write(doc: HouseDocument, b: Bound, list: Install[]) {
  doc.set([...b.path, 'installs'], writeList(list));
  const k = currentIndex(list);
  if (k >= 0) doc.set([...b.path, 'entity'], list[k].entity);
  else if (doc.get([...b.path, 'entity']) !== undefined) doc.remove([...b.path, 'entity']);
}

/** `date`: when it was replaced; left out is today, null is not known (nothing is invented). */
export interface ReplaceOptions { entity: string; date?: string | null; note?: string; device?: string }

/** A new device in the place of `ref`: closes the current install (`to: date`) and adds the new one unconfirmed. Until
 *  `confirmInstall`, the element is bound to nothing. A replacement that is still waiting is dropped for the new one. */
export function replaceInstall(doc: HouseDocument, ref: string, o: ReplaceOptions) {
  if (typeof o.entity !== 'string' || !ENTITY.test(o.entity)) throw new InstallError(`'${o.entity}' is not an entity id like light.hall`);
  const date = o.date === null ? null : o.date ?? today();
  if (date !== null) checkDate(date);
  const b = findBound(doc, ref);
  let list = historyOf(b.el);
  const dropped = list.filter((i) => !isConfirmed(i) && open(i)).map((i) => i.entity);
  list = list.filter((i) => isConfirmed(i) || !open(i));
  const k = currentIndex(list);
  if (k >= 0 && list[k].entity === o.entity) throw new InstallError(`${b.src} is already bound to ${o.entity}`);
  const closed = k >= 0 ? list[k].entity : null;
  if (k >= 0) {
    if (date !== null && list[k].from && dateAfter(list[k].from!, date)) throw new InstallError(`${closed} was installed on ${list[k].from}, after ${date}`);
    list[k] = { ...list[k], to: date ?? UNKNOWN_DATE };
  }
  list.push({ entity: o.entity, ...(o.device ? { device: o.device } : {}), ...(date !== null ? { from: date } : {}), ...(o.note ? { note: o.note } : {}), confirmed: false });
  pinIdentity(doc, b);
  write(doc, b, list);
  return { element: b.uid ?? b.src, src: b.src, closed, pending: o.entity, date, ...(dropped.length ? { dropped } : {}) };
}

/** Confirms the replacement waiting at `ref`: it becomes the binding that the twin and live controls use. */
export function confirmInstall(doc: HouseDocument, ref: string) {
  const b = findBound(doc, ref);
  const list = installsOf(b.el.installs), k = pendingIndex(list);
  if (k < 0) throw new InstallError(`${b.src} has no replacement waiting for confirmation (replace it first)`);
  const { confirmed: _, ...rest } = list[k];
  list[k] = rest;
  write(doc, b, list);
  return { element: b.uid ?? b.src, src: b.src, entity: rest.entity, from: rest.from ?? null };
}

/** Writes a corrected history for `ref` (an entry added, changed or removed); an empty list removes `installs:` and the
 *  binding. One added or removed entry leaves the others, and their comments, as they are. */
export function setHistory(doc: HouseDocument, ref: string, list: Install[]) {
  for (const i of list) {
    if (!ENTITY.test(i.entity)) throw new InstallError(`'${i.entity}' is not an entity id like light.hall`);
    if (i.from !== undefined) checkDate(i.from);
    if (i.to !== undefined && i.to !== UNKNOWN_DATE) checkDate(i.to);
  }
  const b = findBound(doc, ref);
  pinIdentity(doc, b);
  if (!list.length) {
    for (const k of ['installs', 'entity']) if (doc.get([...b.path, k]) !== undefined) doc.remove([...b.path, k]);
    return;
  }
  const at = [...b.path, 'installs'], next = writeList(list);
  const old = Array.isArray(b.el.installs) ? writeList(installsOf(b.el.installs)) : null;
  const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
  if (old && old.length === b.el.installs.length && Math.abs(old.length - next.length) === 1) {
    const [long, short] = old.length > next.length ? [old, next] : [next, old];
    const k = long.findIndex((x, i) => !same(x, short[i]));
    if (same(long.toSpliced(k, 1), short)) {
      if (next.length > old.length) doc.insert(at, k, next[k]); else doc.remove([...at, k]);
    }
  }
  write(doc, b, list);
}

/** The history of `ref`, oldest first, with the current binding and any waiting replacement. */
export function installHistory(doc: HouseDocument, ref: string): InstallRecord {
  const b = findBound(doc, ref);
  const r = record({ ...b.el, installs: historyOf(b.el) }, b.src);
  return { ...r, ...(b.uid ? { uid: b.uid } : {}) };
}

export function historyText(r: InstallRecord): string {
  const L = [`${r.uid ?? r.src}${r.uid ? `  (${r.src})` : ''}: ${r.entity ? `bound to ${r.entity}` : 'not bound'}${r.pending ? `; ${r.pending} waits for confirmation` : ''}`];
  for (const i of r.history) {
    const state = !isConfirmed(i) && open(i) ? 'unconfirmed' : open(i) ? 'current' : 'removed';
    L.push(`  ${(i.from ?? '?').padEnd(10)} – ${(i.to ?? '').padEnd(10)}  ${i.entity.padEnd(34)} ${state}${i.device ? `  device ${i.device}` : ''}${i.note ? `  "${i.note}"` : ''}`);
  }
  return L.join('\n');
}


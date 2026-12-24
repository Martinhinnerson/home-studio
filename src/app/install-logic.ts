// Installation history (#430, #319) as the inspector uses it: which places can hold a device, the corrected lists and
// what each change does to the Home Assistant link. DOM-free.
import { HouseDocument, type Path } from '../core/document.ts';
import { ENTITY, UNKNOWN_DATE, boundEntity, currentIndex, dateAfter, installsOf, isInstallDate, isOpen, pendingIndex, srcOf, type Install } from '../core/installs.ts';
import { confirmInstall, replaceInstall, setHistory } from '../core/ops/install.ts';
import { t } from './i18n.ts';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const holds = (v: unknown) => isObj(v) && ('installs' in v || 'entity' in v);
const LISTS = new Set(['lamps', 'devices', 'motion', 'leaks', 'furniture', 'outdoor']);

/** Where the selection keeps its device, or null when it cannot hold one. A door keeps it on `door:`. */
export function devicePlace(doc: HouseDocument, path: Path, kind: string): Path | null {
  const v: any = doc.get(path);
  if (!isObj(v)) return null;
  if (kind === 'opening') return holds(v) ? path : v.type === 'door' || v.door ? [...path, 'door'] : null;
  const list = path[0] === 'floors' ? path[2] : path[1];
  if (kind === 'item' && typeof list === 'string' && LISTS.has(list)) return path;
  return holds(v) && kind !== 'room' && kind !== 'wall' ? path : null;
}

/** The history at a place, oldest first; a plain `entity:` is one entry with nothing known about it. */
export function entriesAt(doc: HouseDocument, path: Path): Install[] {
  const v: any = doc.get(path);
  if (!isObj(v)) return [];
  const list = installsOf(v.installs);
  return !list.length && typeof v.entity === 'string' && v.entity ? [{ entity: v.entity }] : list;
}

export interface Entry { entity: string; device: string; from: string; to: string; note: string }
export type Checked = { ok: true; value: Install } | { ok: false; message: string };

/** The typed fields as an entry. An empty date is not known: nothing is filled in. `closed`: it was removed. */
export function readEntry(f: Entry, closed: boolean): Checked {
  const entity = f.entity.trim(), from = f.from.trim(), to = f.to.trim();
  if (!ENTITY.test(entity)) return { ok: false, message: t('Enter a Home Assistant entity, like light.hall') };
  for (const d of [from, closed ? to : '']) if (d && !isInstallDate(d)) return { ok: false, message: t('"{d}" is not a date. Write a year, a month or a day, like 2026, 2026-03 or 2026-03-02.', { d }) };
  if (closed && from && to && dateAfter(from, to)) return { ok: false, message: t('It cannot be removed before it was installed.') };
  return { ok: true, value: { entity, ...(f.device.trim() ? { device: f.device.trim() } : {}), ...(from ? { from } : {}),
    ...(closed ? { to: to || UNKNOWN_DATE } : {}), ...(f.note.trim() ? { note: f.note.trim() } : {}) } };
}

/** An earlier device, placed by its date (not known: first). */
export function addEarlier(list: Install[], entry: Install): Install[] {
  const later = entry.from ? list.findIndex((i) => i.from && dateAfter(i.from, entry.from!)) : 0, now = list.findIndex(isOpen);
  return list.toSpliced(later >= 0 ? later : now >= 0 ? now : list.length, 0, entry);
}

export const correct = (list: Install[], k: number, entry: Install): Install[] =>
  list.map((i, n) => (n === k ? { ...entry, ...(i.confirmed === false ? { confirmed: false } : {}) } : i));

export const removeAt = (list: Install[], k: number): Install[] => list.toSpliced(k, 1);

/** Takes back the waiting replacement: the device it closed is in place again. */
export function cancelReplacement(list: Install[]): Install[] {
  const k = pendingIndex(list);
  if (k < 0) return list;
  const rest = removeAt(list, k), at = list[k]!.from ?? UNKNOWN_DATE;
  if (currentIndex(rest) >= 0) return rest;
  const old = rest.findLastIndex((i) => i.to === at);
  return rest.map((i, n) => { if (n !== old) return i; const { to: _, ...open } = i; return open; });
}

export interface Replacement { entity: string; device: string; date: string; note: string; linkNow: boolean }

/** Replace the device at `path`, inside an edit. An empty date is not known. */
export function applyReplacement(doc: HouseDocument, path: Path, r: Replacement): void {
  if (!isObj(doc.get(path))) doc.set(path, {});                // a door with no `door:` mapping yet
  const ref = srcOf(doc.raw(), path);
  replaceInstall(doc, ref, { entity: r.entity.trim(), date: r.date.trim() || null, ...(r.note.trim() ? { note: r.note.trim() } : {}), ...(r.device.trim() ? { device: r.device.trim() } : {}) });
  if (r.linkNow) confirmInstall(doc, ref);
}

export function applyList(doc: HouseDocument, path: Path, list: Install[]): void {
  if (!isObj(doc.get(path))) doc.set(path, {});
  setHistory(doc, srcOf(doc.raw(), path), list);
}

export function checkReplacement(list: Install[], r: Replacement): string | null {
  const read = readEntry({ entity: r.entity, device: r.device, from: r.date, to: '', note: r.note }, false);
  if (!read.ok) return read.message;
  const k = currentIndex(list), now = list[k];
  if (now?.entity === read.value.entity) return t('This place is already linked to {e}.', { e: now.entity });
  if (now?.from && read.value.from && dateAfter(now.from, read.value.from)) return t('{e} was installed {d}, after that date.', { e: now.entity, d: now.from });
  return null;
}

/** The link before and after `change`, tried on a copy. */
export function linkChange(doc: HouseDocument, path: Path, change: (d: HouseDocument) => void): { before: string | null; after: string | null } {
  const copy = HouseDocument.parse(doc.toString()), before = boundEntity(copy.get(path));
  change(copy);
  return { before, after: boundEntity(copy.get(path)) };
}

/** What to ask before a change of link; null when the link stays as it is. */
export function linkWarning({ before, after }: { before: string | null; after: string | null }): string | null {
  if (before === after) return null;
  const what = before && after ? t('This place is linked to {a}. It will be linked to {b} instead.', { a: before, b: after })
    : before ? t('This place is linked to {a}. It will not be linked to anything.', { a: before })
      : t('This place is not linked to anything. It will be linked to {b}.', { b: after! });
  return `${t('Change the Home Assistant link?')}\n\n${what}`;
}

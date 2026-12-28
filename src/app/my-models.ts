// The person's own furniture (#418): pieces described as parts, kept on this computer by the local server
// (library-api.ts) and used in any house. Placing one copies its description into the house file (`models:`), so the
// house does not need the library.
import { HOUSE_MODEL, type ModelSpec } from '../core/model-spec.ts';
import type { LibraryEntry } from '../agent/task-protocol.ts';
import type { HouseDocument } from '../core/document.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { t } from './i18n.ts';

const CATEGORY: Record<string, string> = { Outdoor: t('Outdoor'), Storage: t('Storage'), Other: t('Other') };   // the rest are the catalogue's
export const categoryName = (c: string): string => CATEGORY[c] ?? t(c);

let entries: LibraryEntry[] = [];
let on = false;
const listeners = new Set<() => void>();
export const myModels = (): readonly LibraryEntry[] => entries;
/** The server keeps a library (not on the public demo page). */
export const hasLibrary = (): boolean => on;
export const onMyModels = (f: () => void): void => { listeners.add(f); };
const changed = () => { for (const f of listeners) f(); };

async function answer(r: Response): Promise<any> {
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error(body?.message ?? body?.error ?? `HTTP ${r.status}`);
  return body;
}
const at = (id: string) => `api/library/models/${encodeURIComponent(id)}`;

export async function loadMyModels(): Promise<void> {
  entries = (await answer(await fetch('api/library/models'))).models ?? [];
  on = true;
  changed();
}

/** A free id from a name: `oak-side-table`, `oak-side-table-2` … */
export function freeId(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'piece';
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  return id;
}

/** Save a piece under its own id, or a free one from its name. */
export async function saveMyModel(spec: ModelSpec, id?: string, by: 'ai' | 'person' = 'ai'): Promise<LibraryEntry> {
  const entry: LibraryEntry = await answer(await fetch(at(id ?? freeId(spec.name, entries.map((e) => e.id))), {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spec, made: new Date().toISOString(), by }),
  }));
  entries = [entry, ...entries.filter((e) => e.id !== entry.id)];
  changed();
  return entry;
}

export async function removeMyModel(id: string): Promise<void> {
  await answer(await fetch(at(id), { method: 'DELETE' }));
  entries = entries.filter((e) => e.id !== id);
  changed();
}

const same = (a: unknown, b: unknown) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
function sorted(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sorted);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)]));
  return v;
}

/** The house's `model:` for this piece and, when the house does not have it yet, the command that puts it there. A
 *  different piece of the same name keeps its own. */
export function houseModelFor(raw: any, id: string, spec: ModelSpec): { model: string; add: EditCommand | null } {
  const have: Record<string, unknown> = raw.models ?? {};
  const known = Object.keys(have).find((k) => same(have[k], spec));
  if (known) return { model: HOUSE_MODEL + known, add: null };
  const free = freeId(id, Object.keys(have));
  return { model: HOUSE_MODEL + free, add: { op: 'model.add', id: free, spec } as unknown as EditCommand };
}

/** The house's `model:` for this piece; its description goes into the document unless the house has it already. */
export function putInHouse(doc: HouseDocument, id: string, spec: ModelSpec): string {
  const { model, add } = houseModelFor(doc.raw(), id, spec);
  if (add) applyCommands(doc, [add]);
  return model;
}

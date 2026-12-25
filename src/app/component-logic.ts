// Components and the house's opening styles in the editor (#547, on #222): which components fit a thing, which of
// a thing's keys come from its component and which it overrides, use counts, and the commands that make a component
// from a selection. Pure: reads the raw house, returns values and commands; the panel (panel-components.ts) runs them.

import { applyComponent, COMPONENT_LOCAL_KEYS, componentHolders, COMPONENT_ID, resolveComponents } from '../core/components.ts';
import { styleUses } from '../core/ops/component.ts';
import { uidKey, uids } from '../core/normalize.ts';
import { OPENING_STYLES, resolveStyles, styleIds } from '../geom/opening-styles.ts';
import type { EditCommand } from './commands.ts';

type Obj = Record<string, any>;
type Path = (string | number)[];
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const LOCAL = new Set<string>([...COMPONENT_LOCAL_KEYS, 'type', 'like']);

/** Whether a path names a thing that may use a component: furniture, a garden thing or a site feature. */
export function isHolderPath(path: readonly (string | number)[]): boolean {
  return (path.length === 4 && path[0] === 'floors' && path[2] === 'furniture') || (path.length === 3 && path[0] === 'site' && (path[1] === 'outdoor' || path[1] === 'features'));
}

/** The uid of the thing at a holder path (as `component.use` names it), or null. */
export function uidAt(raw: any, path: readonly (string | number)[]): string | null {
  if (!isHolderPath(path)) return null;
  const sec = path[0] === 'site' ? 'site' : String(raw?.floors?.[path[1] as number]?.id ?? '');
  const lst = path[0] === 'site' ? String(path[1]) : 'furniture';
  try { return uids(raw).get(uidKey(sec, lst, Number(path[path.length - 1]))) ?? null; } catch { return null; }
}

/** The components a thing of `type` may use (a component for another type is left out), in the file's order. */
export function componentChoices(raw: any, type: unknown): { id: string; type?: string }[] {
  const { defs } = resolveComponents(raw?.components);
  const want = typeof type === 'string' && type ? type : 'box';
  return Object.entries(defs).filter(([, d]) => d.type === undefined || d.type === want).map(([id, d]) => ({ id, ...(d.type ? { type: d.type } : {}) }));
}

export interface ComponentField { key: string; value: unknown; own: boolean }

/** The thing with its component's keys under its own (what is built); the thing itself when it uses none. */
export function mergedThing(raw: any, item: Obj): Obj {
  if (!isObj(item) || typeof item.component !== 'string') return item;
  const r = applyComponent(item, resolveComponents(raw?.components).defs, 'item');
  return 'item' in r ? r.item : item;
}

/** The keys a thing's component gives, each with the value that counts and whether the thing overrides it. */
export function componentFields(raw: any, item: Obj): ComponentField[] {
  if (!isObj(item) || typeof item.component !== 'string') return [];
  const def = resolveComponents(raw?.components).defs[item.component];
  if (!def) return [];
  const merged = mergedThing(raw, item);
  return Object.keys(def).filter((k) => k !== 'type').map((key) => ({ key, value: merged[key] ?? null, own: item[key] !== undefined }));
}

/** How many things use each component, and how many other components are `like` it. */
export function componentUseCounts(raw: any): Map<string, { uses: number; likes: number }> {
  const out = new Map<string, { uses: number; likes: number }>();
  const defs = isObj(raw?.components) ? raw.components : {};
  for (const id of Object.keys(defs)) out.set(id, { uses: 0, likes: 0 });
  for (const { item } of componentHolders(raw)) { const c = out.get(item.component); if (c) c.uses++; }
  for (const e of Object.values(defs)) { const c = isObj(e) && typeof e.like === 'string' ? out.get(e.like) : undefined; if (c) c.likes++; }
  return out;
}

/** How many openings use each of the house's own styles, and how many styles are `like` it. */
export function styleUseCounts(raw: any): Map<string, { uses: number; likes: number }> {
  const out = new Map<string, { uses: number; likes: number }>();
  const defs = isObj(raw?.opening_styles) ? raw.opening_styles : {};
  for (const id of Object.keys(defs)) out.set(id, { uses: styleUses(raw, id).length, likes: 0 });
  for (const e of Object.values(defs)) { const c = isObj(e) && typeof e.like === 'string' ? out.get(e.like) : undefined; if (c) c.likes++; }
  return out;
}

/** The styles an opening of `kind` may take: the house's own first (`house: true`), then the built-in ones. */
export function styleChoices(raw: any, kind: 'door' | 'window'): { id: string; label: string; house: boolean }[] {
  const { styles } = resolveStyles(raw?.opening_styles);
  const mine = new Set(Object.keys(isObj(raw?.opening_styles) ? raw.opening_styles : {}));
  return styleIds(kind, styles).map((id) => ({ id, label: String((styles[id] ?? OPENING_STYLES[id])?.label ?? id), house: mine.has(id) }));
}

/** A component id from a name: lowercase, spaces as _, unique among `taken`. */
export function componentId(name: string, taken: Iterable<string>): string {
  const base = name.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9_-]+/g, '_').replace(/^[_-]+|_+$/g, '') || 'component';
  const have = new Set(taken);
  let id = COMPONENT_ID.test(base) ? base : `c_${base}`, n = 2;
  while (have.has(id)) id = `${base}_${n++}`;
  return id;
}

/** The keys every thing gives the same value (their merged keys: a thing that follows a component brings its keys
 *  too), without placement, names, ids or bindings. */
export function sharedKeys(raw: any, items: Obj[]): Obj {
  const all = items.map((i) => mergedThing(raw, i));
  if (!all.length) return {};
  const out: Obj = {};
  for (const [k, v] of Object.entries(all[0])) {
    if (LOCAL.has(k) || v === undefined || v === null) continue;
    if (all.every((x) => JSON.stringify(x[k]) === JSON.stringify(v))) out[k] = structuredClone(v);
  }
  return out;
}

/** The commands that make component `id` from the things at `paths` and make them follow it: their shared keys go
 *  into it (with their type when they share one), and those keys come off the things. Null when nothing fits. */
export function makeComponentCommands(raw: any, paths: Path[], id: string): EditCommand[] | null {
  const items = paths.map((p) => p.reduce((v: any, k) => v?.[k], raw)).filter(isObj);
  const ids = paths.map((p) => uidAt(raw, p));
  if (!items.length || items.length !== paths.length || ids.some((x) => !x)) return null;
  const keys = sharedKeys(raw, items);
  if (!Object.keys(keys).length) return null;
  const types = new Set(items.map((i) => String(i.type ?? 'box')));
  const type = types.size === 1 && items.every((i) => i.type !== undefined) ? [...types][0] : undefined;
  return [
    { op: 'component.add', id, ...(type ? { type } : {}), keys } as unknown as EditCommand,
    { op: 'component.use', id, items: ids as string[], reset: Object.keys(keys) } as unknown as EditCommand,
  ];
}

/** A typed value of a definition's key: empty removes it (null); numbers, true/false and [..]/{..} as such. */
export function parseValue(text: string): unknown {
  const s = text.trim();
  if (s === '') return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if (s === 'true' || s === 'false') return s === 'true';
  if (/^[[{]/.test(s)) { try { return JSON.parse(s); } catch { /* as text */ } }
  return s;
}

/** A value as the field shows it (lists and mappings as JSON). */
export const showValue = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

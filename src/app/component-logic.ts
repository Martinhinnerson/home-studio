// Components and the house's opening styles in the editor (#547, on #222): which components fit a thing, which of
// a thing's keys come from its component and which it overrides, use counts, and the commands that make a component
// from a selection. Pure: reads the raw house, returns values and commands; the panel (panel-components.ts) runs them.

import { applyComponent, COMPONENT_LOCAL_KEYS, componentHolders, COMPONENT_ID, KIND_LOCAL_KEYS, KIND_TYPE, railingValue, resolveComponents, type HolderKind, type RailingSlot } from '../core/components.ts';
import { styleUses } from '../core/ops/component.ts';
import { uidKey, uids } from '../core/normalize.ts';
import { OPENING_STYLES, resolveStyles, SLIDES, styleIds } from '../geom/opening-styles.ts';
import { CORNER_KINDS, FRONT_STYLES, KITCHEN_UNITS } from '../geom/kitchen-unit.ts';
import type { EditCommand } from './commands.ts';

type Obj = Record<string, any>;
type Path = (string | number)[];
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const LOCAL = new Set<string>([...COMPONENT_LOCAL_KEYS, 'type', 'like']);

/** What kind of holder a path is (#222 slice 3): a thing (furniture, a device, a garden thing, a site feature), a
 *  lamp, a stair, or a railing slot (a deck's or terrace's `railing`, a balcony's `railing`, a stair's `railing`, a
 *  void's `guard`: the slot, whether or not it holds a mapping yet), with the railing's slot and owner; null for
 *  anything else. Path-only: what is there is not looked at. */
export function holderOf(path: readonly (string | number)[]): { kind: HolderKind; slot?: RailingSlot; owner?: Path } | null {
  const p = path;
  if (p[0] === 'floors' && typeof p[1] === 'number' && typeof p[3] === 'number') {
    if (p.length === 4) {
      if (p[2] === 'furniture' || p[2] === 'devices') return { kind: 'thing' };
      if (p[2] === 'lamps') return { kind: 'lamp' };
      if (p[2] === 'stairs') return { kind: 'stair' };
    }
    if (p.length === 5) {
      const owner = p.slice(0, 4) as Path;
      if (p[2] === 'stairs' && p[4] === 'railing') return { kind: 'railing', slot: 'stair', owner };
      if (p[2] === 'balconies' && p[4] === 'railing') return { kind: 'railing', slot: 'balcony', owner };
      if (p[2] === 'voids' && p[4] === 'guard') return { kind: 'railing', slot: 'void', owner };
    }
    return null;
  }
  if (p[0] === 'site' && typeof p[2] === 'number') {
    if (p.length === 3 && (p[1] === 'outdoor' || p[1] === 'features')) return { kind: 'thing' };
    if (p.length === 4 && p[1] === 'features' && p[3] === 'railing') return { kind: 'railing', slot: 'deck', owner: p.slice(0, 3) as Path };
  }
  return null;
}

/** Whether a path names a place that may use a component: furniture, a device, a lamp, a stair, a garden thing, a
 *  site feature, or a railing slot (see holderOf). */
export const isHolderPath = (path: readonly (string | number)[]): boolean => holderOf(path) !== null;

/** The railing slot of the thing at `path` (a deck or terrace, a balcony, a stair, a void), as a holder path; null
 *  when it has none. */
export function railingSlotOf(raw: any, path: readonly (string | number)[]): Path | null {
  const p = path, v = p.reduce((o: any, k) => o?.[k], raw);
  if (!isObj(v)) return null;
  if (p.length === 3 && p[0] === 'site' && p[1] === 'features' && (v.type === 'deck' || v.type === 'terrace')) return [...p, 'railing'] as Path;
  if (p.length === 4 && p[0] === 'floors' && (p[2] === 'balconies' || p[2] === 'stairs')) return [...p, 'railing'] as Path;
  if (p.length === 4 && p[0] === 'floors' && p[2] === 'voids') return [...p, 'guard'] as Path;
  return null;
}

/** The name `component.use` takes for the holder at `path`: a thing's or lamp's uid, a stair's ref
 *  ("ground.stairs[0]"), and for a railing slot its owner's (a deck's uid, "upper.balconies[0]", "upper.voids[0]").
 *  Null for anything else. */
export function uidAt(raw: any, path: readonly (string | number)[]): string | null {
  const h = holderOf(path);
  if (!h) return null;
  const p = h.owner ?? path;
  if (p[0] === 'floors' && (p[2] === 'stairs' || p[2] === 'balconies' || p[2] === 'voids')) {
    const id = raw?.floors?.[p[1] as number]?.id;
    return id === undefined || id === null ? null : `${id}.${p[2]}[${p[3]}]`;
  }
  const sec = p[0] === 'site' ? 'site' : String(raw?.floors?.[p[1] as number]?.id ?? '');
  const lst = String(p[p.length - 2]);
  try { return uids(raw).get(uidKey(sec, lst, Number(p[p.length - 1]))) ?? null; } catch { return null; }
}

/** The components a holder may use, in the file's order: for a thing those for its `type` (or for any type; a lamp,
 *  stair or railing component is left out), for a lamp, stair or railing only those of that type. */
export function componentChoices(raw: any, type: unknown, kind: HolderKind = 'thing'): { id: string; type?: string }[] {
  const { defs } = resolveComponents(raw?.components);
  const want = kind !== 'thing' ? KIND_TYPE[kind] : typeof type === 'string' && type ? type : 'box';
  return Object.entries(defs).filter(([, d]) => (kind === 'thing' ? d.type === undefined || d.type === want : d.type === want))
    .map(([id, d]) => ({ id, ...(d.type ? { type: d.type } : {}) }));
}

export interface ComponentField { key: string; value: unknown; own: boolean }

/** The thing (or lamp, stair, railing mapping: `kind`) with its component's keys under its own (what is built); the
 *  thing itself when it uses none. */
export function mergedThing(raw: any, item: Obj, kind: HolderKind = 'thing'): Obj {
  if (!isObj(item) || typeof item.component !== 'string') return item;
  const r = applyComponent(item, resolveComponents(raw?.components).defs, 'item', kind);
  return 'item' in r ? r.item : item;
}

/** The keys a holder's component gives, each with the value that counts and whether the holder overrides it. */
export function componentFields(raw: any, item: Obj, kind: HolderKind = 'thing'): ComponentField[] {
  if (!isObj(item) || typeof item.component !== 'string') return [];
  const def = resolveComponents(raw?.components).defs[item.component];
  if (!def) return [];
  const merged = mergedThing(raw, item, kind);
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
 *  too), without placement, names, ids or bindings (nor a lamp's or stair's own keys: `kind`). */
export function sharedKeys(raw: any, items: Obj[], kind: HolderKind = 'thing'): Obj {
  const all = items.map((i) => mergedThing(raw, i, kind));
  if (!all.length) return {};
  const local = new Set([...LOCAL, ...KIND_LOCAL_KEYS[kind]]);
  const out: Obj = {};
  for (const [k, v] of Object.entries(all[0])) {
    if (local.has(k) || v === undefined || v === null) continue;
    if (all.every((x) => JSON.stringify(x[k]) === JSON.stringify(v))) out[k] = structuredClone(v);
  }
  return out;
}

/** The kind of things at `paths` when a component can be made from them: all furniture, devices and garden things,
 *  all lamps or all stairs (a railing's component is made in the House tab). Null otherwise. */
export function makeableKind(paths: readonly (readonly (string | number)[])[]): HolderKind | null {
  const kinds = new Set(paths.map((p) => holderOf(p)?.kind ?? null));
  const [k] = [...kinds];
  return paths.length && kinds.size === 1 && k && k !== 'railing' ? k : null;
}

/** The commands that make component `id` from the things at `paths` and make them follow it: their shared keys go
 *  into it (with their type when they share one; a lamp's or stair's component is of type lamp or stair), and those
 *  keys come off the things. Null when nothing fits. */
export function makeComponentCommands(raw: any, paths: Path[], id: string): EditCommand[] | null {
  const kind = makeableKind(paths);
  const items = paths.map((p) => p.reduce((v: any, k) => v?.[k], raw)).filter(isObj);
  const ids = paths.map((p) => uidAt(raw, p));
  if (!kind || !items.length || items.length !== paths.length || ids.some((x) => !x)) return null;
  const keys = sharedKeys(raw, items, kind);
  if (!Object.keys(keys).length) return null;
  const types = new Set(items.map((i) => String(i.type ?? 'box')));
  const type = kind !== 'thing' ? KIND_TYPE[kind] : types.size === 1 && items.every((i) => i.type !== undefined) ? [...types][0] : undefined;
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

// --- typed controls for a definition's keys (#549) ---------------------------------------------------------------

/** How a key of a component, an opening style or a thing that follows one is edited: a length in the chosen units, a
 *  plain number, a material, a light's colour ([r, g, b]), a checkbox, a choice, a size (width × depth × height), a
 *  kitchen run's units, a mapping of keys (an opening's casing, sill board, threshold ...; `off`: false means none),
 *  text, or the raw JSON when nothing better is known. A group with `optional` is a part the style has only when it
 *  says so: the control puts it in with those values and takes it out. */
export type KeyControl =
  | { kind: 'length' } | { kind: 'number'; whole?: boolean } | { kind: 'material' } | { kind: 'colour' } | { kind: 'bool' }
  | { kind: 'enum'; options: readonly string[] } | { kind: 'size' } | { kind: 'units' }
  | { kind: 'group'; keys: readonly string[]; off: boolean; optional?: Record<string, unknown> } | { kind: 'text' } | { kind: 'json' };

/** Where a key is: in a component (of `type`: kitchen, railing, lamp ...) or in an opening style (of `kind`: door,
 *  window). */
export interface KeyContext {
  lib: 'component' | 'opening_style'; type?: string; kind?: string;
  /** How "Add a unit" makes room in a units list; without it a unit of 60 cm goes at the end. */
  addUnit?: (rows: UnitRow[]) => void;
}

const RAILING_STYLES = ['picket', 'board', 'panel', 'mesh', 'glass', 'bars'] as const;
const FENCE_STYLES = ['picket', 'board', 'panel', 'mesh', 'glass'] as const;
const LAMP_KINDS = ['ceiling', 'spots', 'pendant', 'chandelier', 'crystal', 'floor', 'table', 'mushroom', 'ball', 'window', 'candles', 'wall', 'lantern', 'bollard', 'string', 'spot', 'strip'] as const;
const DEVICE_KINDS = ['screen', 'speaker', 'running', 'heat', 'fridge', 'meter', 'turntable', 'water', 'charger', 'car', 'lift', 'heatpump', 'mower', 'vacuum', 'slide', 'camera', 'listening', 'access_point', 'router', 'coordinator', 'border_router', 'battery', 'inverter'] as const;
export const UNIT_KINDS = ['door', 'drawers', 'tall', 'corner', 'filler'] as const;
/** Keys that hold metres. */
const LENGTHS = new Set(['height', 'width', 'depth', 'z', 'plinth', 'counter', 'stile', 'rail', 'bottom', 'mullion', 'sash', 'overhang', 'thickness',
  'spacing', 'bar', 'w', 'top', 'sag', 'h', 'offset', 'ribs']);
const WHOLE = new Set(['cols', 'rows', 'doors', 'drawers', 'sections', 'windows', 'steps', 'units', 'shelves', 'seats']);
const BOOLS = new Set(['sink', 'hob', 'upper', 'inside', 'outside', 'mesh', 'afloat']);
const MATERIALS = new Set(['material', 'worktop', 'upper_material', 'fabric', 'fronts', 'legs', 'metal', 'soft', 'bedding', 'stripe', 'frame_material', 'under_material', 'railing_material']);
/** An opening style's mappings and their keys; `off`: false is a value too (no casing, no sill board). */
const STYLE_GROUPS: Record<string, { keys: string[]; off: boolean; optional?: Record<string, unknown> }> = {
  casing: { keys: ['width', 'inside', 'outside', 'material'], off: true },
  sill_board: { keys: ['depth', 'overhang', 'material'], off: true },
  threshold: { keys: ['height', 'depth', 'material'], off: false, optional: {} },
  bars: { keys: ['cols', 'rows', 'width'], off: false, optional: { cols: 2, rows: 3 } },
  side_light: { keys: ['side', 'width', 'bar'], off: false, optional: { side: 'handle' } },
  strip: { keys: ['at', 'width', 'bottom', 'top'], off: false },
  transom: { keys: ['height', 'bar'], off: false },
  overhead: { keys: ['sections', 'windows', 'ribs'], off: false },
};

/** The control for `key` (with its current value, undefined when new) in a definition or a thing. */
export function keyControl(key: string, value: unknown, ctx: KeyContext): KeyControl {
  const type = ctx.type;
  if (ctx.lib === 'opening_style') {
    if (key === 'kind') return { kind: 'enum', options: ['door', 'window'] };
    if (key === 'handle') return { kind: 'bool' };
    if (key === 'leaves' || key === 'fold') return { kind: 'number', whole: true };
    if (key === 'side') return { kind: 'enum', options: ['hinge', 'handle', 'both'] };
    if (key === 'slide') return { kind: 'enum', options: SLIDES };
    if (key === 'frame') return { kind: 'length' };
    if (key === 'glass') return { kind: 'material' };
    if (STYLE_GROUPS[key] && (value === undefined || value === false || isObj(value))) return { kind: 'group', ...STYLE_GROUPS[key] };
  }
  if (key === 'style' && (value === undefined || typeof value === 'string')) {
    if (type === 'fence' || type === 'rail') return { kind: 'enum', options: FENCE_STYLES };
    if (type === 'railing' || type === 'deck' || type === 'terrace' || typeof value === 'string' && (RAILING_STYLES as readonly string[]).includes(value)) return { kind: 'enum', options: RAILING_STYLES };
  }
  if (key === 'handle' && (value === undefined || typeof value === 'string')) return { kind: 'enum', options: ['bar', 'knob', 'none'] };
  if (key === 'unit' && type === 'kitchen_unit') return { kind: 'enum', options: [...KITCHEN_UNITS] };
  if (key === 'front_style') return { kind: 'enum', options: [...FRONT_STYLES] };
  if (key === 'hinge' && type === 'kitchen_unit') return { kind: 'enum', options: ['left', 'right'] };
  if (key === 'corner' && type === 'kitchen_unit') return { kind: 'enum', options: [...CORNER_KINDS] };
  if (key === 'door_style') return { kind: 'enum', options: ['sliding', 'hinged'] };
  if (key === 'kind' && (type === 'lamp' || (typeof value === 'string' && (LAMP_KINDS as readonly string[]).includes(value) && !(DEVICE_KINDS as readonly string[]).includes(value)))) return { kind: 'enum', options: LAMP_KINDS };
  if (key === 'kind' && typeof value === 'string' && (DEVICE_KINDS as readonly string[]).includes(value)) return { kind: 'enum', options: DEVICE_KINDS };
  if (key === 'size' && (value === undefined || (Array.isArray(value) && value.length <= 3 && value.every((x) => x === null || typeof x === 'number')))) return { kind: 'size' };
  if (key === 'units' && Array.isArray(value)) return { kind: 'units' };
  if ((key === 'color' || key === 'colour') && (value === undefined || (Array.isArray(value) && value.length === 3 && value.every((x) => typeof x === 'number')))) return { kind: 'colour' };
  if (typeof value === 'boolean' || (value === undefined && BOOLS.has(key))) return { kind: 'bool' };
  if ((MATERIALS.has(key) || (ctx.lib === 'component' && key === 'frame')) && (value === undefined || typeof value === 'string')) return { kind: 'material' };
  if (typeof value === 'number' || value === undefined) {
    if (LENGTHS.has(key)) return { kind: 'length' };
    if (WHOLE.has(key)) return { kind: 'number', whole: true };
    if (typeof value === 'number') return { kind: 'number' };
  }
  if (typeof value === 'string') return { kind: 'text' };
  return { kind: 'json' };
}

/** A light's colour ([r, g, b], each 0 to 1) as #rrggbb, and back. */
export const colourHex = (c: unknown): string => (Array.isArray(c) && c.length === 3
  ? '#' + c.map((x) => Math.round(Math.max(0, Math.min(1, Number(x) || 0)) * 255).toString(16).padStart(2, '0')).join('') : '#ffffff');
export const hexColour = (hex: string): number[] => [1, 3, 5].map((i) => Math.round((parseInt(hex.slice(i, i + 2), 16) / 255) * 1000) / 1000);

/** A kitchen run's units as rows: a width, a kind, how many drawers; and back to the file's form (a plain width for
 *  an ordinary door unit). */
export interface UnitRow { w: number; kind: (typeof UNIT_KINDS)[number]; drawers?: number }
export function unitRows(units: unknown): UnitRow[] {
  return (Array.isArray(units) ? units : []).map((u: any) => (typeof u === 'number' ? { w: u, kind: 'door' as const }
    : { w: Number(u?.w) || 0.6, kind: (UNIT_KINDS as readonly string[]).includes(u?.kind) ? u.kind : 'door', ...(u?.kind === 'drawers' && Number.isInteger(u?.drawers) ? { drawers: u.drawers } : {}) }));
}
export const unitsValue = (rows: UnitRow[]): unknown[] => rows.map((r) => (r.kind === 'door' ? r.w : { w: r.w, kind: r.kind, ...(r.kind === 'drawers' && r.drawers ? { drawers: r.drawers } : {}) }));

/** The context of a thing's keys: its component's type (or the thing's own type; lamp, stair, railing for those). */
export function holderContext(raw: any, item: Obj, kind: HolderKind): KeyContext {
  const def = typeof item?.component === 'string' ? resolveComponents(raw?.components).defs[item.component] : undefined;
  return { lib: 'component', type: kind !== 'thing' ? KIND_TYPE[kind] : String(def?.type ?? item?.type ?? 'box') };
}

// --- writing a holder's keys (#549) -----------------------------------------------------------------------------

const at = (raw: any, p: readonly (string | number)[]) => p.reduce((o: any, k) => o?.[k], raw);

/** The command that changes the owner of a railing slot (a deck, a balcony, a stair, a void) with `fields`. */
function ownerSet(raw: any, slot: RailingSlot, owner: Path, fields: Obj): EditCommand {
  const ref = slot === 'deck' ? `site.features[${owner[2]}]` : uidAt(raw, [...owner, slot === 'void' ? 'guard' : 'railing'])!;
  const op = slot === 'deck' ? { op: 'feature.set', feature: ref } : slot === 'balcony' ? { op: 'balcony.set', balcony: ref }
    : slot === 'stair' ? { op: 'stair.set', stair: ref } : { op: 'void.set', void: ref };
  return { ...op, ...fields } as unknown as EditCommand;
}

/** The commands that set `key` of the holder at `path` (null: its own value goes and the component's shows): item.set,
 *  device.set, lamp.set, stair.set or feature.set; for a railing the whole railing mapping on its owner (a stair's
 *  own railing_material stands for the railing's material). */
export function setKeyCommands(raw: any, path: Path, key: string, value: unknown): EditCommand[] {
  const h = holderOf(path);
  if (!h) return [];
  if (h.kind === 'railing') {
    const owner = at(raw, h.owner!) as Obj, cur = at(raw, path);
    if (h.slot === 'stair' && key === 'material' && owner?.railing_material !== undefined) return [ownerSet(raw, 'stair', h.owner!, { railing_material: value })];
    const next: Obj = { ...(isObj(cur) ? cur : {}) };
    if (value === null || value === undefined) delete next[key]; else next[key] = value;
    return [ownerSet(raw, h.slot!, h.owner!, { [h.slot === 'void' ? 'guard' : 'railing']: next })];
  }
  const id = uidAt(raw, path);
  if (!id) return [];
  if (h.kind === 'stair') return [{ op: 'stair.set', stair: id, [key]: value } as unknown as EditCommand];
  if (h.kind === 'lamp') return [{ op: 'lamp.set', id, [key]: value } as unknown as EditCommand];
  if (path[1] === 'features') return [{ op: 'feature.set', feature: `site.features[${path[2]}]`, [key]: value } as unknown as EditCommand];
  if (path[2] === 'devices') return [{ op: 'device.set', id, [key]: value } as unknown as EditCommand];
  return [{ op: 'item.set', id, [key]: value } as unknown as EditCommand];
}

/** The commands that take the railing at slot `path` off its component, keeping its look: what its place takes
 *  without one (a deck's or balcony's mapping, a void's guard, a stair's side and railing_material). */
export function detachRailingCommands(raw: any, path: Path): EditCommand[] {
  const h = holderOf(path), cur = at(raw, path);
  if (h?.kind !== 'railing' || !isObj(cur) || typeof cur.component !== 'string') return [];
  const owner = at(raw, h.owner!) as Obj;
  const v = railingValue(h.slot!, mergedThing(raw, cur, 'railing'), owner);
  return [ownerSet(raw, h.slot!, h.owner!, { [h.slot === 'void' ? 'guard' : 'railing']: v.value, ...(v.railing_material !== undefined ? { railing_material: v.railing_material } : {}) })];
}

/** The key a holder overrides its component's `key` with: a stair's own railing_material for its railing's
 *  material; else the key itself. */
export function overrideKey(raw: any, path: Path, key: string): string {
  const h = holderOf(path);
  return h?.kind === 'railing' && h.slot === 'stair' && key === 'material' && (at(raw, h.owner!) as Obj)?.railing_material !== undefined ? 'railing_material' : key;
}

/** componentFields for the holder at `path`: a stair railing's material is the stair's own railing_material when it
 *  gives one. */
export function holderFields(raw: any, path: Path): ComponentField[] {
  const h = holderOf(path), item = at(raw, path);
  if (!h || !isObj(item)) return [];
  const fields = componentFields(raw, item, h.kind);
  if (h.kind === 'railing' && h.slot === 'stair') {
    const rm = (at(raw, h.owner!) as Obj)?.railing_material;
    if (rm !== undefined) for (const f of fields) if (f.key === 'material') { f.value = rm; f.own = true; }
  }
  return fields;
}

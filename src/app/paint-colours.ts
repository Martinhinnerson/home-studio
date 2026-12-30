// The colours the Paint panel shows (#1003), worked out without a page: what the house uses and how often, the order of
// the recent ones, the ready-made sets, and where an arrow key goes among the squares. paint-picker.ts draws them.
import { NOT_A_REF } from '../core/material-catalogue.ts';
import { NOT_REFS } from '../core/ops/material.ts';
import { LIBRARY } from '../geom/materials.ts';
import { msg } from './i18n.ts';

export const HEX = /^#[0-9a-f]{6}$/i;

/** The ready-made sets: five colours that go together. */
export const COLOUR_SETS: readonly { name: string; colours: readonly string[] }[] = [
  { name: msg('Linen|colours'), colours: ['#f6f3eb', '#e9dfce', '#d2bd9f', '#b09a80', '#665649'] },
  { name: msg('Jewel|colours'), colours: ['#f3e5c7', '#166560', '#ae394b', '#eab342', '#263e48'] },
  { name: msg('Grove|colours'), colours: ['#e9eadb', '#bbc7af', '#758568', '#485b47', '#293d36'] },
  { name: msg('Clay|colours'), colours: ['#faede0', '#e7b599', '#c57353', '#994c38', '#603f38'] },
  { name: msg('Mist|colours'), colours: ['#eef1f0', '#c8d6e5', '#96b3bc', '#597782', '#323f50'] },
  { name: msg('Graphite|colours'), colours: ['#fafafa', '#dadad7', '#a5a39e', '#636562', '#2a2c2b'] },
];
/** The set a plain colour comes from, if any (its name still to be translated). */
export const setOf = (material: string): string | null => COLOUR_SETS.find((s) => s.colours.includes(material.toLowerCase()))?.name ?? null;

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** How many places name each material or #rrggbb: one walk through the file for all of them, so it stays cheap in a big
 *  house. The same places as `materialRefs` finds for one material at a time. Colours are in lower case. */
export function materialCounts(raw: any): Map<string, number> {
  const own = isObj(raw?.materials) ? raw.materials : {}, out = new Map<string, number>();
  const add = (v: string) => {
    const id = HEX.test(v) ? v.toLowerCase() : v;
    if (id[0] === '#' ? HEX.test(id) : Object.hasOwn(own, id) || Object.hasOwn(LIBRARY, id)) out.set(id, (out.get(id) ?? 0) + 1);
  };
  const walk = (v: unknown, key: string): void => {
    if (typeof v === 'string') { if (!NOT_REFS.has(key) && !NOT_A_REF.has(key)) add(v); }
    else if (Array.isArray(v)) for (const x of v) walk(x, key);
    else if (isObj(v)) for (const k in v) walk(v[k], k);
  };
  if (isObj(raw)) for (const [k, v] of Object.entries(raw)) if (k !== 'models' && k !== 'material_favourites' && k !== 'materials') walk(v, k);
  for (const m of Object.values(own)) if (isObj(m) && typeof m.like === 'string') add(m.like);
  return out;
}

export interface HouseColour { id: string; /** 0: the house's own material that nothing is painted with yet, or the walls' white */ uses: number }

/** What "In this house" shows: the most used first, then the house's own materials that nothing uses yet. Walls that say
 *  nothing are the builder's white, so that is there too. */
export function houseColours(raw: any, counts = materialCounts(raw)): HouseColour[] {
  const out: HouseColour[] = [...counts].map(([id, uses]) => ({ id, uses })).sort((a, b) => b.uses - a.uses);
  const plain = !counts.has('wall') && (raw?.floors ?? []).some((f: any) => (f?.walls ?? []).some((w: any) => Array.isArray(w) || !w?.material));
  if (plain) out.push({ id: 'wall', uses: 0 });
  for (const [id, m] of Object.entries(isObj(raw?.materials) ? raw.materials : {})) if (isObj(m) && !counts.has(id)) out.push({ id, uses: 0 });
  return out;
}

/** The recent colours in the order they are drawn: those already there stay where they are, so that a click does not
 *  move the squares under the pointer; new ones come first. */
export function steadyOrder(shown: readonly string[], recent: readonly string[]): string[] {
  return [...recent.filter((c) => !shown.includes(c)), ...shown.filter((c) => recent.includes(c))];
}

export interface Spot { left: number; top: number }
/** The square an arrow key, Home or End goes to from square `at`; null: not such a key, or nothing further that way. */
export function squareTo(spots: readonly Spot[], at: number, key: string): number | null {
  const to = key === 'ArrowRight' ? at + 1 : key === 'ArrowLeft' ? at - 1 : key === 'Home' ? 0 : key === 'End' ? spots.length - 1 : null;
  if (to !== null) return to < 0 || to >= spots.length || to === at ? null : to;
  if (key !== 'ArrowUp' && key !== 'ArrowDown') return null;
  const here = spots[at]!, way = key === 'ArrowDown' ? 1 : -1;
  let best: number | null = null;
  spots.forEach((s, i) => {
    if ((s.top - here.top) * way < 4) return;                       // this row, or the wrong side
    const b = best === null ? null : spots[best]!;
    const nearer = b && Math.abs(s.top - b.top) >= 4 ? (s.top - b.top) * way < 0 : !b || Math.abs(s.left - here.left) < Math.abs(b.left - here.left);
    if (nearer) best = i;
  });
  return best;
}

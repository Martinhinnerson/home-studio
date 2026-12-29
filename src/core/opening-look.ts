// Putting a look together (#883): a door or window has one look (its style, or the one its own style is `like`), and
// glazing bars or a side light can be added to any that takes them. What a pick makes of the style it had. Pure.
import { lookupStyle, resolveInlineStyle, sideLightNeeds, SIDE_LIGHT_LEAF_MIN, sideLightTakes, styleProblem, type DoorStyle, type OpeningStyle, type StyleLib } from '../geom/opening-styles.ts';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** The built-in looks that are something added to another look: the key they add, and the plain look under them. */
export const ADDED = { 'glazing-bars': { key: 'bars', like: 'casement' }, 'side-light': { key: 'side_light', like: 'flush' } } as const;
export type Added = keyof typeof ADDED;
/** Is this pick something added to a look? (A house may have a style of its own by that name: then it is a look.) */
export const isAdded = (id: string, local: StyleLib = {}): id is Added => id in ADDED && !local[id];

/** Keys that stay when another look is picked: what was added and the trims, not how the leaf or sashes are built. */
const KEEP = ['bars', 'side_light', 'casing', 'sill_board', 'threshold', 'frame_material', 'glass'];

const resolved = (style: unknown, local: StyleLib): OpeningStyle | undefined =>
  typeof style === 'string' ? lookupStyle(style, local) : isObj(style) ? resolveInlineStyle(style, 'style', local).style : undefined;

/** An opening's style as the look it has and its own keys over it. `look` '' for none (plain). */
export function lookOf(style: unknown, local: StyleLib = {}): { look: string; keys: Obj; added: Added | null } {
  const { like, ...keys } = isObj(style) ? style : { like: typeof style === 'string' ? style : '' } as Obj;
  let look = typeof like === 'string' ? like : '';
  if (isAdded(look, local)) {   // the built-in one: its plain look with the thing added
    const { key, like: under } = ADDED[look], built = (lookupStyle(look) as unknown as Obj)[key] as Obj;
    if (keys[key] !== null) keys[key] = { ...built, ...(isObj(keys[key]) ? keys[key] : {}) }; else delete keys[key];
    look = under;
  }
  const now = resolved(style, local) as unknown as Obj | undefined;
  return { look, keys, added: now?.bars ? 'glazing-bars' : now?.side_light ? 'side-light' : null };
}

/** The shortest way to write a look with keys over it. */
function written(look: string, keys: Obj): unknown {
  for (const [id, a] of Object.entries(ADDED)) {
    if (look !== a.like || !isObj(keys[a.key])) continue;
    const built = (lookupStyle(id) as unknown as Obj)[a.key] as Obj, mine = keys[a.key] as Obj;
    if (Object.keys(built).every((k) => mine[k] === built[k])) {
      const { [a.key]: _, ...rest } = keys, more = Object.fromEntries(Object.entries(mine).filter(([k]) => !(k in built)));
      const all = { ...rest, ...(Object.keys(more).length ? { [a.key]: more } : {}) };
      return Object.keys(all).length ? { like: id, ...all } : id;
    }
  }
  return Object.keys(keys).length ? { like: look, ...keys } : look;
}

/** The style after picking `id` ('' for plain) on an opening that has `current`: another look keeps the glazing bars,
 *  the side light and the trims where it takes them; glazing bars and a side light are added, or taken off again. */
export function pickLook(current: unknown, id: string, kind: 'door' | 'window', local: StyleLib = {}): unknown {
  if (!id) return null;
  const now = lookOf(current, local);
  if (!isAdded(id, local)) {
    const keys = Object.fromEntries(Object.entries(now.keys).filter(([k]) => KEEP.includes(k)));
    const next = written(id, keys);
    if (!styleProblem(next, kind, false, local)) return next;
    const { side_light: _s, bars: _b, ...rest } = keys, bare = written(id, rest);
    return styleProblem(bare, kind, false, local) ? id : bare;
  }
  const { key, like } = ADDED[id];
  if (now.added === id) {
    const { [key]: _, ...keys } = now.keys, base = now.look ? (lookupStyle(now.look, local) as unknown as Obj | undefined)?.[key] : undefined;
    return written(now.look || like, base ? { ...keys, [key]: null } : keys);
  }
  const { [key]: _, ...keys } = now.keys;
  const add = { ...((lookupStyle(id) as unknown as Obj)[key] as Obj) }, look = now.look || (Object.keys(keys).length ? '' : like);
  // a style built from its fields alone (no `like`) keeps them
  return look ? written(look, { ...keys, [key]: add }) : { ...keys, [key]: add };
}

/** The style with one key set (null or undefined takes it off, so the look's own value shows). */
export function withKey(current: unknown, key: string, value: unknown, kind: 'door' | 'window', local: StyleLib = {}): unknown {
  const now = isObj(current) ? { ...current } : { like: typeof current === 'string' ? current : kind === 'door' ? 'flush' : 'casement' } as Obj;
  if (value === null || value === undefined) delete now[key]; else now[key] = value;
  const { like, ...keys } = now;
  if (typeof like !== 'string') return now;
  return Object.keys(keys).length ? now : lookupStyle(like, local) ? like : null;
}

/** What is wrong with a door this wide in this style: how much its side lights leave it, and the width that would do. */
export function sideLightShort(style: unknown, width: number, local: StyleLib = {}): { left: number; least: number; width: number } | null {
  const light = (resolved(style, local) as DoorStyle | undefined)?.side_light;
  if (!light) return null;
  const left = width - sideLightTakes(light);
  return left < SIDE_LIGHT_LEAF_MIN - 1e-6 ? { left: Math.max(0, left), least: SIDE_LIGHT_LEAF_MIN, width: sideLightNeeds(light) } : null;
}

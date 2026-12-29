// Door and window styles (#357, #358; docs/design/openings-library.md). Pure: no DOM, no house changes.
// An opening keeps its wall-hosted placement (offset, width, sill, head); `style:` names a parametric entry here
// that says how its leaf or window is built: stiles and rails, panels, glazing, mullions, sashes, a handle.
// The generators return plain boxes, so tests can read them and the floor builder turns them into meshes.

/** One box of a styled leaf or window. Door: u along the leaf from the hinge (0..width), v across the leaf
 *  (centre 0), z up from the floor. Window: u along the wall's axis, v across from the wall's centre. */
export interface StyleBox {
  u0: number; u1: number; v0: number; v1: number; z0: number; z1: number;
  /** leaf: the leaf's own material; panel: a recessed panel in it; glass: the house's glass unless the style has `glass`; handle: steel;
   *  frame: a window's frame material; bar: a glazing bar, in it too; groove: a joint or rib line, a darker shade of the leaf (it reads in flat light) */
  part: 'leaf' | 'panel' | 'glass' | 'handle' | 'frame' | 'groove' | 'sill' | 'bar';
}

/** The casings (architraves) round an opening on the wall's faces (#222): `width` (default 6 cm), on the inside faces
 *  and the outer wall's outside face unless `inside`/`outside` is false, in `material` (default the house's `trim`). */
export interface Casing { width?: number; inside?: boolean; outside?: boolean; material?: string }
/** A window's sill board (#222): `depth` across the wall (default 35 cm, centred on it), `overhang` past the hole's
 *  sides (default 3 cm), `material` (default the window's frame). */
export interface SillBoard { depth?: number; overhang?: number; material?: string }
/** A door's threshold (#222): a strip `height` high (default 2 cm) across the hole's foot, `depth` across (default the wall's
 *  thickness), in `material` (default oak). No threshold unless a style has one. */
export interface Threshold { height?: number; depth?: number; material?: string }
/** The trim keys door and window styles share (#222): unset, the opening builds as before. */
export interface StyleTrim {
  /** the frame's (a door's lining's) material; default: a window's `frame`, a door's `trim` */
  frame_material?: string;
  /** the material of this opening's glass panes (#916), a material id or "#rrggbb"; default the house's `glass` */
  glass?: string;
  /** false: no casings */
  casing?: Casing | false;
}

/** Glazing bars (#883): each pane's glass split into `cols` across and `rows` up by bars `width` wide (default 2.5 cm).
 *  They work on whatever panes the window has: one, two or three across. */
export interface GlazingBars { cols: number; rows: number; width?: number }
/** A fixed light from floor to head beside a door's leaf (#883), at its hinge, its handle or both: `width` (default
 *  35 cm) with a post `bar` wide (default 5 cm) between it and the leaf. The opening keeps its width; the leaf narrows. */
export interface SideLight { side: 'hinge' | 'handle' | 'both'; width?: number; bar?: number }
export const SIDE_LIGHT_WIDTH = 0.35, SIDE_LIGHT_BAR = 0.05;
/** The least width a side light leaves the door, metres: the 0.80 m clear passage Swedish building rules advise for
 *  an entrance (Boverket's BBR, section 3:143). */
export const SIDE_LIGHT_LEAF_MIN = 0.8;
/** How much of the opening's width a style's side lights and their posts take. */
export const sideLightTakes = (l: SideLight): number =>
  (l.side === 'both' ? 2 : 1) * ((l.width ?? SIDE_LIGHT_WIDTH) + (l.bar ?? SIDE_LIGHT_BAR));
/** The narrowest opening that has room for the side lights and the door, up to a whole centimetre. */
export const sideLightNeeds = (l: SideLight): number => Math.ceil((SIDE_LIGHT_LEAF_MIN + sideLightTakes(l)) * 100 - 1e-6) / 100;

/** One band of a door leaf between its rails, bottom to top. */
export interface DoorBand {
  fill: 'glass' | 'panel';
  /** its share of the height between the rails */
  share: number;
  /** columns and rows of lites or panels in the band (default 1) */
  cols?: number;
  rows?: number;
}

export interface DoorStyle extends StyleTrim {
  kind: 'door';
  /** the lining's face width along the wall (default 2 cm) and depth across it (default: the wall's thickness) */
  frame?: number;
  depth?: number;
  threshold?: Threshold;
  label: string;
  /** stile width (the leaf's sides), metres */
  stile: number;
  /** top and middle rail height */
  rail: number;
  /** bottom rail height */
  bottom: number;
  /** none: a flush leaf */
  bands: DoorBand[];
  handle: boolean;
  /** a narrow vertical glass strip in a flush leaf (bands: none): its centre `at` as a share of the width from the
   *  hinge, `width` metres, from `bottom` above the floor to `top` under the leaf's top */
  strip?: DoorStrip;
  /** a fixed light over the leaf: the leaf is that much lower, the light fills the rest of the hole */
  transom?: Transom;
  /** a garage door (#527): `sections` horizontal panels with grooves between them (1: one panel, an up-and-over
   *  door), `windows` lites in a row in the top section (0: none), vertical `ribs` that far apart (0: none) */
  overhead?: Overhead;
  /** 2: two leaves hinged at the two jambs, meeting in the middle, both opening the same way (geom/door-forms.ts) */
  leaves?: 1 | 2;
  /** a door that slides: `surface` beside the wall, `pocket` into it, `patio` one fixed and one sliding panel,
   *  `bypass` two leaves that pass each other. Its `hinge` is the jamb it slides towards, `opens` the side */
  slide?: Slide;
  /** fixed lights beside the leaf (#883) */
  side_light?: SideLight;
  /** a folding door (#883): this many panels, hinged to each other in pairs, folding up at the hinge jamb */
  fold?: Fold;
}

export type Fold = 2 | 4 | 6;
export const FOLDS: readonly Fold[] = [2, 4, 6];
/** How many panels a door's leaf is in: 1 unless it folds. */
export const doorFold = (st: DoorStyle): number => st.fold ?? 1;
export type Slide = 'surface' | 'pocket' | 'patio' | 'bypass';
export const SLIDES: readonly Slide[] = ['surface', 'pocket', 'patio', 'bypass'];

export interface Overhead { sections: number; windows: number; ribs: number }

export interface DoorStrip { at: number; width: number; bottom: number; top: number }
/** A fixed light over a window's sashes or a door's leaf: `height` of glass over a `bar` wide cross bar. */
export interface Transom { height: number; bar: number }

export interface WindowStyle extends StyleTrim {
  kind: 'window';
  /** false: no sill board */
  sill_board?: SillBoard | false;
  label: string;
  /** the outer frame's face width and depth across the wall, metres */
  frame: number;
  depth: number;
  /** panes across and up, split by mullions and transoms `mullion` wide */
  cols: number;
  rows: number;
  mullion: number;
  /** each pane's sash profile width; 0: fixed glazing straight in the frame */
  sash: number;
  /** a fixed light across the top, over the panes */
  transom?: Transom;
  /** glazing bars in each pane (#883) */
  bars?: GlazingBars;
}

export type OpeningStyle = DoorStyle | WindowStyle;

/** The built-in library. House-local styles (a house's own `opening_styles:`) are the next slice (see the design). */
export const OPENING_STYLES: Readonly<Record<string, OpeningStyle>> = {
  flush: { kind: 'door', label: 'Flush door', stile: 0, rail: 0, bottom: 0, bands: [], handle: true },
  'half-glass': { kind: 'door', label: 'Half-glass door', stile: 0.12, rail: 0.12, bottom: 0.2, bands: [{ fill: 'panel', share: 1 }, { fill: 'glass', share: 1 }], handle: true },
  'full-glass': { kind: 'door', label: 'Full-glass door', stile: 0.12, rail: 0.12, bottom: 0.2, bands: [{ fill: 'glass', share: 1 }], handle: true },
  panel: { kind: 'door', label: 'Panel door', stile: 0.12, rail: 0.12, bottom: 0.2, bands: [{ fill: 'panel', share: 1 }, { fill: 'panel', share: 1 }, { fill: 'panel', share: 1 }], handle: true },
  'glass-strip': { kind: 'door', label: 'Door with glass strip', stile: 0, rail: 0, bottom: 0, bands: [], handle: true, strip: { at: 0.4, width: 0.14, bottom: 0.3, top: 0.25 } },
  'transom-door': { kind: 'door', label: 'Door with transom', stile: 0.12, rail: 0.12, bottom: 0.2, bands: [{ fill: 'panel', share: 1 }, { fill: 'glass', share: 1 }], handle: true, transom: { height: 0.4, bar: 0.05 } },
  sectional: { kind: 'door', label: 'Sectional garage door', stile: 0, rail: 0, bottom: 0, bands: [], handle: true, overhead: { sections: 4, windows: 0, ribs: 0 } },
  'sectional-windows': { kind: 'door', label: 'Sectional garage door with windows', stile: 0, rail: 0, bottom: 0, bands: [], handle: true, overhead: { sections: 4, windows: 4, ribs: 0 } },
  'up-and-over': { kind: 'door', label: 'Up-and-over garage door', stile: 0, rail: 0, bottom: 0, bands: [], handle: true, overhead: { sections: 1, windows: 0, ribs: 0.12 } },
  // two leaves and sliding doors (#357): like: half-glass with leaves: 2 gives French doors, and so on
  double: { kind: 'door', label: 'Double door', stile: 0, rail: 0, bottom: 0, bands: [], handle: true, leaves: 2 },
  sliding: { kind: 'door', label: 'Sliding door', stile: 0, rail: 0, bottom: 0, bands: [], handle: true, slide: 'surface' },
  pocket: { kind: 'door', label: 'Pocket door', stile: 0, rail: 0, bottom: 0, bands: [], handle: true, slide: 'pocket' },
  patio: { kind: 'door', label: 'Sliding patio door', stile: 0.07, rail: 0.07, bottom: 0.09, bands: [{ fill: 'glass', share: 1 }], handle: true, slide: 'patio' },
  bypass: { kind: 'door', label: 'Bypass sliding doors', stile: 0, rail: 0, bottom: 0, bands: [], handle: true, slide: 'bypass' },
  'side-light': { kind: 'door', label: 'Door with side light', stile: 0, rail: 0, bottom: 0, bands: [], handle: true, side_light: { side: 'handle' } },
  folding: { kind: 'door', label: 'Folding door', stile: 0, rail: 0, bottom: 0, bands: [], handle: true, fold: 2 },
  fixed: { kind: 'window', label: 'Fixed window', frame: 0.05, depth: 0.1, cols: 1, rows: 1, mullion: 0, sash: 0 },
  casement: { kind: 'window', label: 'Casement window', frame: 0.05, depth: 0.1, cols: 1, rows: 1, mullion: 0, sash: 0.05 },
  'two-pane': { kind: 'window', label: 'Two-pane window', frame: 0.05, depth: 0.1, cols: 2, rows: 1, mullion: 0.06, sash: 0.045 },
  'three-pane': { kind: 'window', label: 'Three-pane window', frame: 0.05, depth: 0.1, cols: 3, rows: 1, mullion: 0.06, sash: 0.045 },
  'glazing-bars': { kind: 'window', label: 'Window with glazing bars', frame: 0.05, depth: 0.1, cols: 1, rows: 1, mullion: 0, sash: 0.05, bars: { cols: 2, rows: 3 } },
  transom: { kind: 'window', label: 'Window with transom', frame: 0.05, depth: 0.1, cols: 2, rows: 1, mullion: 0.06, sash: 0.045, transom: { height: 0.4, bar: 0.05 } },
};

/** The styles in force: the house's own (opening_styles:) over the built-in ones. */
export type StyleLib = Readonly<Record<string, OpeningStyle>>;
export const lookupStyle = (id: string, local?: StyleLib): OpeningStyle | undefined => local?.[id] ?? OPENING_STYLES[id];

/** The ids of the styles for one kind of opening, the house's own first, then the built-in ones. */
export const styleIds = (kind: 'door' | 'window', local?: StyleLib): string[] => {
  const mine = Object.keys(local ?? {}).filter((k) => local![k].kind === kind);
  return [...mine, ...Object.keys(OPENING_STYLES).filter((k) => OPENING_STYLES[k].kind === kind && !mine.includes(k))];
};

/** Why a style can't go on an opening, or null. `local`: the house's resolved styles (resolveStyles). */
export function styleProblem(style: unknown, kind: string, shaped = false, local?: StyleLib): string | null {
  if (isObj(style)) {                                     // an opening's own style (#222): {like: <style>, ...keys}
    if (kind !== 'door' && kind !== 'window') return `an open passage has no style`;
    if (shaped) return 'a shaped window takes no style yet';
    const { style: st, problems } = resolveInlineStyle(style, 'style', local);
    if (!st) return problems[0] ?? 'style is the id of a door or window style or {like: <style>, ...keys}';
    if (st.kind !== kind) return `style: ${typeof style.like === 'string' ? `"${style.like}"` : 'it'} is a ${st.kind} style; a ${kind} takes ${styleIds(kind, local).join(', ')}`;
    return null;
  }
  if (typeof style !== 'string' || !style.trim()) return 'style is the id of a door or window style, or {like: <style>, ...keys} of its own';
  if (kind !== 'door' && kind !== 'window') return `an open passage has no style (style "${style}")`;
  const s = lookupStyle(style, local);
  if (!s) return `unknown ${kind} style "${style}": use one of ${styleIds(kind, local).join(', ')}`;
  if (s.kind !== kind) return `"${style}" is a ${s.kind} style; a ${kind} takes ${styleIds(kind, local).join(', ')}`;
  if (shaped) return `a shaped window takes no style yet (style "${style}")`;
  return null;
}

// ---------------------------------------------------------------- house-local styles
// A house file's `opening_styles:` map: id → {like?: <style id>, kind?, label?, ...the fields of its kind}.
// `like` starts from another style (the house's own or a built-in); the other keys override its fields. A null
// removes an optional field (strip, transom). The house's id wins over a built-in one of the same name.

const TRIM_KEYS = ['frame_material', 'glass', 'casing'];
const DOOR_KEYS = ['stile', 'rail', 'bottom', 'bands', 'handle', 'strip', 'transom', 'overhead', 'leaves', 'slide', 'side_light', 'fold', 'frame', 'depth', ...TRIM_KEYS, 'threshold'];
const WINDOW_KEYS = ['frame', 'depth', 'cols', 'rows', 'mullion', 'sash', 'transom', 'bars', ...TRIM_KEYS, 'sill_board'];
/** Keys whose null puts the builder's default back (an optional part or a trim key). */
const DROPPABLE = ['strip', 'transom', 'overhead', 'leaves', 'slide', 'side_light', 'fold', 'bars', 'frame_material', 'glass', 'casing', 'sill_board', 'threshold'];
/** Object keys whose fields override the base style's one by one ({like: x, casing: {outside: false}}). */
const MERGED = ['overhead', 'casing', 'sill_board', 'threshold', 'bars', 'side_light'];
/** What a mapping starts from when the base style has none. */
const FRESH: Record<string, object> = { bars: { cols: 1, rows: 1 }, side_light: { side: 'handle' } };
/** The keys an `opening_styles` entry may have, by kind (for the schema check). */
export const STYLE_KEYS = { door: DOOR_KEYS, window: WINDOW_KEYS, common: ['like', 'kind', 'label'] } as const;
const RANGE: Record<string, [number, number]> = {
  stile: [0, 0.4], rail: [0, 0.5], bottom: [0, 1], frame: [0.01, 0.2], depth: [0.02, 0.4], mullion: [0, 0.2], sash: [0, 0.15],
};
const COUNT = ['cols', 'rows'];
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The value of one field, or the reason (with the field's own path) it is wrong. */
function fieldValue(key: string, v: unknown, at: string): { ok: true; v: unknown } | { ok: false; why: string } {
  const bad = (why: string) => ({ ok: false as const, why: `${at}: ${why}` });
  const num = (x: unknown, lo: number, hi: number, name = at) =>
    typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi ? null : `${name} is a number from ${lo} to ${hi} (got ${JSON.stringify(x)})`;
  const count = (x: unknown, name: string) =>
    Number.isInteger(x) && (x as number) >= 1 && (x as number) <= 8 ? null : `${name} is a whole number from 1 to 8 (got ${JSON.stringify(x)})`;
  const objKeys = (o: Record<string, unknown>, known: string[], name: string) => {
    const k = Object.keys(o).find((x) => !known.includes(x));
    return k ? `${name}.${k} is not a key here (${known.join(', ')})` : null;
  };
  let why: string | null = null;
  if (key in RANGE) why = num(v, ...RANGE[key]);
  else if (COUNT.includes(key)) why = count(v, at);
  else if (key === 'handle') why = typeof v === 'boolean' ? null : `handle is true or false (got ${JSON.stringify(v)})`;
  else if (key === 'leaves') why = v === 1 || v === 2 ? null : `leaves is 1 or 2 (got ${JSON.stringify(v)})`;
  else if (key === 'slide') why = SLIDES.includes(v as Slide) ? null : `slide is ${SLIDES.join(', ')} (got ${JSON.stringify(v)})`;
  else if (key === 'fold') why = FOLDS.includes(v as Fold) ? null : `fold is the number of panels: ${FOLDS.join(', ')} (got ${JSON.stringify(v)})`;
  else if (key === 'bars') {
    if (!isObj(v)) why = 'bars is {cols, rows, width}';
    else why = objKeys(v, ['cols', 'rows', 'width'], at) ?? (v.cols === undefined ? null : count(v.cols, `${at}.cols`))
      ?? (v.rows === undefined ? null : count(v.rows, `${at}.rows`)) ?? (v.width === undefined ? null : num(v.width, 0.01, 0.08, `${at}.width`));
  } else if (key === 'side_light') {
    if (!isObj(v)) why = 'side_light is {side: hinge|handle|both, width, bar}';
    else why = objKeys(v, ['side', 'width', 'bar'], at)
      ?? (v.side === undefined || ['hinge', 'handle', 'both'].includes(v.side as string) ? null : `${at}.side is hinge, handle or both (got ${JSON.stringify(v.side)})`)
      ?? (v.width === undefined ? null : num(v.width, 0.15, 1.2, `${at}.width`)) ?? (v.bar === undefined ? null : num(v.bar, 0.02, 0.2, `${at}.bar`));
  } else if (key === 'bands') {
    if (!Array.isArray(v) || v.length > 8) why = 'bands is a list of up to 8 {fill: glass|panel, share, cols, rows}, bottom to top';
    else for (let i = 0; i < v.length && !why; i++) {
      const b = v[i], n = `${at}[${i}]`;
      if (!isObj(b)) why = `${n} is {fill: glass|panel, share, cols, rows}`;
      else why = objKeys(b, ['fill', 'share', 'cols', 'rows'], n)
        ?? (b.fill === 'glass' || b.fill === 'panel' ? null : `${n}.fill is glass or panel (got ${JSON.stringify(b.fill)})`)
        ?? (typeof b.share === 'number' && b.share > 0 && b.share <= 100 ? null : `${n}.share is a number above 0 (got ${JSON.stringify(b.share)})`)
        ?? (b.cols === undefined ? null : count(b.cols, `${n}.cols`)) ?? (b.rows === undefined ? null : count(b.rows, `${n}.rows`));
    }
  } else if (key === 'strip') {
    if (!isObj(v)) why = 'strip is {at, width, bottom, top}';
    else why = objKeys(v, ['at', 'width', 'bottom', 'top'], at) ?? num(v.at, 0, 1, `${at}.at`) ?? num(v.width, 0.05, 0.6, `${at}.width`)
      ?? num(v.bottom, 0, 1.5, `${at}.bottom`) ?? num(v.top, 0, 1, `${at}.top`);
  } else if (key === 'overhead') {
    if (!isObj(v)) why = 'overhead is {sections, windows, ribs}';
    else {
      why = objKeys(v, ['sections', 'windows', 'ribs'], at) ?? (v.sections === undefined ? null : count(v.sections, `${at}.sections`))
        ?? (v.windows === undefined || v.windows === 0 ? null : count(v.windows, `${at}.windows`))
        ?? (v.ribs === undefined || v.ribs === 0 ? null : num(v.ribs, 0.05, 1, `${at}.ribs`));
    }
  } else if (key === 'frame_material' || key === 'glass') {
    why = typeof v === 'string' && v.trim() ? null : `${key} is a material id or "#rrggbb" (got ${JSON.stringify(v)})`;
  } else if (key === 'casing' || key === 'sill_board' || key === 'threshold') {
    const mat = (o: Record<string, unknown>) => (o.material === undefined || (typeof o.material === 'string' && o.material.trim()) ? null : `${at}.material is a material id or "#rrggbb"`);
    const bool = (o: Record<string, unknown>, k: string) => (o[k] === undefined || typeof o[k] === 'boolean' ? null : `${at}.${k} is true or false`);
    const opt = (o: Record<string, unknown>, k: string, lo: number, hi: number) => (o[k] === undefined ? null : num(o[k], lo, hi, `${at}.${k}`));
    if (v === false && key !== 'threshold') why = null;
    else if (!isObj(v)) why = key === 'casing' ? 'casing is {width, inside, outside, material} or false (none)'
      : key === 'sill_board' ? 'sill_board is {depth, overhang, material} or false (none)' : 'threshold is {height, depth, material}';
    else if (key === 'casing') why = objKeys(v, ['width', 'inside', 'outside', 'material'], at) ?? opt(v, 'width', 0.02, 0.3) ?? bool(v, 'inside') ?? bool(v, 'outside') ?? mat(v);
    else if (key === 'sill_board') why = objKeys(v, ['depth', 'overhang', 'material'], at) ?? opt(v, 'depth', 0.05, 0.8) ?? opt(v, 'overhang', 0, 0.3) ?? mat(v);
    else why = objKeys(v, ['height', 'depth', 'material'], at) ?? opt(v, 'height', 0.005, 0.08) ?? opt(v, 'depth', 0.02, 0.8) ?? mat(v);
  } else if (key === 'transom') {
    if (!isObj(v)) why = 'transom is {height, bar}';
    else why = objKeys(v, ['height', 'bar'], at) ?? num(v.height, 0.1, 1.2, `${at}.height`) ?? num(v.bar, 0, 0.15, `${at}.bar`);
  }
  if (why) return { ok: false, why: why.startsWith(at) ? why.replace(/^(\S+) /, '$1: ') : `${at}: ${why}` };
  return { ok: true, v };
}

/** The house's `opening_styles` resolved (like + overrides). Every problem is returned with its place, e.g.
 *  `opening_styles.my-door.like: unknown style "x"`; a style with a problem is left out. */
export function resolveStyles(raw: unknown, base: StyleLib = {}, place: (id: string) => string = (id) => `opening_styles.${id}`): { styles: Record<string, OpeningStyle>; problems: string[] } {
  const baseLib = base;
  const styles: Record<string, OpeningStyle> = {}, problems: string[] = [];
  if (raw === undefined || raw === null) return { styles, problems };
  if (!isObj(raw)) return { styles, problems: ['opening_styles: a mapping of a style id to its entry ({like, ...fields})'] };
  const state = new Map<string, OpeningStyle | null>();
  const build = (id: string, chain: string[]): OpeningStyle | null => {
    if (state.has(id)) return state.get(id)!;
    const at = place(id);
    const base0 = baseLib;
    const fail = (key: string, why: string): null => { problems.push(`${at}${key ? '.' + key : ''}: ${why}`); state.set(id, null); return null; };
    const e = raw[id];
    if (!isObj(e)) return fail('', 'a style is {like: <style>, ...overrides} or {kind: door|window, ...fields}');
    let base: OpeningStyle | undefined;
    if (e.like !== undefined) {
      const like = e.like;
      if (typeof like !== 'string' || !like.trim()) return fail('like', 'like is the id of the style to start from');
      if (chain.includes(like) || like === id) {
        const loop = [...chain.slice(Math.max(0, chain.indexOf(like))), id, like];
        problems.push(`${place(loop[0])}.like: a cycle: ${loop.join(' → ')}`);   // at the first style of the ring
        state.set(id, null);
        return null;
      }
      if (Object.hasOwn(raw, like)) { const b = build(like, [...chain, id]); if (!b) { state.set(id, null); return null; } base = b; }
      else base = lookupStyle(like, base0);
      if (!base) return fail('like', `unknown style "${like}": use one of ${[...new Set([...Object.keys(raw).filter((k) => !k.startsWith('@')), ...Object.keys(base0), ...Object.keys(OPENING_STYLES)])].join(', ')}`);
    }
    let kind: 'door' | 'window' | undefined = base?.kind;
    if (e.kind !== undefined) {
      if (e.kind !== 'door' && e.kind !== 'window') return fail('kind', `kind is door or window (got ${JSON.stringify(e.kind)})`);
      if (base && e.kind !== base.kind) return fail('kind', `"${e.like}" is a ${base.kind} style, not a ${e.kind} one`);
      kind = e.kind;
    }
    if (!kind) return fail('', 'needs like (a style to start from) or kind (door or window)');
    const defaults: OpeningStyle = kind === 'door'
      ? { kind: 'door', label: id, stile: 0, rail: 0, bottom: 0, bands: [], handle: true }
      : { kind: 'window', label: id, frame: 0.05, depth: 0.1, cols: 1, rows: 1, mullion: 0, sash: 0 };
    const out: Record<string, unknown> = { ...defaults, ...(base ? structuredClone(base) : {}), label: id };
    const known = kind === 'door' ? DOOR_KEYS : WINDOW_KEYS;
    let ok = true;
    for (const [k, v] of Object.entries(e)) {
      if (k === 'like' || k === 'kind') continue;
      if (k === 'label') {
        if (typeof v === 'string' && v.trim()) out.label = v; else { problems.push(`${at}.label: label is a name`); ok = false; }
        continue;
      }
      if (!known.includes(k)) { problems.push(`${at}.${k}: not a ${kind} style key (${[...known, 'like', 'label'].join(', ')})`); ok = false; continue; }
      if (v === null && DROPPABLE.includes(k)) { delete out[k]; continue; }
      const r = fieldValue(k, v, `${at}.${k}`);
      // an overhead's (a casing's, a sill board's, a threshold's) keys override the base style's one by one
      // (like: up-and-over, overhead: {ribs: 0.3}; like: casement, casing: {outside: false})
      const prev = isObj(out[k]) ? out[k] as object : FRESH[k] ?? {};
      if (r.ok) out[k] = k === 'overhead' ? { sections: 4, windows: 0, ribs: 0, ...prev, ...(r.v as object) }
        : MERGED.includes(k) && isObj(r.v) ? { ...prev, ...r.v } : r.v;
      else { problems.push(r.why); ok = false; }
    }
    if (ok && kind === 'door' && out.overhead && ((out.bands as unknown[]).length || out.strip)) {
      problems.push(`${at}.overhead: a garage door has no bands or strip (set bands: [] and strip: null, or overhead: null)`);
      ok = false;
    }
    if (ok && kind === 'door' && out.slide && out.leaves === 2) {
      problems.push(`${at}.slide: a sliding door has no leaves: 2 (set leaves: null, or slide: null)`);
      ok = false;
    }
    if (ok && kind === 'door' && out.overhead && (out.slide || out.leaves === 2)) {
      problems.push(`${at}.overhead: a garage door has no leaves or slide (set them to null, or overhead: null)`);
      ok = false;
    }
    if (ok && kind === 'door' && out.fold && (out.slide || out.leaves === 2 || out.overhead)) {
      problems.push(`${at}.fold: a folding door has no slide, leaves: 2 or overhead (set them to null, or fold: null)`);
      ok = false;
    }
    if (ok && kind === 'door' && out.side_light && (out.slide || out.overhead)) {
      problems.push(`${at}.side_light: only a door on hinges or a folding door has a side light, not a ${out.slide ? 'sliding' : 'garage'} door (set side_light: null, or ${out.slide ? 'slide' : 'overhead'}: null)`);
      ok = false;
    }
    if (ok && kind === 'door' && out.strip && (out.bands as unknown[]).length) {
      problems.push(`${at}.strip: a strip goes in a leaf without bands (set bands: [] or strip: null)`);
      ok = false;
    }
    const res = ok ? (out as unknown as OpeningStyle) : null;
    state.set(id, res);
    if (res) styles[id] = res;
    return res;
  };
  for (const id of Object.keys(raw)) build(id, []);
  return { styles, problems };
}

/** An opening's own style (#222): `style: {like: <style>, ...keys}` (or `{kind, ...fields}`) on one door or window,
 *  resolved like an `opening_styles` entry over the house's styles `local`; each problem starts with `at`. Its label
 *  is the style it is like (or its own `label`). */
export function resolveInlineStyle(e: unknown, at: string, local?: StyleLib): { style?: OpeningStyle; problems: string[] } {
  const { styles, problems } = resolveStyles({ '@': e }, local ?? {}, () => at);
  const st = styles['@'];
  if (st && isObj(e) && e.label === undefined) st.label = typeof e.like === 'string' ? lookupStyle(e.like, local)?.label ?? e.like : st.kind;
  return { style: st, problems };
}

/** An opening's `style:` as a short text: its id, or for one of its own the style it is like and the keys it changes. */
export function styleText(v: unknown): string {
  if (typeof v === 'string') return v;
  if (!isObj(v)) return '';
  const keys = Object.keys(v).filter((k) => k !== 'like' && k !== 'kind' && k !== 'label');
  // what was added to the look is said with its numbers (#883)
  const said = (k: string): string => {
    const x = v[k];
    if (k === 'bars' && isObj(x)) return `glazing bars ${x.cols ?? 1} × ${x.rows ?? 1}`;
    if (k === 'side_light' && isObj(x)) return x.side === 'both' ? 'side lights' : 'side light';
    return k === 'fold' && typeof x === 'number' ? `folding, ${x} panels` : k;
  };
  return `${typeof v.like === 'string' ? v.like : typeof v.kind === 'string' ? v.kind : 'own'}${keys.length ? ` + ${keys.map(said).join(', ')}` : ''}`;
}

const LEAF = 0.022, PANEL = 0.01, PANE = 0.004, BAR = 0.03, FIELD = 0.04;

/** Split lo..hi into n cells with dividers `gap` wide between them. */
function cells(lo: number, hi: number, n: number, gap: number): [number, number][] {
  const w = (hi - lo - gap * (n - 1)) / n;
  return Array.from({ length: n }, (_, i) => [lo + i * (w + gap), lo + i * (w + gap) + w] as [number, number]);
}

/** A door leaf of `width` (hinge at u = 0) and height `h`. A flush style is one leaf box (the builder rounds it). */
export function doorLeaf(style: DoorStyle, width: number, h: number): StyleBox[] {
  const out: StyleBox[] = [];
  const box = (u0: number, u1: number, z0: number, z1: number, part: StyleBox['part'], t = LEAF) => {
    if (u1 - u0 > 1e-6 && z1 - z0 > 1e-6) out.push({ u0, u1, v0: -t, v1: t, z0, z1, part });
  };
  if (style.overhead) overheadLeaf(style.overhead, width, h, box);
  const { stile: st, rail, bottom } = style;
  const bands = style.overhead ? [] : style.bands;
  const avail = h - bottom - rail * bands.length;
  const sp = style.strip;
  const sz0 = sp ? sp.bottom : 0, sz1 = sp ? h - sp.top : 0;
  const su0 = sp ? Math.max(0.05, width * sp.at - sp.width / 2) : 0, su1 = sp ? Math.min(width - 0.05, width * sp.at + sp.width / 2) : 0;
  if (style.overhead) { /* built above */ }
  else if (!bands.length && sp && su1 - su0 >= 0.05 && sz1 - sz0 >= 0.3) {
    // a flush leaf with a vertical glass strip: leaf round it, glass in it
    box(0, su0, 0, h, 'leaf');
    box(su1, width, 0, h, 'leaf');
    box(su0, su1, 0, sz0, 'leaf');
    box(su0, su1, sz1, h, 'leaf');
    box(su0, su1, sz0, sz1, 'glass', PANE);
  } else if (!bands.length || avail < 0.2 || width - 2 * st < 0.15) box(0, width, 0, h, 'leaf');
  else {
    box(0, st, 0, h, 'leaf');
    box(width - st, width, 0, h, 'leaf');
    box(st, width - st, 0, bottom, 'leaf');
    const total = bands.reduce((s, b) => s + b.share, 0);
    let z = bottom;
    for (const b of bands) {
      const z1 = z + (avail * b.share) / total;
      const gap = b.fill === 'glass' ? BAR : st;
      const us = cells(st, width - st, b.cols ?? 1, gap), zs = cells(z, z1, b.rows ?? 1, gap);
      for (let i = 1; i < us.length; i++) box(us[i - 1][1], us[i][0], z, z1, 'leaf');
      for (let k = 1; k < zs.length; k++) for (const [u0, u1] of us) box(u0, u1, zs[k - 1][1], zs[k][0], 'leaf');
      for (const [u0, u1] of us) for (const [za, zb] of zs) {
        box(u0, u1, za, zb, b.fill === 'glass' ? 'glass' : 'panel', b.fill === 'glass' ? PANE : PANEL);
        // a panel's raised field, so it reads in flat light: the recess shows as a groove round it
        if (b.fill === 'panel' && u1 - u0 > 2 * FIELD + 0.05 && zb - za > 2 * FIELD + 0.05) box(u0 + FIELD, u1 - FIELD, za + FIELD, zb - FIELD, 'leaf', LEAF - 0.004);
      }
      box(st, width - st, z1, z1 + rail, 'leaf');   // the rail over the band (the top rail over the last)
      z = z1 + rail;
    }
  }
  if (style.handle && style.overhead && width >= 0.8 && h >= 1.2) {
    // a garage door's grip in the middle: low on a sectional door (its bottom section), at hand height on a one-panel one
    const n = style.overhead.sections, hz = n > 1 ? Math.min(0.5, h / n / 2) : Math.min(1.0, h / 2), c = width / 2;
    for (const s of [1, -1]) {
      const v = (a: number, b: number) => (s > 0 ? [a, b] : [-b, -a]) as [number, number];
      const add = (u0: number, u1: number, [v0, v1]: [number, number], z0: number, z1: number) => out.push({ u0, u1, v0, v1, z0, z1, part: 'handle' });
      add(c - 0.1, c + 0.1, v(LEAF, LEAF + 0.006), hz - 0.03, hz + 0.03);     // the plate
      add(c - 0.08, c + 0.08, v(LEAF + 0.006, 0.05), hz - 0.012, hz + 0.012);  // the grip
    }
  } else if (style.handle && width >= 0.4 && h >= 1.2) {
    const hz = Math.min(1.0, h / 2), e = width;
    for (const s of [1, -1]) {
      const v = (a: number, b: number) => (s > 0 ? [a, b] : [-b, -a]) as [number, number];
      const add = (u0: number, u1: number, [v0, v1]: [number, number], z0: number, z1: number) => out.push({ u0, u1, v0, v1, z0, z1, part: 'handle' });
      add(e - 0.085, e - 0.045, v(LEAF, LEAF + 0.008), hz - 0.04, hz + 0.04);          // the rose
      add(e - 0.072, e - 0.058, v(LEAF + 0.008, 0.07), hz - 0.007, hz + 0.007);       // the neck
      add(e - 0.2, e - 0.058, v(0.056, 0.07), hz - 0.01, hz + 0.01);                  // the lever, toward the hinge
    }
  }
  return out;
}

/** A garage door's leaf (#527): sections stacked bottom to top with a recessed groove between them and a finer line
 *  across each tall section, a row of lites in the top section, vertical ribs over it. */
function overheadLeaf(o: Overhead, width: number, h: number, box: (u0: number, u1: number, z0: number, z1: number, part: StyleBox['part'], t?: number) => void): void {
  const n = Math.max(1, Math.min(o.sections, Math.floor(h / 0.25))), G = 0.022, line = 0.008;
  const secs = cells(0, h, n, G);
  for (let k = 1; k < n; k++) box(0, width, secs[k - 1][1], secs[k][0], 'groove', LEAF - 0.008);
  const lites = o.windows > 0 && width >= 1 ? Math.min(o.windows, Math.floor(width / 0.35)) : 0;
  secs.forEach(([z0, z1], k) => {
    const top = k === n - 1;
    // the lites: a row in the top section, the leaf round them
    let ga = 0, gb = 0;
    if (top && lites && z1 - z0 >= 0.3) {
      const m = Math.max(0.15, width * 0.06), gap = Math.max(0.12, (width - 2 * m) * 0.04);
      const us = cells(m, width - m, lites, gap);
      ga = z0 + (z1 - z0) * 0.3; gb = z1 - (z1 - z0) * 0.3;
      box(0, width, z0, ga, 'leaf'); box(0, width, gb, z1, 'leaf');
      box(0, us[0][0], ga, gb, 'leaf'); box(us[us.length - 1][1], width, ga, gb, 'leaf');
      for (let i = 1; i < us.length; i++) box(us[i - 1][1], us[i][0], ga, gb, 'leaf');
      for (const [u0, u1] of us) {
        box(u0, u1, ga, gb, 'glass', PANE);
        box(u0 - 0.015, u1 + 0.015, ga - 0.015, ga, 'groove', LEAF + 0.003);   // a dark frame round the lite
        box(u0 - 0.015, u1 + 0.015, gb, gb + 0.015, 'groove', LEAF + 0.003);
        box(u0 - 0.015, u0, ga, gb, 'groove', LEAF + 0.003);
        box(u1, u1 + 0.015, ga, gb, 'groove', LEAF + 0.003);
      }
    } else if (n > 1 && z1 - z0 >= 0.4) {
      // a finer line across the middle of a tall section, as on a ribbed sectional panel
      const zm = (z0 + z1) / 2;
      box(0, width, z0, zm - line / 2, 'leaf'); box(0, width, zm + line / 2, z1, 'leaf');
      box(0, width, zm - line / 2, zm + line / 2, 'groove', LEAF - 0.004);
    } else box(0, width, z0, z1, 'leaf');
  });
  if (o.ribs > 0) {
    // vertical ribs standing a little proud of the leaf, evenly spread with a margin at each side
    const count = Math.floor((width - 0.2) / o.ribs);
    const first = (width - (count - 1) * o.ribs) / 2;
    for (let i = 0; i < count; i++) {
      const u = first + i * o.ribs;
      box(u - 0.006, u + 0.006, 0.05, h - 0.05, 'groove', LEAF + 0.002);
    }
  }
}

/** A styled window filling a..b along the wall and sill..head, centred on the wall's middle (v = 0), with its sill board. */
export function windowBoxes(style: WindowStyle, a: number, b: number, sill: number, head: number): StyleBox[] {
  const out: StyleBox[] = [];
  const f = style.frame, d = style.depth / 2;
  const box = (u0: number, u1: number, z0: number, z1: number, part: StyleBox['part'], t = d) => {
    if (u1 - u0 > 1e-6 && z1 - z0 > 1e-6) out.push({ u0, u1, v0: -t, v1: t, z0, z1, part });
  };
  box(a, a + f, sill, head, 'frame');
  box(b - f, b, sill, head, 'frame');
  box(a + f, b - f, sill, sill + f, 'frame');
  box(a + f, b - f, head - f, head, 'frame');
  const sb = style.sill_board;
  if (sb !== false) {   // the sill board (#222: its depth, overhang past the hole's sides and material are style keys)
    const ov = sb?.overhang ?? 0.03, hd = sb?.depth === undefined ? 0.175 : sb.depth / 2;
    out.push({ u0: a - ov, u1: b + ov, v0: -hd, v1: hd, z0: sill - 0.03, z1: sill + 0.004, part: sb?.material ? 'sill' : 'frame' });
  }
  const fit = (n: number, span: number) => Math.max(1, Math.min(n, Math.floor((span + style.mullion) / (0.15 + style.mullion))));
  // a transom: a fixed light across the top (glass straight in the frame), a bar under it
  let top = head - f;
  const tr = style.transom;
  if (tr && head - sill - 2 * f - tr.height - tr.bar >= 0.3) {
    top = head - f - tr.height - tr.bar;
    box(a + f, b - f, top, top + tr.bar, 'frame');
    box(a + f, b - f, top + tr.bar, head - f, 'glass', 0.012);
  }
  const us = cells(a + f, b - f, fit(style.cols, b - a - 2 * f), style.mullion);
  const zs = cells(sill + f, top, fit(style.rows, top - sill - f), style.mullion);
  for (let i = 1; i < us.length; i++) box(us[i - 1][1], us[i][0], sill + f, top, 'frame');
  for (let k = 1; k < zs.length; k++) for (const [u0, u1] of us) box(u0, u1, zs[k - 1][1], zs[k][0], 'frame');
  const sd = Math.max(0.02, d - 0.015), s = style.sash;
  for (const [u0, u1] of us) for (const [z0, z1] of zs) {
    const sash = s > 0 && u1 - u0 > 2 * s + 0.05 && z1 - z0 > 2 * s + 0.05 ? s : 0;
    if (sash) {
      box(u0, u0 + sash, z0, z1, 'frame', sd);
      box(u1 - sash, u1, z0, z1, 'frame', sd);
      box(u0 + sash, u1 - sash, z0, z0 + sash, 'frame', sd);
      box(u0 + sash, u1 - sash, z1 - sash, z1, 'frame', sd);
    }
    box(u0 + sash, u1 - sash, z0 + sash, z1 - sash, 'glass', 0.012);
    if (style.bars) for (const q of barBoxes(style.bars, u0 + sash, u1 - sash, z0 + sash, z1 - sash)) out.push(q);
  }
  return out;
}

/** The glazing bars over one pane's glass (#883): upright ones all the way, level ones between them. As many as leave
 *  each square at least 8 cm. */
function barBoxes(b: GlazingBars, u0: number, u1: number, z0: number, z1: number): StyleBox[] {
  const w = b.width ?? 0.025, t = 0.02;
  const fit = (n: number, span: number) => Math.max(1, Math.min(n, Math.floor((span + w) / (0.08 + w))));
  const us = cells(u0, u1, fit(b.cols, u1 - u0), w), zs = cells(z0, z1, fit(b.rows, z1 - z0), w), out: StyleBox[] = [];
  for (let i = 1; i < us.length; i++) out.push({ u0: us[i - 1][1], u1: us[i][0], v0: -t, v1: t, z0, z1, part: 'bar' });
  for (let k = 1; k < zs.length; k++) for (const [a, c] of us) out.push({ u0: a, u1: c, v0: -t, v1: t, z0: zs[k - 1][1], z1: zs[k][0], part: 'bar' });
  return out;
}

/** The transom a door gets in a hole `head` high: none where less than 1.5 m would be left under it. */
export function doorTransom(st: OpeningStyle | undefined, head: number): Transom | undefined {
  const t = st?.kind === 'door' ? st.transom : undefined;
  return t && head - t.height - t.bar >= 1.5 ? t : undefined;
}

/** A side light beside a door (#883) from a to b along the wall (its post not counted), floor to `top`, and the post
 *  from b to `post` (which may lie before a). In the wall's own frame, as the transom's light. */
export function sideLightBoxes(a: number, b: number, post: number, top: number): StyleBox[] {
  const d = 0.05, f = 0.04, foot = 0.1, edge = post > b ? b : a;
  const bx = (u0: number, u1: number, z0: number, z1: number, part: StyleBox['part'], v = d): StyleBox => ({ u0, u1, v0: -v, v1: v, z0, z1, part });
  return [
    bx(Math.min(edge, post), Math.max(edge, post), 0, top, 'frame'),
    bx(a, a + f, 0, top, 'frame'), bx(b - f, b, 0, top, 'frame'),
    bx(a + f, b - f, 0, foot, 'frame'), bx(a + f, b - f, top - f, top, 'frame'),
    bx(a + f, b - f, foot, top - f, 'glass', 0.012),
  ].filter((q) => q.u1 - q.u0 > 1e-6 && q.z1 - q.z0 > 1e-6);
}

/** The fixed light over a door's leaf, in the wall's own frame (it does not swing): a..b along the wall, the hole's top
 *  at `top`; the leaf under it is `height + bar` lower. A bar over the leaf, glass above, a thin frame round it. */
export function transomBoxes(t: Transom, a: number, b: number, top: number): StyleBox[] {
  const d = 0.05, f = 0.04, z0 = top - t.height - t.bar;
  const bx = (u0: number, u1: number, za: number, zb: number, part: StyleBox['part'], v = d): StyleBox => ({ u0, u1, v0: -v, v1: v, z0: za, z1: zb, part });
  return ([
    bx(a, b, z0, z0 + t.bar, 'frame'),
    bx(a, a + f, z0 + t.bar, top, 'frame'), bx(b - f, b, z0 + t.bar, top, 'frame'), bx(a + f, b - f, top - f, top, 'frame'),
    bx(a + f, b - f, z0 + t.bar, top - f, 'glass', 0.012),
  ] as StyleBox[]).filter((q) => q.u1 - q.u0 > 1e-6 && q.z1 - q.z0 > 1e-6);
}

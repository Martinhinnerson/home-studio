// Door and window styles (#357, #358; docs/design/openings-library.md). Pure: no DOM, no house changes.
// An opening keeps its wall-hosted placement (offset, width, sill, head); `style:` names a parametric entry here
// that says how its leaf or window is built: stiles and rails, panels, glazing, mullions, sashes, a handle.
// The generators return plain boxes, so tests can read them and the floor builder turns them into meshes.

/** One box of a styled leaf or window. Door: u along the leaf from the hinge (0..width), v across the leaf
 *  (centre 0), z up from the floor. Window: u along the wall's axis, v across from the wall's centre. */
export interface StyleBox {
  u0: number; u1: number; v0: number; v1: number; z0: number; z1: number;
  /** leaf: the leaf's own material; panel: a recessed panel in it; glass: the house's glass; handle: steel;
   *  frame: a window's frame material */
  part: 'leaf' | 'panel' | 'glass' | 'handle' | 'frame';
}

/** One band of a door leaf between its rails, bottom to top. */
export interface DoorBand {
  fill: 'glass' | 'panel';
  /** its share of the height between the rails */
  share: number;
  /** columns and rows of lites or panels in the band (default 1) */
  cols?: number;
  rows?: number;
}

export interface DoorStyle {
  kind: 'door';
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
}

export interface WindowStyle {
  kind: 'window';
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
}

export type OpeningStyle = DoorStyle | WindowStyle;

/** The built-in library. House-local styles (a house's own `opening_styles:`) are the next slice (see the design). */
export const OPENING_STYLES: Readonly<Record<string, OpeningStyle>> = {
  flush: { kind: 'door', label: 'Flush door', stile: 0, rail: 0, bottom: 0, bands: [], handle: true },
  'half-glass': { kind: 'door', label: 'Half-glass door', stile: 0.12, rail: 0.12, bottom: 0.2, bands: [{ fill: 'panel', share: 1 }, { fill: 'glass', share: 1 }], handle: true },
  'full-glass': { kind: 'door', label: 'Full-glass door', stile: 0.12, rail: 0.12, bottom: 0.2, bands: [{ fill: 'glass', share: 1 }], handle: true },
  panel: { kind: 'door', label: 'Panel door', stile: 0.12, rail: 0.12, bottom: 0.2, bands: [{ fill: 'panel', share: 1 }, { fill: 'panel', share: 1 }, { fill: 'panel', share: 1 }], handle: true },
  fixed: { kind: 'window', label: 'Fixed window', frame: 0.05, depth: 0.1, cols: 1, rows: 1, mullion: 0, sash: 0 },
  casement: { kind: 'window', label: 'Casement window', frame: 0.05, depth: 0.1, cols: 1, rows: 1, mullion: 0, sash: 0.05 },
  'two-pane': { kind: 'window', label: 'Two-pane window', frame: 0.05, depth: 0.1, cols: 2, rows: 1, mullion: 0.06, sash: 0.045 },
};

/** The ids of the built-in styles for one kind of opening, in library order. */
export const styleIds = (kind: 'door' | 'window'): string[] => Object.keys(OPENING_STYLES).filter((k) => OPENING_STYLES[k].kind === kind);

/** Why a style can't go on an opening, or null. */
export function styleProblem(style: unknown, kind: string, shaped = false): string | null {
  if (typeof style !== 'string' || !style.trim()) return 'style is the id of a door or window style';
  if (kind !== 'door' && kind !== 'window') return `an open passage has no style (style "${style}")`;
  const s = OPENING_STYLES[style];
  if (!s) return `unknown ${kind} style "${style}": use one of ${styleIds(kind).join(', ')}`;
  if (s.kind !== kind) return `"${style}" is a ${s.kind} style; a ${kind} takes ${styleIds(kind).join(', ')}`;
  if (shaped) return `a shaped window takes no style yet (style "${style}")`;
  return null;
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
  const { stile: st, rail, bottom } = style;
  const bands = style.bands;
  const avail = h - bottom - rail * bands.length;
  if (!bands.length || avail < 0.2 || width - 2 * st < 0.15) box(0, width, 0, h, 'leaf');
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
        if (b.fill === 'panel' && u1 - u0 > 2 * FIELD + 0.05 && zb - za > 2 * FIELD + 0.05) box(u0 + FIELD, u1 - FIELD, za + FIELD, zb - FIELD, 'panel', LEAF - 0.004);
      }
      box(st, width - st, z1, z1 + rail, 'leaf');   // the rail over the band (the top rail over the last)
      z = z1 + rail;
    }
  }
  if (style.handle && width >= 0.4 && h >= 1.2) {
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
  out.push({ u0: a - 0.03, u1: b + 0.03, v0: -0.175, v1: 0.175, z0: sill - 0.03, z1: sill + 0.004, part: 'frame' });   // sill board
  const fit = (n: number, span: number) => Math.max(1, Math.min(n, Math.floor((span + style.mullion) / (0.15 + style.mullion))));
  const us = cells(a + f, b - f, fit(style.cols, b - a - 2 * f), style.mullion);
  const zs = cells(sill + f, head - f, fit(style.rows, head - sill - 2 * f), style.mullion);
  for (let i = 1; i < us.length; i++) box(us[i - 1][1], us[i][0], sill + f, head - f, 'frame');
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
  }
  return out;
}

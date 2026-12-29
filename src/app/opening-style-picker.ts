// The pictures in the inspector's style picker (#357, #358): each door or window style as a small elevation drawn
// from the same boxes the 3D build uses, and the "Leaves" choice of a double door.
import { foldPoints, formOf, slidePanels, type DoorForm } from '../geom/door-forms.ts';
import { doorLeaf, lookupStyle, resolveInlineStyle, resolveStyles, SIDE_LIGHT_BAR, SIDE_LIGHT_WIDTH, sideLightBoxes, sideLightTakes, windowBoxes, type DoorStyle, type OpeningStyle, type StyleBox } from '../geom/opening-styles.ts';
import { msg } from './i18n.ts';

type Obj = Record<string, any>;

/** The built-in styles' names, so they have words in the editor's languages. */
export const STYLE_LABELS = [
  msg('Flush door'),
  msg('Half-glass door'),
  msg('Full-glass door'),
  msg('Panel door'),
  msg('Door with glass strip'),
  msg('Door with transom'),
  msg('Sectional garage door'),
  msg('Sectional garage door with windows'),
  msg('Up-and-over garage door'),
  msg('Double door'),
  msg('Sliding door'),
  msg('Pocket door'),
  msg('Sliding patio door'),
  msg('Bypass sliding doors'),
  msg('Fixed window'),
  msg('Casement window'),
  msg('Two-pane window'),
  msg('Window with transom'),
  msg('Three-pane window'),
  msg('Window with glazing bars'),
  msg('Door with side light'),
  msg('Folding door'),
];

/** The style an opening has, resolved, or undefined (none, or one with a problem). */
export function openingStyleOf(raw: any, v: Obj): OpeningStyle | undefined {
  if (v?.style === undefined || v.style === null) return undefined;
  const local = resolveStyles(raw?.opening_styles).styles;
  return typeof v.style === 'string' ? lookupStyle(v.style, local) : resolveInlineStyle(v.style, 'style', local).style;
}

/** Two leaves or a sliding door, from the opening's style; undefined for an ordinary one. */
export function openingFormOf(raw: any, v: Obj): DoorForm | undefined {
  const st = v?.type === 'door' ? openingStyleOf(raw, v) : undefined;
  return st?.kind === 'door' ? formOf(st) : undefined;
}

/** The leaf looks a double door can have. `flush` is the built-in `double` itself. */
export const DOUBLE_LEAVES = ['flush', 'half-glass', 'full-glass', 'panel'] as const;
export function doubleStyle(leaf: string, now?: unknown): unknown {
  // what was added to the door or trimmed stays (#883)
  const keep = now && typeof now === 'object' ? Object.fromEntries(Object.entries(now).filter(([k]) => ADDED_KEYS.includes(k))) : {};
  return leaf !== 'flush' ? { like: leaf, leaves: 2, ...keep } : Object.keys(keep).length ? { like: 'double', ...keep } : 'double';
}
const ADDED_KEYS = ['side_light', 'casing', 'threshold', 'frame_material', 'glass'];
/** The leaf look of a double door's style, or null when it is not one of the plain four. */
export function doubleLeafOf(style: unknown): string | null {
  if (style === 'double') return 'flush';
  if (!style || typeof style !== 'object') return null;
  const s = style as Obj, keys = Object.keys(s).filter((k) => k !== 'like' && k !== 'leaves' && !ADDED_KEYS.includes(k));
  if (!keys.length && s.like === 'double' && s.leaves === undefined) return 'flush';
  return !keys.length && s.leaves === 2 && (DOUBLE_LEAVES as readonly string[]).includes(s.like) ? s.like : null;
}

const NS = 'http://www.w3.org/2000/svg';

/** A style as a small elevation; no style: the plain leaf or window. */
export function stylePicture(st: OpeningStyle | undefined, kind: 'door' | 'window'): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg') as SVGSVGElement;
  const rects: { x: number; y: number; w: number; h: number; part: string }[] = [];
  const lines: string[] = [];
  const form = st?.kind === 'door' ? formOf(st) : undefined;
  const lights = st?.kind === 'door' ? st.side_light : undefined, beside = lights ? sideLightTakes(lights) : 0;
  const W = kind === 'window' ? 1.3 : lights ? 0.8 + beside : form === 'double' ? 1.4 : form === 'patio' || form === 'bypass' ? 1.6 : st?.kind === 'door' && st.overhead ? 2.4 : 0.9;
  const H = kind === 'window' ? 1.2 : 2.05;
  const add = (boxes: StyleBox[], at = 0, mirror?: number) => {
    for (const q of boxes) {
      if (q.part === 'handle' && q.v1 < 0) continue;
      const u0 = mirror === undefined ? at + q.u0 : mirror - q.u1;
      rects.push({ x: u0, y: H - q.z1, w: q.u1 - q.u0, h: q.z1 - q.z0, part: q.part });
    }
  };
  if (kind === 'window' && !st) rects.push({ x: 0, y: 0, w: W, h: H, part: 'glass' });   // a plain window: glass, not a door
  else if (st?.kind === 'window') add(windowBoxes(st, 0, W, 0, H).filter((q) => q.part !== 'sill'));
  else {
    const door: DoorStyle = st?.kind === 'door' ? st : { kind: 'door', label: '', stile: 0, rail: 0, bottom: 0, bands: [], handle: true };
    if (lights && form !== 'folding') {   // the leaf between its side lights, the hinge to the left (#883)
      const w = lights.width ?? SIDE_LIGHT_WIDTH, bar = lights.bar ?? SIDE_LIGHT_BAR;
      const from = lights.side === 'handle' ? 0 : w + bar, leaf = W - beside;
      if (from) add(sideLightBoxes(0, w, w + bar, H));
      if (lights.side !== 'hinge') add(sideLightBoxes(W - w, W, W - w - bar, H));
      if (form === 'double') { add(doorLeaf(door, leaf / 2, H), from); add(doorLeaf(door, leaf / 2, H), 0, from + leaf); }
      else add(doorLeaf(door, leaf, H), from);
    } else if (form === 'folding') {   // its panels half folded, from in front: each narrower, the joints drawn
      const pts = foldPoints({ width: W, fold: st?.kind === 'door' ? st.fold : 2 }, 35).map((p) => p[0]);
      for (let i = 1; i < pts.length; i++) add(doorLeaf({ ...door, handle: false }, pts[i]! - pts[i - 1]!, H), pts[i - 1]);
    } else if (form === 'double') { add(doorLeaf(door, W / 2, H)); add(doorLeaf(door, W / 2, H), 0, W); }
    else if (form === 'patio' || form === 'bypass') {
      // the fixed panel first, the sliding one over it
      for (const p of [...slidePanels(form, W, 0.12)].reverse()) {
        rects.push({ x: p.u0, y: 0, w: p.w, h: H, part: 'leaf' });
        add(doorLeaf({ ...door, handle: false }, p.w, H), p.u0);
      }
    } else add(doorLeaf(form ? { ...door, handle: false } : door, W, H));
    if (form === 'folding') {
      const pts = foldPoints({ width: W, fold: st?.kind === 'door' ? st.fold : 2 }, 35).map((p) => p[0]);
      lines.push(...pts.slice(1).map((x) => `M${x} 0 L${x} ${H}`), `M${W - 0.05} ${H * 0.45} l-0.16 -0.11 M${W - 0.05} ${H * 0.45} l-0.16 0.11`);
    } else if (form && form !== 'double') {
      lines.push(`M${W * 0.75} ${H * 0.45} L${W * 0.25} ${H * 0.45} M${W * 0.25 + 0.16} ${H * 0.45 - 0.11} L${W * 0.25} ${H * 0.45} L${W * 0.25 + 0.16} ${H * 0.45 + 0.11}`);
      if (form === 'sliding') lines.push(`M-0.12 -0.08 L${W + 0.05} -0.08`);
      if (form === 'pocket') lines.push(`M-0.14 0 L-0.14 ${H} M-0.26 0 L-0.26 ${H}`);
    }
    if (form === 'double' && !lights) lines.push(`M${W / 2} 0 L${W / 2} ${H}`);
  }
  const pad = 0.3;
  svg.setAttribute('viewBox', `${-pad} -0.14 ${W + 2 * pad} ${H + 0.2}`);
  svg.setAttribute('aria-hidden', 'true');
  for (const r of [{ x: 0, y: 0, w: W, h: H, part: 'opening' }, ...rects]) {
    const e = document.createElementNS(NS, 'rect');
    e.setAttribute('x', String(r.x)); e.setAttribute('y', String(r.y)); e.setAttribute('width', String(r.w)); e.setAttribute('height', String(r.h));
    e.setAttribute('class', 'sp-' + r.part);
    svg.append(e);
  }
  if (lines.length) {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', lines.join(' '));
    p.setAttribute('class', 'sp-line');
    svg.append(p);
  }
  return svg;
}

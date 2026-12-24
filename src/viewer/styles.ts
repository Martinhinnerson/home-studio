// Presentation and diagnostic styles (roadmap G4, task #259): how the same house is drawn without changing it.
// Pure data and functions (no three.js, no DOM), so tests run them directly and both hosts share them through the
// viewer's setStyle(). The viewer swaps shared override materials onto meshes and keeps each mesh's own material
// to put back; it never edits a material that came with the model.
//
// Styles so far: material (as built), white, clay, xray, exploded. Still to come (tracked in task #259): line,
// blueprint, isometric cutaway, night dollhouse.

import type { ViewerStyle } from './contract.ts';

export type { ViewerStyle };

/** Every style the viewer can switch, in menu order. */
export const VIEWER_STYLES: readonly ViewerStyle[] = ['material', 'white', 'clay', 'xray', 'exploded'];
/** Planned styles (not switchable yet). */
export const PLANNED_STYLES = ['line', 'blueprint', 'isometric_cutaway', 'night_dollhouse'] as const;
export const DEFAULT_STYLE: ViewerStyle = 'material';

/** A known style, else null. */
export function styleName(v: unknown): ViewerStyle | null {
  return typeof v === 'string' && (VIEWER_STYLES as readonly string[]).includes(v) ? (v as ViewerStyle) : null;
}

/** What a mesh is, for styling. 'device' (a mesh that belongs to a Home Assistant entity) always keeps its material:
 *  the twin's lamps, blinds and screens still show their state in every style. */
export type MeshCategory = 'structure' | 'roof' | 'floor' | 'ground' | 'glass' | 'device' | 'furniture';

const ROLE_CATEGORY: Readonly<Record<string, MeshCategory>> = {
  walls: 'structure', wall_upper: 'structure', facade: 'structure', trim: 'structure', ceiling: 'structure', ceiling_low: 'structure',
  balcony: 'structure', door: 'structure', retaining: 'structure',
  roof: 'roof',
  floor: 'floor', base_slab: 'floor', floor_layer: 'floor', stairs: 'floor',
  ground: 'ground', ground_item: 'ground', deck: 'ground',
  window: 'glass',
};
/** The category of a glTF role (or name-derived role); no role is furniture and fittings. */
export function categoryOf(role: string | null | undefined, hasEntity = false): MeshCategory {
  if (hasEntity) return 'device';
  return (role && ROLE_CATEGORY[role]) || 'furniture';
}

/** A look for a shared override material. Plain data: the viewer builds one three.js material per key and style. */
export interface Override { key: string; color: number; roughness: number; opacity: number }

const WHITE: Override = { key: 'white', color: 0xf1f0ec, roughness: 1, opacity: 1 };
const CLAY: Override = { key: 'clay', color: 0xb5a493, roughness: 1, opacity: 1 };
const GLASSY: Override = { key: 'xray', color: 0x9db4c9, roughness: 0.6, opacity: 0.26 };

/** The override for a category in a style, or null: keep the mesh's own material. */
export function overrideFor(style: ViewerStyle, cat: MeshCategory): Override | null {
  if (cat === 'device' || cat === 'glass') return null;
  if (style === 'white') return WHITE;
  if (style === 'clay') return CLAY;
  if (style === 'xray') return cat === 'structure' || cat === 'roof' ? GLASSY : null;
  return null;
}
/** True when the override is see-through (drawn without writing depth, after the opaque things). */
export const isTransparent = (o: Override): boolean => o.opacity < 1;

/** How far apart exploded floors are lifted, metres per floor step. */
export const EXPLODE_GAP = 4;

/** Extra height per floor key for the exploded style: the lowest floor stays, each one above it rises one more gap.
 *  Floors at the same height (within 5 cm) rise together. Style off: every floor 0. */
export function explodedOffsets(floors: readonly { key: string; z: number }[], on: boolean, gap = EXPLODE_GAP): Record<string, number> {
  const out: Record<string, number> = {};
  const sorted = [...floors].sort((a, b) => a.z - b.z);
  let step = 0, prev = Number.NaN;
  for (const f of sorted) {
    if (Number.isFinite(prev) && f.z - prev > 0.05) step++;
    prev = f.z;
    out[f.key] = on ? step * gap : 0;
  }
  return out;
}

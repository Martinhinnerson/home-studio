// What a drawing preset (#228, src/export/presets.ts) sets, in the editor's words, and the difference between a
// preset and the layers the user has ticked. DOM-free; drawing-picker.ts is the controls over it.

import { DEFAULT_LAYERS, DRAWING_LAYERS, type DrawingLayer } from '../export/drawing.ts';
import { PRESETS, type PresetName } from '../export/presets.ts';
import { msg, t } from './i18n.ts';

export const LAYER_WORDS: Record<DrawingLayer, string> = {
  furniture: msg('Furniture'), rooms: msg('Room fills'), walls: msg('Walls, doors and windows'), labels: msg('Room names'), areas: msg('Room areas'),
  sizes: msg('Room inner sizes'), dims: msg('Outer dimensions'), openings: msg('Opening widths'), codes: msg('Door and window codes'),
  grid: msg('Grid (1 m)'), north: msg('North arrow'), scalebar: msg('Scale bar'), audio: msg('Speakers and listening places'), parcel: msg('Parcel outline and setbacks'),
};
export const LAYER_ORDER: DrawingLayer[] = ['furniture', 'rooms', 'walls', 'labels', 'areas', 'sizes', 'dims', 'openings', 'codes', 'grid', 'north', 'scalebar', 'audio', 'parcel'];

export const PRESET_WORDS: Record<PresetName, string> = {
  drawing: msg('Measured drawing'), furnished: msg('Furnished'), technical: msg('Technical'), presentation: msg('Presentation'), electrical: msg('Electrical'),
};
const LOOKS: Record<PresetName, string> = {
  drawing: msg('The measured plan: dark walls, rooms in the paper colour.'),
  furnished: msg('Furniture and room names, no dimensions.'),
  technical: msg('White rooms, black walls, heavier lines, sizes and codes.'),
  presentation: msg('Pale room colours, lighter walls, faded furniture.'),
  electrical: msg('Electrical points, lamps and switch links over a plain plan.'),
};

/** The layers a preset starts with; none chosen (`''`) is the drawing set's own look. */
export function presetLayers(preset: PresetName | ''): DrawingLayer[] {
  return preset ? [...PRESETS[preset].layers] : DRAWING_LAYERS.filter((l) => DEFAULT_LAYERS.includes(l) || l === 'sizes');
}

/** `+dims,-furniture` for the ticked layers against the preset; undefined when they are the preset's. Layers
 *  in `hidden` (the choices a view does not offer) are left as the preset has them. */
export function layerSpec(preset: PresetName, chosen: readonly DrawingLayer[], hidden: readonly DrawingLayer[] = []): string | undefined {
  const base = new Set(PRESETS[preset].layers), on = new Set(chosen);
  const words = DRAWING_LAYERS.filter((l) => !hidden.includes(l) && base.has(l) !== on.has(l)).map((l) => (on.has(l) ? '+' : '-') + l);
  return words.length ? words.join(',') : undefined;
}

/** What the preset sets, in a line or two; says when the ticks no longer match it. */
export function presetSummary(preset: PresetName | '', chosen: readonly DrawingLayer[], hidden: readonly DrawingLayer[] = []): string {
  const look = preset ? t(LOOKS[preset]) : t('The drawing with room sizes.');
  const base = presetLayers(preset).filter((l) => !hidden.includes(l)), on = chosen.filter((l) => !hidden.includes(l));
  const changed = base.length !== on.length || base.some((l) => !on.includes(l));
  return changed ? `${look} ${t('You have changed what is shown.')}` : look;
}

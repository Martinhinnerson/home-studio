// Drawing presets (B5, #228): a named look for a plan sheet. Each is a layer set, a fill for the rooms and
// the tone of the walls and the furniture. `drawing` is the measured plan as before. Layer overrides
// (`+dims,-furniture`) apply on top of a preset for one export only; nothing here is written to the house.
// The editor's Rendered Plan is a 3D render and has no export preset here. Pure.

import { DEFAULT_LAYERS, DRAWING_LAYERS, type DrawingLayer, type DrawingOptions } from './drawing.ts';

/** How a sheet's plan is filled and inked. rooms: plain (the plan's paper colour), soft (a pale colour per
 *  room) or white; walls: the cut walls' colour; weight: the plan's line weights (jambs, glass, door leaves
 *  and swings, furniture outlines) times this; furniture: its opacity (1 solid, .55 faded). */
export interface DrawingStyle { rooms: 'plain' | 'soft' | 'white'; walls: string; weight: number; furniture: number }
export interface DrawingPreset { id: PresetName; label: string; layers: DrawingLayer[]; style: DrawingStyle; electrical?: boolean }
export type PresetName = 'drawing' | 'furnished' | 'technical' | 'presentation' | 'electrical';

export const PLAIN: DrawingStyle = { rooms: 'plain', walls: '#30353d', weight: 1, furniture: 1 };
const L = (...ls: DrawingLayer[]) => DRAWING_LAYERS.filter((l) => ls.includes(l));

export const PRESETS: Record<PresetName, DrawingPreset> = {
  drawing: { id: 'drawing', label: 'Drawing', layers: [...DEFAULT_LAYERS], style: PLAIN },
  furnished: { id: 'furnished', label: 'Furnished', layers: L('rooms', 'walls', 'furniture', 'labels', 'north', 'scalebar'), style: PLAIN },
  technical: { id: 'technical', label: 'Technical', layers: L('rooms', 'walls', 'labels', 'areas', 'dims', 'openings', 'codes', 'sizes', 'north', 'scalebar'),
    style: { rooms: 'white', walls: '#111514', weight: 1.4, furniture: 1 } },
  presentation: { id: 'presentation', label: 'Presentation', layers: L('rooms', 'walls', 'furniture', 'labels', 'areas', 'north', 'scalebar'),
    style: { rooms: 'soft', walls: '#4a504d', weight: .8, furniture: .55 } },
  electrical: { id: 'electrical', label: 'Electrical', layers: L('rooms', 'walls', 'labels', 'north', 'scalebar'), style: PLAIN, electrical: true },
};
export const PRESET_NAMES = Object.keys(PRESETS) as PresetName[];

export function presetOf(name: string): DrawingPreset {
  const p = PRESETS[name as PresetName];
  if (!p) throw Error(`Preset '${name}': use one of ${PRESET_NAMES.join(', ')}`);
  return p;
}

/** `+dims,-furniture` on top of `base`: each +layer on, -layer off. A list with no signs is the exact set. */
export function overrideLayers(base: DrawingLayer[], spec: string): DrawingLayer[] {
  const words = spec.split(',').map((s) => s.trim()).filter(Boolean);
  const bad = words.filter((w) => !DRAWING_LAYERS.includes(w.replace(/^[+-]/, '') as DrawingLayer));
  if (bad.length) throw Error(`Layers: unknown ${bad.join(', ')}; use ${DRAWING_LAYERS.join(', ')}`);
  const signed = words.some((w) => /^[+-]/.test(w));
  if (!signed) return DRAWING_LAYERS.filter((l) => words.includes(l));
  const on = new Set(base);
  for (const w of words) {
    const l = w.replace(/^[+-]/, '') as DrawingLayer;
    if (w.startsWith('-')) on.delete(l); else on.add(l);
  }
  return DRAWING_LAYERS.filter((l) => on.has(l));
}

/** The drawing options for preset `name` with `layers` (`+dims,-furniture`, or an exact list) on top. */
export function presetOptions(name: string, layers?: string): Pick<DrawingOptions, 'preset' | 'layers' | 'style' | 'electrical'> {
  const p = presetOf(name);
  return { preset: p.id, layers: layers ? overrideLayers(p.layers, layers) : [...p.layers], style: p.style, ...(p.electrical ? { electrical: true } : {}) };
}

import { piece, soft } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'fridge-wide', name: 'Fridge and freezer, side by side', sv: 'Kyl och frys, sida vid sida', category: 'Kitchen', words: 'american refrigerator two doors ice kylskåp dubbeldörr amerikansk', type: 'fridge', plan: 'fridge_wide', paint: { frame: 'steel', dark: 'black' } },
  (m, p) => { m.box(-0.45, -0.35, 0.45, 0.27, 0.05, 1.77, p.frame_dark); m.box(-0.43, -0.33, 0.43, 0.24, 0, 0.05, p.dark); for (const [a, b] of [[-0.455, 0.047], [0.053, 0.455]] as const) soft(m, a, 0.275, 0.055, b, 0.345, 1.78, 0.014, p.frame); for (const x of [0.022, 0.08]) { m.cyl(x, 0.385, 0.01, 0.6, 1.4, p.frame, 8); for (const z of [0.66, 1.34]) m.hcyl(x, 0.363, z, 0.008, 0.045, p.frame, 'y', 6); } m.box(0.15, 0.345, 0.36, 0.348, 0.95, 1.3, p.dark); m.box(0.17, 0.348, 0.34, 0.35, 1.2, 1.27, p.frame_dark); m.box(-0.45, 0.27, 0.45, 0.276, 0.06, 1.77, p.dark); });

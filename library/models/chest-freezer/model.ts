import { piece, soft } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'chest-freezer', name: 'Chest freezer', sv: 'Frysbox', category: 'Kitchen', words: 'deep freeze ice cellar garage frys box källare', type: 'fridge', plan: 'cabinet', paint: { frame: 'white', metal: 'steel', dark: 'black' } },
  (m, p) => { soft(m, -0.55, -0.32, 0.03, 0.55, 0.32, 0.77, 0.02, p.frame); soft(m, -0.555, -0.325, 0.775, 0.555, 0.33, 0.85, 0.02, p.frame); m.box(-0.54, -0.31, 0.54, 0.31, 0.765, 0.78, p.dark); m.box(-0.09, 0.325, 0.09, 0.345, 0.795, 0.82, p.metal); m.box(0.35, 0.32, 0.5, 0.323, 0.1, 0.2, p.dark); for (const x of [-0.48, 0.48]) for (const y of [-0.26, 0.26]) m.cyl(x, y, 0.025, 0, 0.032, p.dark, 8); });

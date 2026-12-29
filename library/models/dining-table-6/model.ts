import { piece, top, legs } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'dining-table-6', name: 'Dining table for six', sv: 'Matbord för sex', category: 'Dining', words: 'kitchen table wood 180 matbord köksbord trä 6', type: 'table', plan: 'table', paint: { frame: 'oak' } },
  (m, p) => { top(m, 0, 0, 1.8, 0.9, 0.71, 0.74, 0.03, p.frame); legs(m, 0.76, 0.32, 0.71, 0.033, p.frame, 0.04, 0.019); for (const s of [-1, 1]) { m.box(-0.74, s * 0.31 - 0.011, 0.74, s * 0.31 + 0.011, 0.63, 0.71, p.frame); m.box(s * 0.74 - 0.011, -0.299, s * 0.74 + 0.011, 0.299, 0.63, 0.71, p.frame); } });

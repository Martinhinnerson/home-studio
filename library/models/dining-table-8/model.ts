import { piece, soft } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'dining-table-8', name: 'Dining table for eight, trestle', sv: 'Matbord för åtta, bockben', category: 'Dining', words: 'long kitchen table farmhouse 240 långbord köksbord lantligt 8', type: 'table', plan: 'table', paint: { frame: 'walnut' } },
  (m, p) => {
    soft(m, -1.2, -0.48, 0.7, 1.2, 0.48, 0.745, 0.006, p.frame);
    for (const s of [-1, 1]) { const x = s * 0.82; soft(m, x - 0.045, -0.38, 0, x + 0.045, 0.38, 0.07, 0.008, p.frame); soft(m, x - 0.04, -0.4, 0.64, x + 0.04, 0.4, 0.7, 0.008, p.frame); soft(m, x - 0.035, -0.07, 0.07, x + 0.035, 0.07, 0.64, 0.006, p.frame); }
    soft(m, -0.785, -0.025, 0.28, 0.785, 0.025, 0.38, 0.005, p.frame);
  });

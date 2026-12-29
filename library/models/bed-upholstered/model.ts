import { piece, soft } from '../../../tools/library/parts.ts';
import { bedding } from '../../../tools/library/seats.ts';

export const { meta, defaults, build } = piece({
  id: 'bed-upholstered', name: 'Bed, upholstered, 180 cm', sv: 'Säng, klädd, 180 cm', category: 'Bedroom', words: 'double king box spring headboard dubbelsäng kontinentalsäng sänggavel 180', type: 'bed', plan: 'bed', paint: { fabric: 'grey', soft: 'bedding', frame: 'black' } },
  (m, p) => {
    const l = 2.1; soft(m, -0.92, -l / 2, 0.02, 0.92, -l / 2 + 0.09, 1.12, 0.03, p.fabric);
    for (let i = 0; i < 6; i++) soft(m, -0.9 + i * 0.3 + 0.004, -l / 2 + 0.085, 0.6, -0.9 + (i + 1) * 0.3 - 0.004, -l / 2 + 0.115, 1.1, 0.02, p.fabric);
    soft(m, -0.9, -l / 2 + 0.09, 0.09, 0.9, l / 2, 0.36, 0.03, p.fabric); for (const x of [-0.82, 0.82]) for (const y of [-0.8, 0.95]) m.cyl(x, y, 0.025, 0, 0.1, p.frame, 8);
    bedding(m, p, -0.895, -l / 2 + 0.12, 0.895, l / 2 - 0.012, 0.36, 0.22);
  });

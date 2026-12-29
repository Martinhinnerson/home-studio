import { piece } from '../../../tools/library/parts.ts';
import { arm, feet, SOFA, sofaRun } from '../../../tools/library/seats.ts';

export const { meta, defaults, build } = piece({
  id: 'sofa-chaise', name: 'Sofa with chaise longue', sv: 'Soffa med schäslong', category: 'Living', words: 'couch sectional L-shaped divan divansoffa hörnsoffa', type: 'sofa', plan: 'model', paint: { fabric: 'fabric', frame: 'oak' } },
  (m, p) => {
    const w = 2.6, D = 1.58, y0 = -D / 2, x = -w / 2 + SOFA.arm + 0.84;          // the long part on the right as seen from the front
    sofaRun(m, p, x, w / 2 - SOFA.arm, 2, SOFA.d, y0); sofaRun(m, p, -w / 2 + SOFA.arm, x, 1, D, y0);
    arm(m, p, (w - SOFA.arm) / 2, y0, y0 + SOFA.d - 0.02); arm(m, p, -(w - SOFA.arm) / 2, y0, y0 + SOFA.d - 0.02);
    feet(m, p, -w / 2, y0, w / 2, y0 + SOFA.d - 0.02); feet(m, p, -w / 2 + SOFA.arm, y0 + SOFA.d, x, y0 + D);
  });

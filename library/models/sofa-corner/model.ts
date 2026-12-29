import { piece, soft, rod, put } from '../../../tools/library/parts.ts';
import { arm, SOFA, sofaRun } from '../../../tools/library/seats.ts';

export const { meta, defaults, build } = piece({
  id: 'sofa-corner', name: 'Corner sofa', sv: 'Hörnsoffa', category: 'Living', words: 'couch sectional L-shaped five seats vinkelsoffa femsits', type: 'sofa', plan: 'model', mirror: 'diagonal', paint: { fabric: 'fabric', frame: 'oak' } },
  (m, p) => {
    const w = 2.5, a = -w / 2, D = SOFA.d, b = SOFA.back, c = a + D;            // its corner is at the back, x = y = -w / 2
    sofaRun(m, p, c, w / 2 - SOFA.arm, 2, D, a); arm(m, p, w / 2 - SOFA.arm / 2, a, c - 0.02);
    put(m, 0, 0, 0, -90, (t) => { sofaRun(t, p, a + SOFA.arm, w / 2 - D, 2, D, a); arm(t, p, a + SOFA.arm / 2, a, c - 0.02); });
    soft(m, a + b, a + b, SOFA.foot, c, c, 0.29, 0.015, p.fabric); soft(m, a, a, SOFA.foot, c, a + b, 0.7, 0.03, p.fabric); soft(m, a, a + b, SOFA.foot, a + b, c, 0.7, 0.03, p.fabric);
    soft(m, a + b + 0.004, a + b + 0.004, 0.292, c - 0.004, c - 0.004, SOFA.seat + 0.01, 0.035, p.fabric);
    soft(m, a + b + 0.17, a + b + 0.005, 0.462, c - 0.006, a + b + 0.165, 0.84, 0.05, p.fabric); soft(m, a + b + 0.005, a + b + 0.17, 0.462, a + b + 0.165, c - 0.006, 0.84, 0.05, p.fabric);
    for (const [x, y] of [[a + 0.07, a + 0.07], [w / 2 - 0.07, a + 0.07], [w / 2 - 0.07, c - 0.09], [a + 0.07, w / 2 - 0.07], [c - 0.09, w / 2 - 0.07], [c - 0.07, c - 0.07]] as const) rod(m, [x, y, SOFA.foot + 0.01], [x, y, 0], 0.018, p.frame, 0.0135);
  });

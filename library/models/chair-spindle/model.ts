import { piece, soft, top, rod, legs, leaning } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'chair-spindle', name: 'Chair, spindle back', sv: 'Pinnstol', category: 'Dining', words: 'dining wooden stick kitchen chair pinnstol matstol köksstol trä', type: 'chair', plan: 'chair', paint: { frame: 'black' } },
  (m, p) => {
    top(m, 0, 0.02, 0.43, 0.41, 0.42, 0.45, 0.09, p.frame); legs(m, 0.15, 0.14, 0.425, 0.017, p.frame, 0.045, 0.011, 0.02);
    for (const s of [-1, 1]) rod(m, [s * 0.172, -0.135, 0.2], [s * 0.172, 0.175, 0.2], 0.009, p.frame, 0.009, 6); rod(m, [-0.17, 0.02, 0.2], [0.17, 0.02, 0.2], 0.009, p.frame, 0.009, 6);
    leaning(m, 11, -0.15, 0.44, (t) => { for (let i = 0; i < 7; i++) rod(t, [-0.15 + i * 0.05, -0.15, 0.43], [-0.18 + i * 0.06, -0.15, 0.85], 0.0075, p.frame, 0.006, 6); soft(t, -0.225, -0.162, 0.83, 0.225, -0.138, 0.89, 0.01, p.frame); });
  });

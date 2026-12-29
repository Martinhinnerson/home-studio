import { piece, soft, legs, leaning } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'armchair-wing', name: 'Wing chair', sv: 'Öronlappsfåtölj', category: 'Living', words: 'armchair high back reading fåtölj läsfåtölj hög rygg öronlapp', type: 'armchair', plan: 'armchair', paint: { fabric: 'plant', frame: 'walnut' } },
  (m, p) => {
    soft(m, -0.29, -0.26, 0.17, 0.29, 0.38, 0.31, 0.02, p.fabric); soft(m, -0.285, -0.23, 0.312, 0.285, 0.405, 0.45, 0.04, p.fabric);
    leaning(m, 10, -0.3, 0.17, (t) => { soft(t, -0.33, -0.37, 0.17, 0.33, -0.23, 1.06, 0.045, p.fabric); for (const s of [-1, 1]) soft(t, s > 0 ? 0.29 : -0.37, -0.36, 0.6, s > 0 ? 0.37 : -0.29, -0.06, 1.02, 0.035, p.fabric); });
    for (const s of [-1, 1]) soft(m, s > 0 ? 0.29 : -0.39, -0.32, 0.17, s > 0 ? 0.39 : -0.29, 0.37, 0.62, 0.04, p.fabric);
    legs(m, 0.31, 0.3, 0.18, 0.02, p.frame, 0.02, 0.013, 0.02);
  });

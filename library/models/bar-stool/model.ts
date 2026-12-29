import { piece, soft, top, rod, legs } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'bar-stool', name: 'Bar stool with back', sv: 'Barstol med rygg', category: 'Dining', words: 'counter high kitchen island stool barstol hög pall köksö', type: 'chair', plan: 'chair', paint: { frame: 'oak', metal: 'black' } },
  (m, p) => { top(m, 0, 0, 0.4, 0.38, 0.625, 0.65, 0.08, p.frame); legs(m, 0.14, 0.13, 0.627, 0.012, p.metal, 0.055, 0.01); for (const s of [-1, 1]) { rod(m, [-0.176, s * 0.166, 0.22], [0.176, s * 0.166, 0.22], 0.008, p.metal, 0.008, 6); rod(m, [s * 0.176, -0.166, 0.22], [s * 0.176, 0.166, 0.22], 0.008, p.metal, 0.008, 6); rod(m, [s * 0.14, -0.15, 0.63], [s * 0.15, -0.2, 0.86], 0.009, p.metal, 0.009, 6); } soft(m, -0.18, -0.205, 0.79, 0.18, -0.183, 0.88, 0.008, p.frame); });

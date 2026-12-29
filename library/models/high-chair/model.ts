import { piece, soft, top, rod } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'high-chair', name: 'High chair', sv: 'Barnstol, hög', category: 'Children', words: 'baby toddler feeding matstol bebis småbarn', type: 'chair', plan: 'chair', paint: { frame: 'oak' } },
  (m, p) => {
    for (const s of [-1, 1]) { rod(m, [s * 0.18, 0.12, 0.72], [s * 0.225, 0.24, 0], 0.016, p.frame, 0.016); rod(m, [s * 0.17, -0.14, 0.92], [s * 0.225, -0.24, 0], 0.016, p.frame, 0.016); soft(m, s * 0.185 - 0.014, -0.16, 0.69, s * 0.185 + 0.014, 0.16, 0.72, 0.006, p.frame); rod(m, [s * 0.215, -0.21, 0.16], [s * 0.215, 0.215, 0.16], 0.01, p.frame, 0.01, 6); }
    for (const [y, z, w] of [[-0.21, 0.2, 0.21], [0.21, 0.2, 0.21]] as const) rod(m, [-w, y, z], [w, y, z], 0.01, p.frame, 0.01, 6);
    top(m, 0, 0, 0.36, 0.33, 0.5, 0.522, 0.04, p.frame); rod(m, [-0.2, 0.17, 0.51], [0.2, 0.17, 0.51], 0.011, p.frame, 0.011, 6); rod(m, [-0.2, -0.165, 0.51], [0.2, -0.165, 0.51], 0.011, p.frame, 0.011, 6);
    for (const z of [0.66, 0.76, 0.86]) soft(m, -0.18, -0.165 + (z - 0.86) * -0.1, z, 0.18, -0.147 + (z - 0.86) * -0.1, z + 0.06, 0.005, p.frame);
    soft(m, -0.19, 0.17, 0.28, 0.19, 0.27, 0.3, 0.006, p.frame);
    top(m, 0, 0.23, 0.44, 0.24, 0.72, 0.742, 0.05, p.frame);
  });

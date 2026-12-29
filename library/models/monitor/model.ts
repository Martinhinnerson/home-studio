import { piece, soft, top } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'monitor', name: 'Computer screen and keyboard', sv: 'Bildskärm och tangentbord', category: 'Office', words: 'monitor display pc mouse dator skärm mus', type: 'box', plan: 'screen', z: 0.74, paint: { dark: 'black', glass: 'screen', metal: 'steel' } },
  (m, p) => { top(m, 0, -0.12, 0.24, 0.18, 0, 0.01, 0.02, p.metal); m.box(-0.025, -0.165, 0.025, -0.15, 0.01, 0.34, p.metal); soft(m, -0.31, -0.15, 0.13, 0.31, -0.115, 0.49, 0.008, p.dark); m.box(-0.3, -0.115, 0.3, -0.113, 0.145, 0.48, p.glass); soft(m, -0.17, 0.08, 0, 0.27, 0.21, 0.018, 0.006, p.dark); for (let j = 0; j < 4; j++) m.box(-0.158, 0.09 + j * 0.028, 0.258, 0.112 + j * 0.028, 0.018, 0.021, p.metal); soft(m, -0.27, 0.095, 0, -0.21, 0.2, 0.032, 0.015, p.dark); });

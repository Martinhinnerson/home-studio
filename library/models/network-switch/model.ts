import { piece, soft } from '../../../tools/library/parts.ts';

// A network switch one unit high (about 44 x 20 x 4.4 cm): a row of ports with a light over each.
export const { meta, defaults, build } = piece({
  id: 'network-switch', name: 'Network switch', sv: 'Nätverksswitch', category: 'Tech', words: 'switch network ethernet lan ports nätverk nätverksväxel portar', type: 'box', plan: 'switchbox', z: 0.75,
  paint: { frame: '#4a4e55', dark: '#111215', soft: '#3ddc84' } },
  (m, p) => {
    soft(m, -0.22, -0.1, 0, 0.22, 0.097, 0.044, 0.004, p.frame);
    for (let i = 0; i < 12; i++) { const x = -0.19 + i * 0.03; m.box(x, 0.097, x + 0.022, 0.099, 0.008, 0.028, p.dark); m.box(x + 0.007, 0.097, x + 0.015, 0.099, 0.033, 0.038, p.soft); }
  });

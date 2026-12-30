import { piece, soft } from '../../../tools/library/parts.ts';

// A wall inverter of the usual size for a house (about 45 x 18 x 55 cm): cooling fins on top, a small display and a
// status light on the front, cable glands underneath.
export const { meta, defaults, build } = piece({
  id: 'solar-inverter', name: 'Solar inverter', sv: 'Växelriktare', category: 'Tech', words: 'inverter solar panels pv energy växelriktare solceller solel', type: 'box', plan: 'inverter', z: 1.1, keep: true,
  paint: { frame: '#c9ccd1', dark: '#2b2e33', gauge: '#3ddc84' } },
  (m, p) => {
    soft(m, -0.225, -0.09, 0.04, 0.225, 0.087, 0.5, 0.022, p.frame);
    for (let i = 0; i < 11; i++) { const x = -0.19 + i * 0.037; m.box(x, -0.08, x + 0.012, 0.05, 0.5, 0.55, p.frame); }
    m.box(-0.09, 0.087, 0.09, 0.089, 0.3, 0.4, p.dark);
    m.box(-0.06, 0.087, 0.06, 0.09, 0.23, 0.25, p.gauge);
    for (const x of [-0.14, -0.07, 0.07, 0.14]) m.cyl(x, 0, 0.018, 0, 0.04, p.dark, 8);
  });

import { piece, soft } from '../../../tools/library/parts.ts';

// A home battery of the usual wall size (about 75 x 15 x 110 cm), with the bar that shows its charge down the front.
export const { meta, defaults, build } = piece({
  id: 'home-battery', name: 'Home battery', sv: 'Hembatteri', category: 'Tech', words: 'battery storage solar energy wall batteri energilager solel', type: 'box', plan: 'battery', z: 0.3, keep: true,
  paint: { frame: 'white', dark: '#2b2e33', gauge: '#3ddc84' } },
  (m, p) => {
    soft(m, -0.375, -0.075, 0, 0.375, 0.071, 1.1, 0.025, p.frame);
    soft(m, -0.035, 0.071, 0.18, 0.035, 0.073, 0.92, 0.004, p.dark);   // the slot the bar stands in
    m.box(-0.02, 0.073, 0.02, 0.075, 0.195, 0.905, p.gauge);
    for (const z of [0.05, 0.075]) m.box(-0.3, 0.071, 0.3, 0.073, z, z + 0.01, p.dark);   // air slots
  });

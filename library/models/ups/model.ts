import { piece, soft } from '../../../tools/library/parts.ts';

// A desk-side UPS (about 15 x 38 x 22 cm): the bar on its front shows the charge.
export const { meta, defaults, build } = piece({
  id: 'ups', name: 'UPS (backup power)', sv: 'UPS (reservkraft)', category: 'Tech', words: 'ups backup power battery uninterruptible reservkraft avbrottsfri strömförsörjning batteri', type: 'box', plan: 'battery', z: 0, keep: true,
  paint: { frame: '#2b2e33', dark: '#121316', metal: '#8e9298', gauge: '#3ddc84' } },
  (m, p) => {
    soft(m, -0.075, -0.19, 0, 0.075, 0.186, 0.22, 0.016, p.frame);
    soft(m, -0.05, 0.186, 0.12, 0.012, 0.188, 0.19, 0.001, p.dark);                   // display
    soft(m, 0.028, 0.186, 0.035, 0.05, 0.188, 0.19, 0.001, p.dark);
    m.box(0.033, 0.188, 0.045, 0.19, 0.04, 0.185, p.gauge);
    for (const z of [0.045, 0.065, 0.085]) m.box(-0.05, 0.186, 0.012, 0.188, z, z + 0.008, p.metal);
  });

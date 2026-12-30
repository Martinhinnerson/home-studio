import { piece, rod, soft } from '../../../tools/library/parts.ts';

// A desktop 3D printer of the usual size (about 45 x 45 x 48 cm): base, two uprights with the beam and print head
// between them, the heated bed and a spool.
export const { meta, defaults, build } = piece({
  id: 'printer-3d', name: '3D printer', sv: '3D-skrivare', category: 'Tech', words: 'printer print maker workshop desk skrivare 3d utskrift verkstad', type: 'box', plan: 'printer', z: 0.74, keep: true,
  paint: { frame: '#3a3d42', metal: '#b9bcc1', bed: '#24262a', gauge: '#e0792b' } },
  (m, p) => {
    soft(m, -0.21, -0.2, 0, 0.21, 0.2, 0.08, 0.012, p.frame);
    for (const x of [-0.2, 0.17]) soft(m, x, -0.1, 0.08, x + 0.03, -0.06, 0.44, 0.004, p.frame);
    soft(m, -0.2, -0.1, 0.44, 0.2, -0.06, 0.48, 0.006, p.frame);
    soft(m, -0.17, -0.09, 0.26, 0.17, -0.07, 0.29, 0.003, p.metal);                   // the beam
    soft(m, -0.04, -0.075, 0.235, 0.03, -0.02, 0.32, 0.008, p.frame);                 // the print head
    m.cyl(-0.005, -0.048, 0.006, 0.215, 0.235, p.metal, 8);
    soft(m, -0.15, -0.14, 0.08, 0.15, 0.17, 0.11, 0.004, p.metal);
    m.box(-0.145, -0.135, 0.145, 0.165, 0.11, 0.115, p.bed);
    m.box(-0.04, -0.01, 0.04, 0.07, 0.115, 0.165, p.gauge);                           // the thing being made
    rod(m, [0.2, -0.08, 0.34], [0.225, -0.08, 0.34], 0.085, p.gauge, 0.085, 16);      // the spool
  });

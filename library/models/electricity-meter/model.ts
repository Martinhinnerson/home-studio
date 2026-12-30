import { piece, soft } from '../../../tools/library/parts.ts';

// An electricity meter of the usual size (about 18 x 9 x 27 cm): a display, a pulse light and the cover over the cables.
export const { meta, defaults, build } = piece({
  id: 'electricity-meter', name: 'Electricity meter', sv: 'Elmätare', category: 'Tech', words: 'meter energy power grid elmätare mätare el', type: 'box', plan: 'meter', z: 1.3,
  paint: { frame: '#e4e2dc', dark: '#2b2e33', metal: '#9a9da2' } },
  (m, p) => {
    soft(m, -0.09, -0.045, 0.08, 0.09, 0.04, 0.27, 0.012, p.frame);
    soft(m, -0.09, -0.045, 0, 0.09, 0.028, 0.08, 0.008, p.metal);
    m.box(-0.065, 0.04, 0.065, 0.043, 0.165, 0.23, p.dark);
    m.box(0.035, 0.04, 0.05, 0.045, 0.115, 0.13, p.dark);
    m.box(-0.065, 0.04, 0.005, 0.042, 0.115, 0.125, p.metal);
  });

import { piece, rod } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'trolley', name: 'Trolley, three shelves', sv: 'Rullvagn med tre hyllor', category: 'Kitchen', words: 'cart kitchen wheels storage serveringsvagn kökskärra förvaring', type: 'box', plan: 'shelves', paint: { frame: 'black', dark: 'black' } },
  (m, p) => {
    for (const x of [-0.2, 0.2]) { rod(m, [x, -0.15, 0.09], [x, -0.15, 0.78], 0.009, p.frame, 0.009, 6); rod(m, [x, 0.15, 0.09], [x, 0.15, 0.78], 0.009, p.frame, 0.009, 6); rod(m, [x, -0.158, 0.78], [x, 0.158, 0.78], 0.009, p.frame, 0.009, 6); }
    for (const z of [0.12, 0.4, 0.66]) {
      m.box(-0.19, -0.165, 0.19, 0.165, z, z + 0.008, p.frame);
      for (const s of [-1, 1]) { m.box(-0.19, s > 0 ? 0.159 : -0.165, 0.19, s > 0 ? 0.165 : -0.159, z + 0.008, z + 0.08, p.frame); m.box(s > 0 ? 0.184 : -0.19, -0.159, s > 0 ? 0.19 : -0.184, 0.159, z + 0.008, z + 0.08, p.frame); }
    }
    for (const x of [-0.2, 0.2]) for (const y of [-0.15, 0.15]) { m.hcyl(x, y, 0.035, 0.035, 0.022, p.dark, 'x', 12); m.cyl(x, y, 0.013, 0.06, 0.09, p.frame, 6); }
  });

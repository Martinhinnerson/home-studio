import { piece, turned, disc, rod, leaning, tilted } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'lamp-reading', name: 'Floor lamp, reading', sv: 'Läslampa, golv', category: 'Lamps', words: 'standing adjustable lamp armchair läslampa golvlampa', type: 'box', plan: 'lamp', lamp: true, light: [[0, 0.127, 1.301]], paint: { metal: 'black', lamp: '#fff1d0' } },
  (m, p) => { disc(m, 0, -0.09, 0.13, 0, 0.02, p.metal, 22, 0.004); m.cyl(0, -0.09, 0.009, 0.02, 1.3, p.metal, 8); m.ball(0, -0.09, 1.3, 0.016, p.metal, 1, 5, 8); rod(m, [0, -0.09, 1.3], [0, 0.18, 1.42], 0.007, p.metal, 0.007, 6); tilted(m, 0, 0, 0, (o) => leaning(o, -28, 0.18, 1.41, (t) => { turned(t, 0, 0.18, [[0.075, 1.27], [0.055, 1.37], [0.025, 1.42]], p.metal, 18, 1, 1, [false, true]); turned(t, 0, 0.18, [[0.066, 1.285], [0.066, 1.288]], p.lamp, 18); })); });

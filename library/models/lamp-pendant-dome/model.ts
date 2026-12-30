import { piece, turned, disc } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'lamp-pendant-dome', name: 'Pendant lamp, dome', sv: 'Taklampa, kupa', category: 'Lamps', words: 'hanging ceiling lamp kitchen island dining taklampa pendel kökslampa matbord', type: 'box', plan: 'lamp', lamp: true, light: [[0, 0, 0.1]], z: 1.5, paint: { metal: 'black', soft: 'white', lamp: '#fff1d0' } },
  (m, p) => { turned(m, 0, 0, [[0.2, 0], [0.195, 0.07], [0.15, 0.16], [0.08, 0.215], [0.025, 0.235]], p.metal, 26, 1, 1, [false, true]); turned(m, 0, 0, [[0.021, 0.23], [0.075, 0.21], [0.145, 0.155], [0.19, 0.068], [0.196, 0.001]], p.soft, 26, 1, 1, [false, false]); m.ball(0, 0, 0.1, 0.045, p.lamp, 1, 6, 12); m.cyl(0, 0, 0.018, 0.13, 0.27, p.metal, 10); m.cyl(0, 0, 0.003, 0.27, 0.98, p.metal, 6); disc(m, 0, 0, 0.05, 0.975, 1, p.metal, 16); });

import { piece, turned } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'lamp-table-shade', name: 'Table lamp with shade', sv: 'Bordslampa med skärm', category: 'Lamps', words: 'bedside lamp sideboard bordslampa sänglampa fönsterlampa', type: 'box', plan: 'lamp', lamp: true, z: 0.75, paint: { soft: 'plant', metal: 'brass', lamp: '#fff1d0' } },
  (m, p) => { turned(m, 0, 0, [[0.05, 0], [0.06, 0.01], [0.085, 0.09], [0.075, 0.16], [0.03, 0.22], [0.022, 0.24]], p.soft, 18); m.cyl(0, 0, 0.007, 0.24, 0.35, p.metal, 8); turned(m, 0, 0, [[0.15, 0.25], [0.11, 0.44], [0.106, 0.44], [0.146, 0.25]], p.lamp, 24, 1, 1, [false, false]); turned(m, 0, 0, [[0.127, 0.34], [0.127, 0.343]], p.lamp, 24); });

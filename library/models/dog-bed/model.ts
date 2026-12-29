import { piece, turned } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'dog-bed', name: 'Dog bed', sv: 'Hundbädd', category: 'Hobby', words: 'pet basket sleep hund bädd korg husdjur', type: 'box', plan: 'round', paint: { fabric: 'grey', soft: 'fabric_light' } },
  (m, p) => { turned(m, 0, 0, [[0.4, 0], [0.45, 0.04], [0.45, 0.14], [0.4, 0.2], [0.34, 0.19], [0.32, 0.1]], p.fabric, 24, 1, 0.78); turned(m, 0, 0, [[0.33, 0.06], [0.33, 0.09], [0.28, 0.115], [0.05, 0.125]], p.soft, 24, 1, 0.78); });

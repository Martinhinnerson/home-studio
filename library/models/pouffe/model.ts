import { piece, turned } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'pouffe', name: 'Pouffe, round', sv: 'Sittpuff, rund', category: 'Living', words: 'ottoman pouf knitted puff pall stickad', type: 'armchair', plan: 'round', paint: { fabric: 'fabric_warm' } },
  (m, p) => turned(m, 0, 0, [[0.17, 0], [0.24, 0.05], [0.265, 0.13], [0.265, 0.25], [0.235, 0.34], [0.15, 0.385], [0.03, 0.395]], p.fabric, 18));

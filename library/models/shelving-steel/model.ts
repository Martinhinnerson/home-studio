import { piece } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'shelving-steel', name: 'Shelving, steel', sv: 'Lagerhylla i stål', category: 'Storage', words: 'garage storage rack cellar workshop förrådshylla plåthylla garage källare', type: 'bookcase', plan: 'shelves', paint: { metal: 'grey', frame: 'oak' } },
  (m, p) => { for (const x of [-0.435, 0.435]) for (const y of [-0.21, 0.21]) { m.box(x - 0.015, y - 0.015, x + 0.015, y + 0.015, 0, 1.8, p.metal); } for (const z of [0.12, 0.54, 0.96, 1.38, 1.74]) { for (const y of [-0.21, 0.21]) m.box(-0.42, y - 0.012, 0.42, y + 0.012, z, z + 0.04, p.metal); for (const x of [-0.435, 0.435]) m.box(x - 0.012, -0.195, x + 0.012, 0.195, z, z + 0.04, p.metal); m.box(-0.42, -0.195, 0.42, 0.195, z + 0.028, z + 0.0405, p.frame); } });

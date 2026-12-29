import { piece, turned } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'laundry-basket', name: 'Laundry basket', sv: 'Tvättkorg', category: 'Laundry', words: 'hamper washing clothes bin tvätt korg', type: 'box', plan: 'round', paint: { fabric: 'fabric_light', frame: 'oak' } },
  (m, p) => { turned(m, 0, 0, [[0.18, 0], [0.195, 0.015], [0.215, 0.5], [0.22, 0.52]], p.fabric, 20); turned(m, 0, 0, [[0.224, 0.521], [0.228, 0.527], [0.228, 0.545], [0.21, 0.556]], p.frame, 20); m.cyl(0, 0, 0.02, 0.556, 0.58, p.frame, 10); for (const z of [0.13, 0.26, 0.39]) turned(m, 0, 0, [[0.193 + z * 0.04, z - 0.008], [0.2 + z * 0.04, z], [0.193 + z * 0.04, z + 0.008]], p.fabric_dark, 20, 1, 1, [false, false]); });

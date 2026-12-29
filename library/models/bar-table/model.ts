import { piece, turned, disc } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'bar-table', name: 'Bar table, high', sv: 'Barbord, högt', category: 'Dining', words: 'standing tall cafe table ståbord cafébord högt', type: 'round_table', plan: 'round_table', paint: { frame: 'white', metal: 'steel' } },
  (m, p) => { disc(m, 0, 0, 0.35, 1.022, 1.05, p.frame, 32); m.cyl(0, 0, 0.03, 0.02, 1.01, p.metal, 14); turned(m, 0, 0, [[0.22, 0], [0.225, 0.006], [0.215, 0.016], [0.04, 0.035]], p.metal, 28); m.cyl(0, 0, 0.12, 1.008, 1.022, p.metal, 14); });

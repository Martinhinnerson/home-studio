import { piece, soft, disc, put } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'dining-table-round', name: 'Dining table, round', sv: 'Matbord, runt', category: 'Dining', words: 'pedestal kitchen table four 120 köksbord pelarbord rund fyra', type: 'round_table', plan: 'round_table', paint: { frame: 'white' } },
  (m, p) => { disc(m, 0, 0, 0.6, 0.712, 0.74, p.frame, 36, 0.006); m.cyl(0, 0, 0.05, 0.07, 0.69, p.frame, 16); for (const r of [0, 90]) { put(m, 0, 0, 0, r, (t) => soft(t, -0.36, -0.035, r ? 0 : 0.001, 0.36, 0.035, r ? 0.07 : 0.069, 0.01, p.frame)); put(m, 0, 0, 0, r, (t) => t.box(-0.3, -0.025, 0.3, 0.025, r ? 0.67 : 0.671, 0.712, p.frame)); } });

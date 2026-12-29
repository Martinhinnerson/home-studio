import { piece, disc, legs, put } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'coffee-table-round', name: 'Coffee table, round', sv: 'Soffbord, runt', category: 'Living', words: 'low table lounge soffbord rund vardagsrum', type: 'round_table', plan: 'round_table', paint: { frame: 'walnut' } },
  (m, p) => { disc(m, 0, 0, 0.45, 0.4, 0.428, p.frame, 32, 0.006); legs(m, 0.21, 0.21, 0.4, 0.022, p.frame, 0.06, 0.014); for (const a of [45, -45]) put(m, 0, 0, a > 0 ? 0.352 : 0.376, a, (t) => t.box(-0.32, -0.018, 0.32, 0.018, 0, 0.024, p.frame)); });

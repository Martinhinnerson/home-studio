import { piece, top, posts } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'coffee-table', name: 'Coffee table with shelf', sv: 'Soffbord med hylla', category: 'Living', words: 'low table lounge soffbord trä vardagsrum', type: 'table', plan: 'table', paint: { frame: 'oak' } },
  (m, p) => { top(m, 0, 0, 1.18, 0.6, 0.415, 0.45, 0.03, p.frame); posts(m, 0.53, 0.24, 0, 0.415, 0.045, p.frame); m.box(-0.5075, -0.22, 0.5075, 0.22, 0.15, 0.168, p.frame); for (const s of [-1, 1]) m.box(-0.5075, s * 0.24 - 0.01, 0.5075, s * 0.24 + 0.01, 0.35, 0.415, p.frame); for (const s of [-1, 1]) { m.box(s * 0.53 - 0.01, -0.2175, s * 0.53 + 0.01, 0.2175, 0.35, 0.415, p.frame); m.box(s * 0.53 - 0.01, -0.2175, s * 0.53 + 0.01, 0.2175, 0.14, 0.15, p.frame); } });

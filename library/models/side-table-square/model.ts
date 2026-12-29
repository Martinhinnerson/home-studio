import { piece, soft, posts } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'side-table-square', name: 'Side table, square', sv: 'Sidobord, kvadratiskt', category: 'Living', words: 'simple end table lamp small avlastningsbord soffbord litet fyrkantigt', type: 'table', plan: 'table', paint: { frame: 'white' } },
  (m, p) => { soft(m, -0.275, -0.275, 0.4, 0.275, 0.275, 0.45, 0.004, p.frame); posts(m, 0.249, 0.249, 0, 0.4, 0.05, p.frame); });

import { piece, soft, posts } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'garden-table', name: 'Garden table', sv: 'Trädgårdsbord', category: 'Garden', words: 'outdoor patio dining table terrace utebord uteplats altan matbord', type: 'table', plan: 'table', paint: { frame: 'timber' } },
  (m, p) => { for (let i = 0; i < 9; i++) soft(m, -0.9, -0.45 + i * 0.1005, 0.715, 0.9, -0.45 + i * 0.1005 + 0.094, 0.74, 0.003, p.frame); posts(m, 0.81, 0.37, 0, 0.7, 0.06, p.frame); for (const s of [-1, 1]) { m.box(-0.78, s * 0.37 - 0.012, 0.78, s * 0.37 + 0.012, 0.62, 0.716, p.frame); m.box(s * 0.81 - 0.03, -0.42, s * 0.81 + 0.03, 0.42, 0.7, 0.716, p.frame); } });

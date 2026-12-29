import { piece, disc, rod } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'nest-tables', name: 'Nest of two tables', sv: 'Satsbord, två', category: 'Living', words: 'side coffee tables nesting set satsbord soffbord sidobord', type: 'table', plan: 'model', paint: { frame: 'oak', metal: 'black' } },
  (m, p) => { for (const [x, y, r, h] of [[-0.12, -0.05, 0.32, 0.5], [0.24, 0.12, 0.23, 0.38]] as const) { disc(m, x, y, r, h - 0.022, h, p.frame, 28); for (let i = 0; i < 3; i++) { const a = ((i * 120 + 90 + (r < 0.3 ? 60 : 0)) * Math.PI) / 180, q = r * 0.78; rod(m, [x + Math.cos(a) * q, y + Math.sin(a) * q, h - 0.02], [x + Math.cos(a) * q, y + Math.sin(a) * q, 0], 0.009, p.metal, 0.009, 6); } } });

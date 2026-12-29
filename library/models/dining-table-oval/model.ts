import { piece, plate, legs, type V2 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'dining-table-oval', name: 'Dining table, oval', sv: 'Matbord, ovalt', category: 'Dining', words: 'kitchen table 200 six eight köksbord oval', type: 'table', plan: 'oval', paint: { frame: 'oak' } },
  (m, p) => { plate(m, Array.from({ length: 36 }, (_, i): V2 => { const a = (i / 36) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); return [Math.sign(c) * Math.abs(c) ** 0.8 * 1, Math.sign(s) * Math.abs(s) ** 0.8 * 0.5]; }), 0.71, 0.74, p.frame, 0.008); legs(m, 0.6, 0.24, 0.712, 0.034, p.frame, 0.08, 0.02); for (const s of [-1, 1]) { m.box(-0.59, s * 0.235 - 0.011, 0.59, s * 0.235 + 0.011, 0.64, 0.712, p.frame); m.box(s * 0.59 - 0.011, -0.224, s * 0.59 + 0.011, 0.224, 0.64, 0.712, p.frame); } });

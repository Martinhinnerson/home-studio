import { piece, soft, rod } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'swing-set', name: 'Swing set', sv: 'Gungställning', category: 'Garden', words: 'playground children two swings gunga lekplats barn', type: 'box', plan: 'swing', paint: { frame: 'timber', fabric: 'black', metal: 'steel' } },
  (m, p) => { const X = 1.35, H = 2.1; for (const s of [-1, 1]) { for (const y of [-1, 1]) rod(m, [s * X, y * 0.05, H + 0.04], [s * (X + 0.15), y * 0.85, 0.02], 0.045, p.frame, 0.045, 8); rod(m, [s * (X + 0.075), -0.43, 1.06], [s * (X + 0.075), 0.43, 1.06], 0.035, p.frame, 0.035, 8); } rod(m, [-X - 0.12, 0, H], [X + 0.12, 0, H], 0.05, p.frame, 0.05, 10); for (const c of [-0.6, 0.6]) { soft(m, c - 0.23, -0.08, 0.42, c + 0.23, 0.08, 0.45, 0.01, p.fabric); for (const s of [-1, 1]) { rod(m, [c + s * 0.2, 0, 0.44], [c + s * 0.2, 0, H], 0.007, p.metal, 0.007, 5); } } });

import { piece, soft, leaning } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'sun-lounger', name: 'Sun lounger', sv: 'Solstol', category: 'Garden', words: 'deck chair sunbed pool solsäng vilstol däck altan', type: 'bed', plan: 'lounger', paint: { frame: 'timber', fabric: 'fabric_light' } },
  (m, p) => {
    for (const s of [-1, 1]) { m.box(s * 0.31 - 0.015, -0.95, s * 0.31 + 0.015, 0.95, 0.24, 0.31, p.frame); for (const y of [-0.7, 0.75]) m.box(s * 0.31 - 0.03 + s * 0.045, y - 0.025, s * 0.31 + 0.03 - (s < 0 ? 0.045 : -0.045), y + 0.025, 0, 0.3, p.frame); }
    for (let i = 0; i < 13; i++) m.box(-0.295, -0.32 + i * 0.098, 0.295, -0.25 + i * 0.098, 0.29, 0.31, p.frame); soft(m, -0.29, -0.3, 0.312, 0.29, 0.94, 0.37, 0.022, p.fabric);
    leaning(m, 52, -0.32, 0.32, (t) => { for (let i = 0; i < 5; i++) t.box(-0.29, -0.325, 0.29, -0.305, 0.33 + i * 0.13, 0.42 + i * 0.13, p.frame); for (const s of [-1, 1]) t.box(s * 0.27 - 0.012, -0.345, s * 0.27 + 0.012, -0.325, 0.31, 0.96, p.frame); soft(t, -0.285, -0.304, 0.335, 0.285, -0.25, 0.95, 0.022, p.fabric); });
  });

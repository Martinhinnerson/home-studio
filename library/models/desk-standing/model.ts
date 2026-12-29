import { piece, soft, top } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'desk-standing', name: 'Desk, sit and stand', sv: 'Skrivbord, höj- och sänkbart', category: 'Office', words: 'height adjustable standing work table ståbord arbetsbord elbord', type: 'desk', plan: 'table', paint: { frame: 'white', metal: 'black' } },
  (m, p) => { top(m, 0, 0, 1.6, 0.8, 0.715, 0.74, 0.02, p.frame); for (const s of [-1, 1]) { soft(m, s * 0.6 - 0.035, -0.36, 0, s * 0.6 + 0.035, 0.36, 0.035, 0.008, p.metal); m.box(s * 0.6 - 0.035, -0.045, s * 0.6 + 0.035, 0.045, 0.035, 0.5, p.metal); m.box(s * 0.6 - 0.027, -0.037, s * 0.6 + 0.027, 0.037, 0.5, 0.685, p.metal); m.box(s * 0.6 - 0.03, -0.33, s * 0.6 + 0.03, 0.33, 0.685, 0.715, p.metal); } m.box(-0.57, -0.03, 0.57, 0.03, 0.665, 0.705, p.metal); m.box(0.3, 0.34, 0.42, 0.39, 0.695, 0.715, p.metal); });

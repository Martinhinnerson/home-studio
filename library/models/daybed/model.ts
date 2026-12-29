import { piece, soft, leaning, grip } from '../../../tools/library/parts.ts';
import { bedding } from '../../../tools/library/seats.ts';

export const { meta, defaults, build } = piece({
  id: 'daybed', name: 'Daybed with drawers', sv: 'Dagbädd med lådor', category: 'Bedroom', words: 'guest bed sofa bed gästsäng bäddsoffa utdragssäng', type: 'bed', plan: 'model', paint: { frame: 'white', soft: 'bedding', fabric: 'fabric', metal: 'steel' } },
  (m, p) => {
    const w = 2.08, d = 0.92, T = 0.03;
    soft(m, -w / 2, -d / 2, 0, w / 2, -d / 2 + T, 0.84, 0.006, p.frame); for (const s of [-1, 1]) soft(m, s > 0 ? w / 2 - T : -w / 2, -d / 2 + T, 0, s > 0 ? w / 2 : -w / 2 + T, d / 2, 0.84, 0.006, p.frame);
    m.box(-w / 2 + T, -d / 2 + T, w / 2 - T, d / 2 - 0.03, 0.02, 0.3, p.frame);
    for (const s of [0, 1]) { const x = -w / 2 + T + 0.003 + s * 1.01; soft(m, x, d / 2 - 0.028, 0.025, x + 1.004, d / 2 - 0.004, 0.292, 0.003, p.frame); for (const k of [-0.25, 0.25]) grip(m, 'knob', x + 0.5 + k, d / 2 - 0.004, 0.16, p.metal); }
    soft(m, -1, -d / 2 + T + 0.004, 0.302, 1, d / 2 - 0.01, 0.46, 0.03, p.soft); soft(m, -1.004, -d / 2 + T + 0.002, 0.4, 1.004, d / 2, 0.485, 0.03, p.fabric);
    for (const [x, r] of [[-0.66, 0], [0, 0], [0.66, 0]] as const) leaning(m, 14, -0.25, 0.49, (t) => { soft(t, x - 0.3 + r, -0.29, 0.49, x + 0.3, -0.17, 0.88, 0.055, x ? p.soft : p.fabric); });
  });

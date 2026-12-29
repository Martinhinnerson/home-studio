import { piece, soft } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'kitchen-settle', name: 'Kitchen settle', sv: 'Kökssoffa', category: 'Dining', words: 'bench high back storage farmhouse pinnsoffa kökssoffa allmoge bänk', type: 'sofa', plan: 'model', paint: { frame: 'white', fabric: 'fabric' } },
  (m, p) => {
    const w = 1.8, d = 0.58, y = d / 2; m.box(-w / 2 + 0.03, -y + 0.03, w / 2 - 0.03, y - 0.015, 0.08, 0.4, p.frame); soft(m, -w / 2 + 0.03, -y + 0.03, 0.4, w / 2 - 0.03, y, 0.425, 0.005, p.frame); soft(m, -w / 2 + 0.045, -y + 0.05, 0.427, w / 2 - 0.045, y - 0.01, 0.48, 0.02, p.fabric);
    for (const s of [-1, 1]) { const a = s > 0 ? w / 2 - 0.03 : -w / 2; m.box(a, -y, a + 0.03, y - 0.02, 0, 0.62, p.frame); soft(m, a - 0.012, -y, 0.62, a + 0.042, y, 0.65, 0.008, p.frame); }
    for (let i = 0; i <= 14; i++) { const x = -w / 2 + 0.06 + (i * (w - 0.12)) / 14; m.box(x - 0.011, -y + 0.004, x + 0.011, -y + 0.026, 0.4, 0.89, p.frame); } soft(m, -w / 2 - 0.0, -y, 0.89, w / 2, -y + 0.035, 0.97, 0.008, p.frame);
    for (const s of [-1, 1]) { const a = s > 0 ? w / 2 - 0.03 : -w / 2; m.box(a, -y + 0.001, a + 0.03, -y + 0.034, 0.65, 0.89, p.frame); }
  });

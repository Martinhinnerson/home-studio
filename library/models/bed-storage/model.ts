import { piece, soft } from '../../../tools/library/parts.ts';
import { bedding, bedFrame } from '../../../tools/library/seats.ts';

export const { meta, defaults, build } = piece({
  id: 'bed-storage', name: 'Bed with drawers, 160 cm', sv: 'Säng med lådor, 160 cm', category: 'Bedroom', words: 'double storage bed dubbelsäng förvaring låda 160', type: 'bed', plan: 'bed', paint: { frame: 'white', soft: 'bedding', fabric: 'fabric_light', metal: 'steel' } },
  (m, p) => {
    bedFrame(m, p, 1.6, 2, 0.95, 0.38, 0.38, 0.33); bedding(m, p, -0.795, -0.995, 0.795, 0.985, 0.33);
    m.box(-0.815, -0.9995, 0.815, 0.9995, 0.03, 0.309, p.frame);
    for (const s of [-1, 1]) for (const k of [0, 1]) { const y = -0.995 + k; soft(m, s > 0 ? 0.817 : -0.838, y, 0.035, s > 0 ? 0.838 : -0.817, y + 0.99, 0.325, 0.003, p.frame); for (const q of [-0.25, 0.25]) m.hcyl(s * 0.849, y + 0.495 + q, 0.2, 0.013, 0.022, p.metal, 'x', 8); }
  });

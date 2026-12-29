import { piece, pot, tube, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'plant-palm', name: 'Palm in a pot', sv: 'Palm i kruka', category: 'Decor', words: 'houseplant green indoor tree krukväxt grön kentia', type: 'plant', plan: 'plant', paint: { plant: 'plant', soft: 'grey', dark: 'soil' } },
  (m, p) => {
    pot(m, 0, 0, 0.18, 0.32, p.soft, p.dark);
    for (let i = 0; i < 9; i++) { const a = i * 40 + (i % 2) * 14, c = Math.cos((a * Math.PI) / 180), s = Math.sin((a * Math.PI) / 180), R = 0.55 + (i % 3) * 0.05, H = 1.75 - (i % 3) * 0.28;
      const at = (t: number): V3 => [c * (0.03 + R * t ** 1.8), s * (0.03 + R * t ** 1.8), 0.28 + (H - 0.28) * (1 - (1 - t) ** 1.7) - 0.24 * Math.max(0, t - 0.6) * t * 2.2]; tube(m, [0, 0.35, 0.65, 1].map(at), [0.009, 0.007, 0.005, 0.003], p.plant, 4);
      for (let k = 0; k < 7; k++) { const t = 0.45 + k * 0.085, b = at(t), l = 0.26 * Math.sin(Math.PI * (0.25 + (k / 7) * 0.7)); for (const q of [-1, 1]) { const dx = c * 0.55 - q * s * 0.83, dy = s * 0.55 + q * c * 0.83, tip: V3 = [b[0] + dx * l, b[1] + dy * l, b[2] - l * 0.35], w = 0.018; const A: V3 = [b[0] - c * w, b[1] - s * w, b[2]], B: V3 = [b[0] + c * w, b[1] + s * w, b[2] + 0.004]; m.face(q > 0 ? [A, B, tip] : [B, A, tip], p.plant); } } }
  });

import { piece, leaf, pot, tube, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'plant-tree', name: 'Indoor tree', sv: 'Inomhusträd', category: 'Decor', words: 'houseplant ficus fig olive green krukväxt fikus grön krukträd', type: 'plant', plan: 'plant', paint: { plant: 'plant', frame: 'trunk', soft: 'white', dark: 'soil' } },
  (m, p) => {
    pot(m, 0, 0, 0.19, 0.34, p.soft, p.dark); tube(m, [[0, 0, 0.29], [0.02, 0.01, 0.6], [-0.01, 0, 0.9], [0.01, 0, 1.2], [0, 0, 1.64]], [0.02, 0.017, 0.015, 0.012, 0.004], p.frame, 7);
    for (const [a, r, z] of [[20, 0.2, 1.4], [140, 0.22, 1.35], [260, 0.2, 1.45]] as const) tube(m, [[0, 0, 1.0], [Math.cos(a / 57.3) * r * 0.5, Math.sin(a / 57.3) * r * 0.5, 1.2], [Math.cos(a / 57.3) * r, Math.sin(a / 57.3) * r, z]], [0.01, 0.008, 0.005], p.frame, 5);
    for (let i = 0; i < 64; i++) { const u = (i + 0.5) / 64, a = i * 137.5, z = 1.4 + 0.36 * (1 - 2 * u), r = 0.3 * Math.sqrt(1 - (1 - 2 * u) ** 2) * (0.75 + (i % 3) * 0.12), c = Math.cos(a / 57.2958), s = Math.sin(a / 57.2958); const b: V3 = [c * r * 0.7, s * r * 0.7, z], q = Math.max(1.02, Math.min(1.6, z - 0.1)); m.face([[0, 0, q], [0, 0, q + 0.012], b], p.frame); m.face([[0, 0, q + 0.012], [0, 0, q], b], p.frame); leaf(m, ...b, a + (i % 5) * 12, 0.2, 0.07 - (i % 4) * 0.035, 0.12, p.plant, 0.3, 2); }
  });

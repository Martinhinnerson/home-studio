import { piece, pot, tube, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'plant-large-leaf', name: 'Plant, large split leaves', sv: 'Växt, stora flikiga blad', category: 'Decor', words: 'houseplant pot green krukväxt monstera grön', type: 'plant', plan: 'plant', paint: { plant: 'plant', soft: 'fabric_light', dark: 'soil' } },
  (m, p) => {
    pot(m, 0, 0, 0.17, 0.3, p.soft, p.dark);
    for (let i = 0; i < 11; i++) { const a = i * 137.5, r = 0.1 + (i % 4) * 0.045, h = 0.95 - i * 0.045 + (i % 3) * 0.08, c = Math.cos((a * Math.PI) / 180), s = Math.sin((a * Math.PI) / 180), e: V3 = [c * r * 1.7, s * r * 1.7, h];
      tube(m, [[c * 0.03, s * 0.03, 0.26], [c * r * 0.8, s * r * 0.8, h * 0.72], e], [0.008, 0.006, 0.005], p.plant, 4);
      // a heart-shaped leaf of seven fingers, hanging a little
      const L = 0.3 - (i % 3) * 0.03, at = (u: number, v: number): V3 => [e[0] + c * u * L - s * v * L, e[1] + s * u * L + c * v * L, h + 0.02 - u * u * L * 0.55 - Math.abs(v) * L * 0.2];
      for (const q of [-1, 1]) { const edge: [number, number][] = [[-0.18, 0.28], [0.08, 0.5], [0.22, 0.3], [0.34, 0.48], [0.5, 0.26], [0.62, 0.36], [0.78, 0.13], [1, 0]]; let last = at(0, 0); const mid = [0, 0.05, 0.15, 0.3, 0.42, 0.55, 0.72, 1]; edge.forEach(([u, v], k) => { const b = at(u, q * v), g = at(mid[k]!, 0); if (k) { const P: V3[] = [at(mid[k - 1]!, 0), last, b]; m.face(q > 0 ? P.reverse() : P, p.plant); if (k < 7) { const Q: V3[] = [at(mid[k - 1]!, 0), b, g]; m.face(q > 0 ? Q.reverse() : Q, p.plant); } } else { const P: V3[] = [at(0, 0), at(-0.05, 0), b]; m.face(P, p.plant); } last = b; }); } }
  });

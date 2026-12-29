import { piece, loft, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'bath-freestanding', name: 'Bath, freestanding', sv: 'Badkar, fristående', category: 'Bathroom', words: 'bathtub oval tub soaking badkar', type: 'bathtub', plan: 'bath', paint: { soft: 'porcelain', metal: 'steel' } },
  (m, p) => {
    const ring = (kx: number, ky: number, z: number): V3[] => Array.from({ length: 28 }, (_, j) => { const a = (j / 28) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); return [Math.sign(c) * Math.abs(c) ** 0.82 * kx, Math.sign(s) * Math.abs(s) ** 0.82 * ky, z]; });
    loft(m, [ring(0.7, 0.28, 0), ring(0.74, 0.305, 0.02), ring(0.79, 0.345, 0.3), ring(0.84, 0.375, 0.56), ring(0.85, 0.38, 0.58), ring(0.82, 0.35, 0.58), ring(0.8, 0.335, 0.55), ring(0.7, 0.28, 0.22), ring(0.6, 0.22, 0.14), ring(0.2, 0.08, 0.13)], p.soft);
    m.cyl(0, 0, 0.028, 0.129, 0.135, p.metal, 12);
  });

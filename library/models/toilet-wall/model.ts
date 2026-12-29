import { piece, soft, loft, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'toilet-wall', name: 'Toilet, wall-hung', sv: 'Toalett, vägghängd', category: 'Bathroom', words: 'wc floating concealed cistern toalettstol väggtoalett inbyggd', type: 'toilet', plan: 'toilet_wall', paint: { soft: 'porcelain', frame: 'white', metal: 'steel' } },
  (m, p) => {
    soft(m, -0.28, -0.37, 0, 0.28, -0.2, 1.12, 0.004, p.frame); soft(m, -0.12, -0.2, 0.97, 0.12, -0.19, 1.07, 0.004, p.metal);
    const ring = (k: number, y0: number, y1: number, z: number): V3[] => { const b = (y1 - y0) * 0.55; return Array.from({ length: 20 }, (_, j) => { const a = (j / 20) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); return s > 0 ? [c * k, y1 - b + s * b, z] : [Math.sign(c) * Math.abs(c) ** 0.4 * k, y0 + (y1 - b - y0) * (1 - Math.abs(s) ** 0.4), z]; }); };
    loft(m, [ring(0.09, -0.21, 0.02, 0.14), ring(0.14, -0.21, 0.18, 0.2), ring(0.18, -0.21, 0.32, 0.34), ring(0.182, -0.21, 0.33, 0.4)], p.soft);
    loft(m, [ring(0.185, -0.17, 0.335, 0.402), ring(0.187, -0.172, 0.34, 0.41), ring(0.187, -0.172, 0.34, 0.43), ring(0.175, -0.16, 0.325, 0.44)], p.soft);
  });

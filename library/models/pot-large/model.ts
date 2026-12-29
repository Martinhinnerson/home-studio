import { piece, loft, pot, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'pot-large', name: 'Large pot with shrub', sv: 'Stor kruka med buske', category: 'Garden', words: 'planter outdoor terrace plant olive kruka utekruka buxbom altan', type: 'plant', plan: 'plant', paint: { plant: 'hedge', soft: 'grey', dark: 'soil' } },
  (m, p) => { pot(m, 0, 0, 0.24, 0.45, p.soft, p.dark); const ring = (r: number, z: number, k: number): V3[] => Array.from({ length: 14 }, (_, j) => { const a = (j / 14) * Math.PI * 2, q = r * (1 + 0.06 * Math.sin(j * 2.6 + k * 1.9)); return [Math.cos(a) * q, Math.sin(a) * q, z + 0.012 * Math.cos(j * 3.1 + k)]; }); loft(m, [ring(0.1, 0.4, 0), ring(0.22, 0.5, 1), ring(0.285, 0.64, 2), ring(0.29, 0.78, 3), ring(0.23, 0.92, 4), ring(0.13, 1.0, 5), ring(0.03, 1.03, 6)], p.plant); });

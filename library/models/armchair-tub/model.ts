import { piece, loft, turned, legs, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'armchair-tub', name: 'Tub chair', sv: 'Rund fåtölj', category: 'Living', words: 'armchair round barrel club fåtölj karmstol skålfåtölj', type: 'armchair', plan: 'armchair', paint: { fabric: 'fabric_light', frame: 'oak' } },
  (m, p) => {
    // a shell round the back and the sides, highest at the back
    const n = 16, R = 0.37, T = 0.085, rings: V3[][] = [];
    for (let i = 0; i <= n; i++) {
      const a = ((200 + (i / n) * -220) * Math.PI) / 180, c = Math.cos(a), s = -Math.sin(a), k = Math.max(0, -s), hi = 0.62 + 0.14 * k, at = (r: number, z: number): V3 => [c * r, s * r * 0.98 + 0.02, z];
      rings.push([at(R, 0.18), at(R + 0.005, hi - 0.03), at(R - 0.02, hi), at(R - T + 0.02, hi), at(R - T - 0.005, hi - 0.03), at(R - T, 0.18)]);
    }
    loft(m, rings, p.fabric);
    turned(m, 0, 0.03, [[0.27, 0.16], [0.29, 0.18], [0.29, 0.3]], p.fabric, 20); turned(m, 0, 0.045, [[0.265, 0.302], [0.285, 0.325], [0.285, 0.42], [0.26, 0.445]], p.fabric, 20);
    legs(m, 0.2, 0.2, 0.18, 0.018, p.frame, 0.04, 0.012, 0.02);
  });

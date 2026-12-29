import { piece, soft, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'sandpit', name: 'Sandpit', sv: 'Sandlåda', category: 'Garden', words: 'sandbox children play sand barn lek', type: 'box', plan: 'sandpit', paint: { frame: 'timber', soft: 'fabric_light' } },
  (m, p) => { const q = 0.75; for (const s of [-1, 1]) { m.box(-q, s * (q - 0.02) - 0.02, q, s * (q - 0.02) + 0.02, 0, 0.24, p.frame); m.box(s * (q - 0.02) - 0.02, -q + 0.04, s * (q - 0.02) + 0.02, q - 0.04, 0, 0.24, p.frame); soft(m, -q - 0.03, s > 0 ? q - 0.14 : -q - 0.03, 0.24, q + 0.03, s > 0 ? q + 0.03 : -q + 0.14, 0.27, 0.005, p.frame); soft(m, s > 0 ? q - 0.14 : -q - 0.03, -q + 0.14, 0.24, s > 0 ? q + 0.03 : -q + 0.14, q - 0.14, 0.27, 0.005, p.frame); }
    const n = 8, z = (i: number, j: number) => 0.13 + 0.025 * Math.sin(i * 1.7 + j) + 0.02 * Math.cos(j * 2.1) + (i === 5 && j === 3 ? 0.07 : 0), r = q - 0.04, at = (i: number, j: number): V3 => [-r + (i * 2 * r) / n, -r + (j * 2 * r) / n, z(i, j)]; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) m.face([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], p.soft); });

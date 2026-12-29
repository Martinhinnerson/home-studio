import { piece, rod, tube, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'hammock-stand', name: 'Hammock on a stand', sv: 'Hängmatta med ställning', category: 'Garden', words: 'hanging bed outdoor relax hängmatta ställning trädgård vila', type: 'bed', plan: 'hammock', paint: { fabric: 'fabric_warm', frame: 'timber', metal: 'steel' } },
  (m, p) => {
    tube(m, [-1.5, -1.38, -1.2, -0.95, -0.6, 0.6, 0.95, 1.2, 1.38, 1.5].map((x): V3 => [x, 0, 0.07 + (Math.abs(x) / 1.5) ** 4.5 * 1.14]), 0.035, p.frame, 8); for (const s of [-1, 1]) { rod(m, [s * 0.6, -0.5, 0.03], [s * 0.6, 0.5, 0.03], 0.03, p.frame, 0.03); rod(m, [s * 1.5, 0, 1.2], [s * 1.12, 0, 0.93], 0.006, p.metal, 0.006, 5); }
    // the cloth, gathered at both ends
    const nx = 10, ny = 6, at = (i: number, j: number, d: number): V3 => { const u = (i / nx) * 2 - 1, v = (j / ny) * 2 - 1, w = 0.42 * (1 - u ** 6) + 0.015; return [u * 1.13, v * w, 0.42 + 0.52 * u * u + 0.16 * v * v * (1 - u ** 4) + d]; };
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) { const f = j % 2 ? p.fabric : p.fabric_dark; m.face([at(i, j, 0.004), at(i + 1, j, 0.004), at(i + 1, j + 1, 0.004), at(i, j + 1, 0.004)], f); m.face([at(i, j + 1, -0.004), at(i + 1, j + 1, -0.004), at(i + 1, j, -0.004), at(i, j, -0.004)], f); }
  });

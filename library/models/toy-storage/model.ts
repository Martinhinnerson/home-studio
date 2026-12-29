import { piece, soft } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'toy-storage', name: 'Toy storage with bins', sv: 'Leksaksförvaring med backar', category: 'Children', words: 'boxes trays kids shelf backar lådor barn leksaker barnrum hylla', type: 'sideboard', plan: 'chest', paint: { frame: 'white', fabric: 'fabric_light', soft: 'plant_light' } },
  (m, p) => {
    const w = 0.99, d = 0.44, h = 0.94, t = 0.018, c = (w - 4 * t) / 3;
    for (let i = 0; i < 4; i++) { const x = -w / 2 + i * (c + t); m.box(x, -d / 2, x + t, d / 2, 0, h - t, p.frame); }
    m.box(-w / 2, -d / 2, w / 2, d / 2, h - t, h, p.frame);
    for (let i = 0; i < 3; i++) {
      const x = -w / 2 + t + i * (c + t); m.box(x, -d / 2, x + c, d / 2 - 0.01, 0.03, 0.05, p.frame); m.box(x, -d / 2, x + c, -d / 2 + 0.008, 0.05, h - t, p.frame);
      const bins: [number, number, boolean][] = i === 1 ? [[0.05, 0.36, true], [0.45, 0.2, false], [0.69, 0.2, true]] : [[0.05, 0.2, i === 0], [0.29, 0.2, i !== 0], [0.53, 0.36, i === 0]];
      for (const [z, bh, light] of bins) { const mat = light ? p.fabric : p.soft; m.box(x + 0.008, -d / 2 + 0.03, x + c - 0.008, d / 2 - 0.012, z + 0.004, z + bh - 0.02, mat); soft(m, x + 0.001, -d / 2 + 0.02, z + bh - 0.02, x + c - 0.001, d / 2 + 0.008, z + bh, 0.005, mat); }
    }
  });

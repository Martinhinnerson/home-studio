import { piece, loft, rod, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'clothes-rail', name: 'Clothes rail', sv: 'Klädställning', category: 'Bedroom', words: 'garment rack hanging clothes klädhängare galge kläder', type: 'box', plan: 'rail', paint: { metal: 'black', fabric: 'fabric', soft: 'fabric_light', dark: 'black' } },
  (m, p) => {
    for (const s of [-1, 1]) { rod(m, [s * 0.5, -0.21, 0.05], [s * 0.5, 0.21, 0.05], 0.013, p.metal); rod(m, [s * 0.5, 0, 0.05], [s * 0.5, 0, 1.55], 0.013, p.metal); for (const y of [-0.21, 0.21]) m.hcyl(s * 0.5, y, 0.026, 0.026, 0.02, p.dark, 'x', 12); } rod(m, [-0.513, 0, 1.55], [0.513, 0, 1.55], 0.013, p.metal); rod(m, [-0.5, 0, 0.12], [0.5, 0, 0.12], 0.01, p.metal);
    [[-0.32, 0.75], [-0.22, 0.95], [-0.13, 0.7], [0.12, 0.85], [0.24, 0.75]].forEach(([x, l], i) => { const f = i % 2 ? p.soft : p.fabric; m.box(x! - 0.003, -0.004, x! + 0.003, 0.004, 1.44, 1.545, p.metal); loft(m, [[0.2, 1.4 - l!], [0.2, 1.2], [0.22, 1.32], [0.21, 1.39], [0.05, 1.45]].map(([w, z]): V3[] => [[x! - 0.025, -w!, z!], [x! + 0.025, -w!, z!], [x! + 0.025, w!, z!], [x! - 0.025, w!, z!]]), f, [true, true], true); });
  });

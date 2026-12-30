import { piece, tilted, turned } from '../../../tools/library/parts.ts';

// a round woven basket by the stove with birch logs standing in it
export const { meta, defaults, build } = piece({
  id: 'log-basket', name: 'Log basket', sv: 'Vedkorg', category: 'Living', words: 'firewood logs basket stove fireplace birch vedkorg ved björkved kamin', type: 'box', plan: 'round',
  paint: { fabric: '#8a6a45', soft: 'birch_bark', frame: '#c9a77a' } },
  (m, p) => {
    turned(m, 0, 0, [[0.17, 0], [0.2, 0.02], [0.22, 0.3], [0.225, 0.32], [0.215, 0.32], [0.2, 0.05], [0.001, 0.05]], p.fabric, 20, 1, 1, [true, false]);
    for (let i = 0; i < 6; i++) turned(m, 0, 0, [[0.2 + i * 0.0035, 0.05 + i * 0.045], [0.204 + i * 0.0035, 0.07 + i * 0.045]], p.fabric, 20);
    const logs: [number, number, number, number, number][] = [[-0.08, -0.05, 0.05, 0.46, -6], [0.06, -0.06, 0.045, 0.44, 5], [0.0, 0.06, 0.055, 0.48, 3], [-0.1, 0.07, 0.04, 0.4, -9], [0.11, 0.06, 0.042, 0.42, 8]];
    for (const [x, y, r, h, deg] of logs) tilted(m, deg, x, 0.05, (t) => { t.cyl(x, y, r, 0.05, h, p.soft, 8, r, p.frame); });
  });

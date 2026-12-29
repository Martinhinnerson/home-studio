import { piece, soft, turned, rod, tilted, tube, type V2 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'piano-grand', name: 'Grand piano', sv: 'Flygel', category: 'Hobby', words: 'music instrument concert baby grand flygel musik piano', type: 'piano', plan: 'piano', paint: { frame: 'black', soft: 'white', dark: 'black', metal: 'brass' } },
  (m, p) => {
    // from above: straight on the bass side (its left as one plays, +x is the player's left here), curved on the other
    const o: V2[] = [[0.74, 0.55], [0.74, -0.55], [0.66, -0.72], [0.48, -0.8], [0.3, -0.78], [0.14, -0.66], [0.02, -0.42], [-0.14, -0.2], [-0.4, -0.06], [-0.62, 0.06], [-0.74, 0.26], [-0.74, 0.55]], ccw = [...o].reverse();
    m.slab(ccw.map(([x, y]): V2 => [x, y]), 0.62, 0.93, p.frame); const lid = ccw.map(([x, y]): V2 => [x * 1.012, y > 0.5 ? 0.3 : y * 1.012]);
    // the lid stands open, hinged on the straight side
    tilted(m, 32, 0.75, 0.94, (t) => { t.slab(lid, 0.94, 0.955, p.frame); }); tube(m, [[-0.3, -0.1, 0.92], [-0.25, -0.12, 1.545]], 0.008, p.metal, 6);
    m.box(-0.74, 0.55, 0.74, 0.75, 0.62, 0.7, p.frame); for (const s of [-1, 1]) soft(m, s > 0 ? 0.68 : -0.74, 0.55, 0.7, s > 0 ? 0.74 : -0.68, 0.75, 0.82, 0.01, p.frame); m.box(-0.68, 0.57, 0.68, 0.735, 0.7, 0.725, p.soft); for (let i = 0; i < 36; i++) if (![2, 6].includes(i % 7)) m.box(-0.655 + i * 0.0373, 0.57, -0.64 + i * 0.0373, 0.67, 0.725, 0.737, p.dark); m.box(-0.3, 0.45, 0.3, 0.46, 0.93, 1.16, p.frame);
    for (const [x, y] of [[0.6, 0.45], [-0.6, 0.45], [0.42, -0.58]] as const) { turned(m, x, y, [[0.03, 0.04], [0.032, 0.06], [0.06, 0.5], [0.065, 0.625]], p.frame, 12); m.ball(x, y, 0.028, 0.028, p.metal, 1, 5, 8); } m.box(-0.1, 0.32, 0.1, 0.36, 0.07, 0.1, p.frame); for (const x of [-0.07, 0.07]) rod(m, [x, 0.34, 0.09], [x, 0.34, 0.63], 0.01, p.metal, 0.01, 6); for (const x of [-0.05, 0, 0.05]) m.box(x - 0.01, 0.36, x + 0.01, 0.43, 0.078, 0.086, p.metal); rod(m, [0, 0.34, 0.08], [0, 0.34, 0.001], 0.012, p.frame, 0.012, 6);
  });

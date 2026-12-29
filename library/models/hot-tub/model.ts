import { piece, soft, turned, disc, put } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'hot-tub', name: 'Hot tub, wood', sv: 'Badtunna', category: 'Garden', words: 'spa outdoor bath wooden barrel badtunna bubbelpool spabad', type: 'box', plan: 'tub', paint: { frame: 'timber', glass: 'water', metal: 'black' } },
  (m, p) => {
    const n = 24, R = 0.95; for (let i = 0; i < n; i++) put(m, 0, 0, 0, (i * 360) / n, (t) => { const w = Math.tan(Math.PI / n) * R - 0.002; t.box(R - 0.05, -w, R, w, 0, 0.98, i % 2 ? p.frame : p.frame_dark); });
    for (const z of [0.18, 0.72]) turned(m, 0, 0, [[R - 0.01, z], [R + 0.022, z + 0.002], [R + 0.022, z + 0.038], [R - 0.01, z + 0.04]], p.metal, n, 1, 1, [false, false]);
    disc(m, 0, 0, R - 0.045, 0.02, 0.8, p.glass, n, 0.002); turned(m, 0, 0, [[R - 0.05, 0.42], [R - 0.045, 0.45]], p.frame, n);
    for (const x of [-0.24, 0.24]) soft(m, x - 0.03, R + 0.014, 0, x + 0.03, R + 0.055, 0.98, 0.004, p.frame); for (let i = 0; i < 3; i++) soft(m, -0.3, R + 0.05, 0.2 + i * 0.25, 0.3, R + 0.24, 0.235 + i * 0.25, 0.004, p.frame); for (const x of [-0.24, 0.24]) soft(m, x - 0.028, R + 0.18, 0, x + 0.028, R + 0.23, 0.73, 0.004, p.frame);
  });

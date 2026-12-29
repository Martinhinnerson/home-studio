import { piece, loft, rod, legs, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'chair-shell', name: 'Chair, moulded seat', sv: 'Skalstol', category: 'Dining', words: 'dining plastic shell metal legs chair matstol plast skal stapelstol', type: 'chair', plan: 'chair', paint: { frame: 'white', metal: 'steel' } },
  (m, p) => {
    // one sheet, bent up from the seat's front edge to the top of the back
    const prof: [number, number, number][] = [[0.24, 0.415, 0.18], [0.21, 0.45, 0.205], [0.08, 0.452, 0.22], [-0.06, 0.44, 0.225], [-0.15, 0.452, 0.225], [-0.2, 0.5, 0.22], [-0.225, 0.6, 0.215], [-0.25, 0.74, 0.2], [-0.262, 0.815, 0.16]];
    const ring = (k: number, t: number): V3[] => { const [y, z, w] = prof[k]!, a = prof[Math.max(0, k - 1)]!, b = prof[Math.min(prof.length - 1, k + 1)]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]), ny = (b[1] - a[1]) / l, nz = -(b[0] - a[0]) / l; const up = (u: number) => 0.03 * u * u; const row = [-1, -0.6, 0, 0.6, 1]; return [...row.map((u): V3 => [u * w, y + ny * (up(u) + t), z + nz * (up(u) + t)]), ...[...row].reverse().map((u): V3 => [u * w, y + ny * (up(u) - t), z + nz * (up(u) - t)])]; };
    loft(m, prof.map((_, k) => ring(k, 0.006)), p.frame);
    legs(m, 0.15, 0.13, 0.45, 0.011, p.metal, 0.05, 0.01, 0.02);
    for (const y of [-0.11, 0.15]) rod(m, [-0.15, y, 0.432], [0.15, y, 0.432], 0.01, p.metal, 0.01, 6);
  });

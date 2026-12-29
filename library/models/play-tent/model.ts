import { piece, disc, rod, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'play-tent', name: 'Play tent', sv: 'Lektält', category: 'Children', words: 'tipi teepee kids tent tält barn barnrum lek', type: 'box', plan: 'tent', paint: { fabric: 'fabric_light', frame: 'oak' } },
  (m, p) => {
    const H = 1.55, z = 1.28, c: V3 = [0, 0, z], q = 0.55, foot = [[q, q], [-q, q], [-q, -q], [q, -q]] as const;
    for (const [x, y] of foot) rod(m, [x, y, 0], [(-x * (H - z)) / z, (-y * (H - z)) / z, H], 0.012, p.frame, 0.012, 6);
    const k = 0.93, at = (x: number, y: number, t: number): V3 => [x * (1 - t) , y * (1 - t), z * t + 0.0];
    const cloth = (a: V3, b: V3, d: V3) => { m.tri(a, b, d, p.fabric); const n = 0.006, u = (v: V3): V3 => [v[0] * (1 - n * 3), v[1] * (1 - n * 3), v[2] - n]; m.tri(u(a), u(d), u(b), p.fabric); };
    for (const [i, j] of [[1, 2], [2, 3], [3, 0]] as const) cloth(at(foot[i][0], foot[i][1], 0.01), at(foot[j][0], foot[j][1], 0.01), at(foot[i][0], foot[i][1], k));
    // the front's two flaps are drawn aside
    for (const s of [1, -1]) { const a = at(s * q, q, 0.01), b: V3 = [s * 0.3, q * 0.99, 0.013], t: V3 = [0, q * (1 - 0.8), z * 0.8], u = at(s * q, q, k); if (s > 0) { cloth(a, b, t); cloth(a, t, u); } else { cloth(b, a, t); cloth(t, a, u); } }
    disc(m, 0, 0, 0.5, 0, 0.03, p.fabric, 20, 0.01); void c;
  });

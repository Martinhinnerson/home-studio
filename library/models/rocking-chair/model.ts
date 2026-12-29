import { piece, soft, top, rod, leaning, tube, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'rocking-chair', name: 'Rocking chair', sv: 'Gungstol', category: 'Living', words: 'armchair nursery wooden spindle fåtölj amning trä', type: 'armchair', plan: 'armchair', paint: { frame: 'oak', fabric: 'fabric_light' } },
  (m, p) => {
    const arc = (a: number): [number, number] => { const r = (a * Math.PI) / 180, R = 1.05; return [Math.sin(r) * R, 0.014 + R * (1 - Math.cos(r))]; };
    for (const s of [-1, 1]) {
      const x = s * 0.27; tube(m, [-24, -16, -8, 0, 8, 16, 23].map((a): V3 => { const [y, z] = arc(a); return [x, y, z]; }), 0.014, p.frame, 6);
      for (const [y, a] of [[-0.2, -13], [0.2, 13]] as const) { const [fy, fz] = arc(a); rod(m, [x, fy, fz], [s * 0.23, y, 0.4], 0.014, p.frame, 0.018); }
      rod(m, [s * 0.255, 0.17, 0.42], [s * 0.285, 0.19, 0.64], 0.012, p.frame); tube(m, [[s * 0.285, 0.23, 0.645], [s * 0.285, 0, 0.65], [s * 0.255, -0.27, 0.655]], 0.017, p.frame, 6);
    }
    top(m, 0, 0, 0.56, 0.5, 0.39, 0.425, 0.08, p.frame);
    soft(m, -0.24, -0.2, 0.426, 0.24, 0.23, 0.475, 0.02, p.fabric);
    leaning(m, 14, -0.21, 0.42, (t) => { for (let i = 0; i < 6; i++) rod(t, [-0.2 + i * 0.08, -0.21, 0.415], [-0.21 + i * 0.084, -0.21, 1.02], 0.009, p.frame, 0.007, 6); for (const s of [-1, 1]) rod(t, [s * 0.245, -0.21, 0.41], [s * 0.26, -0.21, 1.05], 0.015, p.frame); soft(t, -0.29, -0.225, 1, 0.29, -0.195, 1.09, 0.012, p.frame); });
  });

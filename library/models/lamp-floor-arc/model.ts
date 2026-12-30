import { piece, turned, disc, tube, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'lamp-floor-arc', name: 'Floor lamp, arc', sv: 'Golvlampa, båge', category: 'Lamps', words: 'standing lamp curved living room båglampa golvlampa', type: 'box', plan: 'lamp', lamp: true, light: [[0.576, 0, 1.291]], paint: { metal: 'steel', soft: 'white', lamp: '#fff1d0' } },
  (m, p) => {
    disc(m, -0.62, 0, 0.17, 0, 0.045, p.soft, 24, 0.006);
    const pts: V3[] = [[-0.62, 0, 0.04], [-0.62, 0, 1.1]]; for (let i = 1; i <= 9; i++) { const a = Math.PI - (i / 9) * Math.PI * 0.86; pts.push([-0.02 + Math.cos(a) * 0.6, 0, 1.1 + Math.sin(a) * 0.8]); } tube(m, pts, 0.012, p.metal, 8);
    const e = pts[pts.length - 1]!; m.cyl(e[0], 0, 0.014, e[2] - 0.07, e[2] + 0.004, p.metal, 8); turned(m, e[0], 0, [[0.16, e[2] - 0.19], [0.152, e[2] - 0.13], [0.11, e[2] - 0.08], [0.02, e[2] - 0.055]], p.metal, 20, 1, 1, [false, true]); m.ball(e[0], 0, e[2] - 0.15, 0.055, p.lamp, 1, 6, 12); m.cyl(e[0], 0, 0.02, e[2] - 0.11, e[2] - 0.06, p.metal, 8);
  });

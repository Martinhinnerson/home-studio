import { piece, turned, rod } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'lamp-floor-tripod', name: 'Floor lamp, three legs', sv: 'Golvlampa, trebent', category: 'Lamps', words: 'tripod standing lamp living room stativlampa golvlampa', type: 'box', plan: 'lamp', lamp: true, light: [[0, -0.04, 1.37]], paint: { frame: 'oak', metal: 'black', lamp: '#fff1d0' } },
  (m, p) => { for (let i = 0; i < 3; i++) { const a = ((i * 120 + 90) * Math.PI) / 180; rod(m, [Math.cos(a) * 0.03, Math.sin(a) * 0.03, 1.18], [Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0], 0.013, p.frame, 0.011); } m.cyl(0, 0, 0.045, 1.14, 1.19, p.metal, 14); m.cyl(0, 0, 0.012, 1.19, 1.32, p.metal, 8); turned(m, 0, 0, [[0.23, 1.22], [0.19, 1.52], [0.185, 1.52], [0.225, 1.22]], p.lamp, 24, 1, 1, [false, false]); turned(m, 0, 0, [[0.2, 1.3], [0.2, 1.303]], p.lamp, 24); });

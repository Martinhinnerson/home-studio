import { piece, soft, rod, leaning } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'treadmill', name: 'Treadmill', sv: 'Löpband', category: 'Hobby', words: 'running gym exercise fitness träning motion gym', type: 'box', plan: 'treadmill', paint: { dark: 'black', metal: 'grey' } },
  (m, p) => { soft(m, -0.38, -0.85, 0.06, 0.38, 0.62, 0.17, 0.01, p.metal); soft(m, -0.36, -0.88, 0.064, 0.36, -0.5, 0.23, 0.02, p.dark); m.box(-0.25, -0.5, 0.25, 0.6, 0.17, 0.176, p.dark); for (const s of [-1, 1]) { rod(m, [s * 0.35, -0.6, 0.16], [s * 0.35, -0.72, 1.18], 0.025, p.metal, 0.022, 8); rod(m, [s * 0.35, -0.74, 1.14], [s * 0.34, -0.25, 1.0], 0.02, p.dark, 0.02, 8); m.cyl(s * 0.33, 0.55, 0.025, 0, 0.065, p.dark, 8); m.cyl(s * 0.33, -0.75, 0.03, 0, 0.065, p.dark, 8); } leaning(m, 25, -0.7, 1.12, (t) => { soft(t, -0.38, -0.73, 1.08, 0.38, -0.66, 1.36, 0.02, p.dark); t.box(-0.2, -0.66, 0.2, -0.656, 1.16, 1.32, p.metal); }); });

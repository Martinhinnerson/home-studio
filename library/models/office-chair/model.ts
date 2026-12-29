import { piece, soft, loft, leaning, put, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'office-chair', name: 'Office chair', sv: 'Kontorsstol', category: 'Office', words: 'desk swivel chair wheels skrivbordsstol snurrstol hjul arbetsstol', type: 'chair', plan: 'chair', paint: { fabric: 'black', dark: 'black', metal: 'steel' } },
  (m, p) => {
    for (let i = 0; i < 5; i++) put(m, 0, 0, 0, i * 72 + 90, (t) => { loft(t, [[0.02, 0.075, 0.115], [0.16, 0.07, 0.1], [0.3, 0.048, 0.072]].map(([x, a, b]): V3[] => { const w = 0.026 - x! * 0.03; return [[x!, -w, a!], [x!, w, a!], [x!, w * 0.7, b!], [x!, -w * 0.7, b!]]; }), p.dark); t.hcyl(0.29, 0, 0.028, 0.028, 0.04, p.dark, 'y', 10); });
    m.cyl(0, 0, 0.03, 0.075, 0.26, p.dark, 12); m.cyl(0, 0, 0.018, 0.26, 0.41, p.metal, 10); m.box(-0.12, -0.12, 0.12, 0.12, 0.4, 0.43, p.dark);
    soft(m, -0.24, -0.21, 0.425, 0.24, 0.26, 0.5, 0.035, p.fabric);
    m.box(-0.03, -0.27, 0.03, -0.11, 0.405, 0.425, p.dark); leaning(m, 8, -0.27, 0.42, (t) => { t.box(-0.03, -0.285, 0.03, -0.262, 0.405, 0.72, p.dark); soft(t, -0.22, -0.265, 0.56, 0.22, -0.205, 1.08, 0.028, p.fabric); });
    for (const s of [-1, 1]) { m.box(s > 0 ? 0.12 : -0.29, -0.03, s > 0 ? 0.29 : -0.12, 0.03, 0.405, 0.424, p.dark); m.box(s > 0 ? 0.272 : -0.29, -0.028, s > 0 ? 0.29 : -0.272, 0.028, 0.424, 0.66, p.dark); soft(m, s > 0 ? 0.245 : -0.315, -0.12, 0.66, s > 0 ? 0.315 : -0.245, 0.13, 0.69, 0.013, p.dark); }
  });

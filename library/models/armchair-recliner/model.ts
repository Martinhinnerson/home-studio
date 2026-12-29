import { piece, soft, turned, leaning, put } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'armchair-recliner', name: 'Recliner with footstool', sv: 'Vilfåtölj med fotpall', category: 'Living', words: 'armchair reclining leather lounge läsfåtölj fåtölj fotpall snurrfåtölj', type: 'armchair', plan: 'model', paint: { fabric: 'black', frame: 'walnut' } },
  (m, p) => {
    const y = -0.32;
    put(m, 0, y, 0, 0, (g) => {
      turned(g, 0, 0, [[0.29, 0], [0.3, 0.012], [0.29, 0.03], [0.05, 0.05], [0.035, 0.07], [0.035, 0.3]], p.frame, 20);
      leaning(g, 8, 0, 0.36, (t) => { soft(t, -0.29, -0.27, 0.3, 0.29, 0.31, 0.45, 0.05, p.fabric); });
      leaning(g, 26, -0.22, 0.4, (t) => { soft(t, -0.29, -0.31, 0.38, 0.29, -0.17, 0.82, 0.055, p.fabric); soft(t, -0.27, -0.32, 0.825, 0.27, -0.17, 1.03, 0.055, p.fabric); });
      for (const s of [-1, 1]) { soft(g, s > 0 ? 0.3 : -0.38, -0.27, 0.53, s > 0 ? 0.38 : -0.3, 0.2, 0.585, 0.022, p.fabric); soft(g, s > 0 ? 0.27 : -0.35, -0.16, 0.36, s > 0 ? 0.35 : -0.27, 0.08, 0.54, 0.008, p.frame); }
    });
    turned(m, 0, 0.5, [[0.2, 0], [0.21, 0.012], [0.2, 0.025], [0.04, 0.045], [0.03, 0.06], [0.03, 0.3]], p.frame, 16);
    soft(m, -0.27, 0.29, 0.29, 0.27, 0.71, 0.41, 0.05, p.fabric);
  });

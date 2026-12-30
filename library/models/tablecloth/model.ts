import { piece, soft } from '../../../tools/library/parts.ts';

// a linen cloth over a table of 1.6 by 0.9 metres, falling 25 cm on every side
export const { meta, defaults, build } = piece({
  id: 'tablecloth', name: 'Tablecloth', sv: 'Bordsduk', category: 'Dining', words: 'table cloth linen dining cover bordsduk duk linneduk matbord', type: 'box', plan: 'flat', z: 0.495,
  paint: { fabric: '#ece6da' } },
  (m, p) => {
    const w = 1.6, d = 0.9, drop = 0.25, t = 0.004, top = drop;
    soft(m, -w / 2 - t, -d / 2 - t, top - t, w / 2 + t, d / 2 + t, top + t, 0.003, p.fabric);
    for (const s of [-1, 1]) {
      soft(m, -w / 2 - 2 * t, s > 0 ? d / 2 : -d / 2 - 2 * t, 0, w / 2 + 2 * t, s > 0 ? d / 2 + 2 * t : -d / 2, top - t * 0.5, 0.002, p.fabric);
      soft(m, s > 0 ? w / 2 : -w / 2 - 2 * t, -d / 2 + 0.001, 0, s > 0 ? w / 2 + 2 * t : -w / 2, d / 2 - 0.001, top - t * 0.5, 0.002, p.fabric);
    }
  });

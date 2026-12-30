import { piece } from '../../../tools/library/parts.ts';
import { mark, rugBase } from '../../../tools/library/lived.ts';

// a flat-woven rug of 1.7 by 2.4 metres in broad and narrow stripes across
export const { meta, defaults, build } = piece({
  id: 'rug-stripes', name: 'Rug, stripes', sv: 'Matta, ränder', category: 'Decor', words: 'carpet striped flat weave rag rug matta randig trasmatta ränder', type: 'rug', plan: 'rug', paint: { fabric: '#d9d2c6', dark: '#59605c', soft: '#b9a27e' } },
  (m, p) => {
    const w = 1.7, d = 2.4;
    rugBase(m, w, d, p.fabric);
    const bands: [number, number, 'dark' | 'soft'][] = [];
    for (let i = 0; i < 7; i++) { const y = -d / 2 + 0.18 + i * 0.34; bands.push([y, 0.12, 'dark'], [y + 0.17, 0.03, 'soft']); }
    for (const [y, h, k] of bands) if (y + h < d / 2 - 0.1) mark(m, -w / 2 + 0.002, y, w / 2 - 0.002, y + h, p[k]);
  });

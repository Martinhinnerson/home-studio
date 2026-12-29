import { piece, disc } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'rug-round', name: 'Rug, round', sv: 'Matta, rund', category: 'Decor', words: 'carpet circular matta rund vardagsrum', type: 'rug', plan: 'rug_round', paint: { fabric: 'fabric_light' } },
  (m, p) => { disc(m, 0, 0, 1, 0, 0.012, p.fabric, 48, 0.004); for (const r of [0.94, 0.62]) for (let j = 0; j < 48; j++) { const a = (j / 48) * Math.PI * 2, b = ((j + 1) / 48) * Math.PI * 2, q = r - 0.035; m.face([[Math.cos(a) * q, Math.sin(a) * q, 0.0135], [Math.cos(a) * r, Math.sin(a) * r, 0.0135], [Math.cos(b) * r, Math.sin(b) * r, 0.0135], [Math.cos(b) * q, Math.sin(b) * q, 0.0135]], p.fabric_dark); } });

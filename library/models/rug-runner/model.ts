import { piece } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'rug-runner', name: 'Rug, runner', sv: 'Gångmatta', category: 'Decor', words: 'carpet hallway long narrow stripes matta hall avlång ränder', type: 'rug', plan: 'rug', paint: { fabric: 'fabric' } },
  (m, p) => { m.box(-1.2, -0.4, 1.2, 0.4, 0, 0.01, p.fabric); for (let i = 0; i < 12; i++) m.box(-1.13 + i * 0.2, -0.4, -1.07 + i * 0.2, 0.4, 0.01, 0.0115, p.fabric_dark); for (const s of [-1, 1]) for (let i = 0; i < 20; i++) { const y = -0.385 + i * 0.0405; m.box(s > 0 ? 1.2 : -1.25, y - 0.006, s > 0 ? 1.25 : -1.2, y + 0.006, 0, 0.004, p.fabric_dark); } });

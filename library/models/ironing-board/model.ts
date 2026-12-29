import { piece, loft, plate, rod, type V2, type V3 } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'ironing-board', name: 'Ironing board', sv: 'Strykbräda', category: 'Laundry', words: 'iron laundry stryka strykjärn tvätt', type: 'box', plan: 'board', paint: { fabric: 'fabric', metal: 'steel', dark: 'black' } },
  (m, p) => {
    const o: V2[] = [[-0.62, -0.17], [0.3, -0.19], [0.5, -0.13], [0.6, -0.05], [0.6, 0.05], [0.5, 0.13], [0.3, 0.19], [-0.62, 0.17]]; plate(m, o, 0.87, 0.9, p.fabric, 0.01);
    for (const s of [-1, 1]) { rod(m, [-0.4, s * 0.11, 0.875], [0.4, s * 0.14, 0.015], 0.011, p.metal, 0.011, 6); rod(m, [0.35, s * 0.085, 0.875], [-0.42, s * 0.1, 0.015], 0.011, p.metal, 0.011, 6); } for (const [x, w] of [[0.4, 0.18], [-0.42, 0.16]] as const) { rod(m, [x, -w, 0.015], [x, w, 0.015], 0.012, p.metal, 0.012, 8); for (const s of [-1, 1]) m.hcyl(x, s * w, 0.015, 0.015, 0.03, p.dark, 'y', 8); } rod(m, [-0.03, -0.13, 0.45], [-0.03, 0.13, 0.45], 0.009, p.metal, 0.009, 6);
    // the iron, on its heel at the wide end
    loft(m, [[0.05, 0], [0.05, 0.025], [0.04, 0.075], [0.015, 0.1]].map(([w, z]): V3[] => [[-0.57, -w!, 0.9 + z!], [-0.42, -w! * 0.9, 0.9 + z!], [-0.34 - z! * 0.8, 0, 0.9 + z!], [-0.42, w! * 0.9, 0.9 + z!], [-0.57, w!, 0.9 + z!]]), p.dark);
  });

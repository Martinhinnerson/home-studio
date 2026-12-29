import { piece, soft, tube } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'coat-hooks', name: 'Coat hooks on a board', sv: 'Krokbräda', category: 'Hall', words: 'wall rack peg hallway krokar hängare klädkrokar hall', type: 'box', plan: 'shelf', z: 1.6, paint: { frame: 'white', metal: 'black' } },
  (m, p) => { soft(m, -0.4, -0.045, 0.04, 0.4, -0.025, 0.14, 0.004, p.frame); for (let i = 0; i < 5; i++) { const x = -0.32 + i * 0.16; m.box(x - 0.009, -0.025, x + 0.009, -0.02, 0.04, 0.13, p.metal); tube(m, [[x, -0.022, 0.12], [x, 0.03, 0.125], [x, 0.045, 0.15]], 0.006, p.metal, 6); tube(m, [[x, -0.022, 0.06], [x, 0.005, 0.02], [x, 0.03, 0.03]], 0.006, p.metal, 6); } });

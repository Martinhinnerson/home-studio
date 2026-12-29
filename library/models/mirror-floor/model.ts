import { piece, soft, leaning } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'mirror-floor', name: 'Mirror, full length', sv: 'Helkroppsspegel', category: 'Hall', words: 'standing leaning tall mirror golvspegel spegel hall', type: 'box', plan: 'mirror', paint: { frame: 'oak', glass: 'steel' } },
  (m, p) => leaning(m, 6, -0.03, 0, (t) => { for (const s of [-1, 1]) soft(t, s > 0 ? 0.27 : -0.3, -0.03, 0, s > 0 ? 0.3 : -0.27, 0, 1.65, 0.004, p.frame); t.box(-0.27, -0.03, 0.27, 0, 0, 0.03, p.frame); t.box(-0.27, -0.03, 0.27, 0, 1.62, 1.65, p.frame); t.box(-0.27, -0.022, 0.27, -0.008, 0.03, 1.62, p.glass); }));

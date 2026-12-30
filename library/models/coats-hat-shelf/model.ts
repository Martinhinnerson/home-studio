import { loft, piece, soft, tube, type V3 } from '../../../tools/library/parts.ts';

// a hat shelf of round bars with hooks under it, two coats and a scarf hanging, a cap on the shelf
export const { meta, defaults, build } = piece({
  id: 'coats-hat-shelf', name: 'Coats under a hat shelf', sv: 'Ytterkläder under hatthylla', category: 'Hall', words: 'coats jackets hooks hat shelf hallway rack ytterkläder jackor hatthylla krokar hall', type: 'box', plan: 'shelf', z: 0.85,
  paint: { frame: 'white', metal: 'black', fabric: '#4f5a64', soft: '#b9a27e', dark: '#7a3f35' } },
  (m, p) => {
    const top = 1.1, w = 0.9;
    for (const s of [-1, 1]) soft(m, s * w / 2 - 0.012, -0.0, top - 0.24, s * w / 2 + 0.012, 0.3, top, 0.006, p.frame);
    for (let i = 0; i < 4; i++) tube(m, [[-w / 2, 0.05 + i * 0.07, top - 0.02], [w / 2, 0.05 + i * 0.07, top - 0.02]], 0.011, p.frame, 8);
    soft(m, -w / 2, 0, top - 0.24, w / 2, 0.02, top - 0.12, 0.004, p.frame);
    const hooks = [-0.3, -0.05, 0.2];
    for (const x of hooks) tube(m, [[x, 0.02, top - 0.18], [x, 0.07, top - 0.19], [x, 0.09, top - 0.16]], 0.007, p.metal, 6);
    // a coat: shoulders at the hook, widening to its hem
    const coat = (x: number, len: number, mat: typeof p.soft) => {
      const ring = (z: number, hw: number, hd: number): V3[] => Array.from({ length: 12 }, (_, j) => { const a = (j / 12) * Math.PI * 2; return [x + Math.cos(a) * hw, 0.09 + Math.sin(a) * hd, z]; });
      const z0 = top - 0.2;
      loft(m, [ring(z0 + 0.01, 0.03, 0.02), ring(z0 - 0.04, 0.18, 0.05), ring(z0 - len * 0.45, 0.19, 0.07), ring(z0 - len, 0.22, 0.08)], mat);
    };
    coat(-0.3, 0.78, p.fabric);
    coat(0.2, 0.62, p.soft);
    tube(m, [[-0.05, 0.09, top - 0.19], [-0.07, 0.11, top - 0.5], [-0.04, 0.1, top - 0.75]], [0.03, 0.04, 0.03], p.dark, 8);
    soft(m, 0.1, 0.06, top - 0.008, 0.3, 0.24, top + 0.08, 0.04, p.fabric);
  });

import { piece, soft } from '../../../tools/library/parts.ts';

// A home network storage box for two or four discs (about 20 x 23 x 18 cm), its disc bays on the front.
export const { meta, defaults, build } = piece({
  id: 'nas', name: 'Network storage (NAS)', sv: 'Nätverkslagring (NAS)', category: 'Tech', words: 'nas storage disk backup server lagring hårddisk säkerhetskopia', type: 'box', plan: 'nas', z: 0.75,
  paint: { frame: '#2d3035', dark: '#141518', metal: '#9a9da2', soft: '#3ddc84' } },
  (m, p) => {
    soft(m, -0.1, -0.115, 0.008, 0.1, 0.11, 0.18, 0.014, p.frame);
    for (const x of [-0.07, 0.06]) for (const y of [-0.08, 0.07]) m.cyl(x, y, 0.008, 0, 0.01, p.dark, 6);
    for (let i = 0; i < 4; i++) { const x = -0.082 + i * 0.042; soft(m, x, 0.11, 0.035, x + 0.036, 0.113, 0.15, 0.001, p.dark); m.box(x + 0.012, 0.113, x + 0.024, 0.115, 0.135, 0.141, p.metal); }
    for (let i = 0; i < 4; i++) m.box(-0.06 + i * 0.022, 0.11, -0.05 + i * 0.022, 0.112, 0.016, 0.024, p.soft);
  });

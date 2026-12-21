// Custom-built tall cabinet, painted blue, with brass pulls: turned feet, a plinth, a lower part with four
// drawers (two rows of two), a counter slab, an upper part with two raised-panel doors and a stepped crown.
// Measured from the owner's cabinet (1.12 x 0.687 x 2.164 m); no product to copy. CC0.
// Generated, not drawn: `bun run library:build` writes model.glb and model.json from this file.
// Front toward -y (the glTF convention, facing "s"); the builder turns it to face north at rot 0.
import { Mesh } from '../../../src/geom/mesh.ts';
import { material, roundBox } from '../../../tools/library/shapes.ts';
import type { ModelMeta } from '../../../tools/library/types.ts';

export interface Params {
  width: number;
  depth: number;          // overall, from the front of the pendant ball to the back
  height: number;         // the upper part grows or shrinks with it
  columns: number;        // drawers across (and doors above)
  doors: number;
  feetHeight: number;
}

export const defaults: Params = { width: 1.12, depth: 0.687, height: 2.164, columns: 2, doors: 2, feetHeight: 0.243 };

export const meta: ModelMeta = {
  id: 'cabinet-blue',
  name: 'Cabinet, tall, blue with drawers and doors',
  category: 'Storage',
  facing: 's',
  copy_of: '',
  measured: true,
  source: 'custom-built by the owner; measured with a tape and from the first house\'s model',
  author: 'home-studio',
  materials: {
    paint: { color: '#5b6e80', rough: 0.55, role: 'frame', note: 'the painted carcass, fronts and feet' },
    brass: { color: '#b8913f', rough: 0.35, metal: 0.8, role: 'metal', note: 'drawer pulls and door handles' },
  },
  default_materials: { frame: '#5b6e80', metal: 'brass' },
  variants: {
    width: 'width in metres (default 1.12)', height: 'height in metres (default 2.164)', depth: 'depth in metres (default 0.687)',
    columns: 'drawer columns (default 2)', doors: 'doors in the upper part (default 2)',
  },
};

export function build(over: Partial<Params> = {}): Mesh {
  const p = { ...defaults, ...over };
  const paint = material('paint', meta.materials.paint.color, 0.55);
  const brass = material('brass', meta.materials.brass.color, 0.35, 0.8);
  const m = new Mesh();
  const W = p.width, H = p.height, D = p.depth;
  const front = 0.075;                       // the pendant ball sticks out in front of the plinth
  const cx = W / 2;
  // vertical order (metres): feet, plinth, drawers, counter, doors, cornice, crown
  const plinth0 = p.feetHeight - 0.09, plinth1 = plinth0 + 0.14;
  const lower1 = 0.794, counter1 = 0.844;
  const crown = 0.30, cornice = 0.05;
  const upper1 = H - crown - cornice;
  const x = (u: number) => u - W / 2;       // from the left edge to centred
  const y = (v: number) => v;               // from the front (y = 0 at the front of the pendant)
  const back = D;

  // turned feet: disc, stem and bulb, at the four corners
  for (const fx of [0.1, W - 0.1]) for (const fy of [front + 0.06, back - 0.06]) {
    m.cyl(x(fx), y(fy), 0.04, 0, 0.048, paint, 20);
    m.cyl(x(fx), y(fy), 0.03, 0.024, p.feetHeight - 0.03, paint, 16);
    m.ball(x(fx), y(fy), p.feetHeight - 0.1, 0.055, paint, 0.9, 10, 18);
  }
  // plinth, lower carcass, counter
  roundBox(m, x(0.03), y(front + 0.005), plinth0, x(W - 0.03), y(back - 0.03), plinth1 + 0.15, 0.006, paint, 1);
  roundBox(m, x(0.05), y(front + 0.03), plinth1 + 0.15, x(W - 0.05), y(back - 0.06), lower1, 0.004, paint, 1);
  roundBox(m, x(0.02), y(front), lower1, x(W - 0.02), y(back - 0.01), counter1, 0.008, paint, 2);
  // pendant ball on the front of the plinth
  m.ball(x(cx), y(front), plinth0 + 0.06, 0.075, paint, 0.55, 10, 20);

  // drawers: two rows, `columns` across
  const inner = W - 0.14, gapX = 0.016, dw = (inner - gapX * (p.columns - 1)) / p.columns;
  const rows: [number, number][] = [[plinth1 + 0.18, plinth1 + 0.18 + (lower1 - 0.015 - plinth1 - 0.18 - 0.015) / 2 - 0.0075],
    [0, 0]];
  const z0 = plinth1 + 0.15 + 0.03, z1 = lower1 - 0.015, rh = (z1 - z0 - 0.015) / 2;
  rows[0] = [z0, z0 + rh]; rows[1] = [z0 + rh + 0.015, z1];
  for (let c = 0; c < p.columns; c++) {
    const dx0 = 0.07 + c * (dw + gapX);
    for (const [a, b] of rows) {
      roundBox(m, x(dx0), y(front + 0.01), a, x(dx0 + dw), y(front + 0.04), b, 0.004, paint, 1);
      // pull: a bar on two posts
      const px = dx0 + dw / 2, zc = (a + b) / 2, spread = 0.08;
      m.box(x(px - spread), y(front - 0.025), x(px + spread), y(front - 0.005), zc - 0.01, zc + 0.01, brass);
      for (const s of [-spread, spread]) m.hcyl(x(px + s), y(front + 0.0), zc, 0.0155, 0.045, brass, 'y', 14);
    }
  }

  // upper carcass and doors
  roundBox(m, x(0.08), y(front + 0.05), counter1, x(W - 0.08), y(back - 0.06), upper1, 0.004, paint, 1);
  const dg = 0.016, doorW = (W - 0.16 - 0.04 - dg * (p.doors - 1)) / p.doors;
  for (let d = 0; d < p.doors; d++) {
    const dx0 = 0.10 + d * (doorW + dg);
    roundBox(m, x(dx0), y(front + 0.035), counter1 + 0.03, x(dx0 + doorW), y(front + 0.055), upper1 - 0.03, 0.003, paint, 1);
    const ph = upper1 - counter1 - 0.06 - 0.16;       // raised panel, inset on the door
    roundBox(m, x(dx0 + 0.07), y(front + 0.002), counter1 + 0.03 + 0.08, x(dx0 + doorW - 0.07), y(front + 0.036), counter1 + 0.03 + 0.08 + ph, 0.004, paint, 1);
  }
  // door handles: two tall brass bars where the doors meet (one per door when there is one door)
  const hz = counter1 + (upper1 - counter1) * 0.5;
  if (p.doors >= 2) {
    const mid = 0.10 + doorW + dg / 2;
    for (const s of [-0.035, 0.035]) m.box(x(mid + s - 0.0075), y(front + 0.02), x(mid + s + 0.0075), y(front + 0.034), hz - 0.05, hz + 0.05, brass);
  } else {
    m.box(x(W - 0.2), y(front + 0.02), x(W - 0.185), y(front + 0.034), hz - 0.05, hz + 0.05, brass);
  }

  // cornice and stepped crown
  roundBox(m, x(0.01), y(front - 0.01), upper1, x(W - 0.01), y(back - 0.005), upper1 + cornice, 0.006, paint, 1);
  const c0 = upper1 + cornice;
  // the crown: a lip, shoulders and a bonnet arch, one profile (across the width) extruded front to back
  const k = W / 1.12, top = H - c0;
  const prof: [number, number][] = [[x(0), c0], [x(W), c0], [x(W), c0 + 0.05], [x(W - 0.14 * k), c0 + 0.05], [x(W - 0.16 * k), c0 + 0.111]];
  const N = 16;
  for (let i = 0; i <= N; i++) {                                    // the arch, right to left
    const f = i / N, e = 1 - Math.abs(2 * f - 1);                    // e: 0 at the ends, 1 in the middle
    prof.push([x(W - 0.16 * k - f * (W - 0.32 * k)), c0 + 0.111 + (top - 0.111) * (1 - Math.cos(Math.PI * e)) / 2]);
  }
  prof.push([x(0.14 * k), c0 + 0.05], [x(0), c0 + 0.05]);
  m.prism(prof, y(front - 0.02), y(back), paint, 'y');
  return m;
}

// The storage families of the library (#937): cube shelves, chests of drawers and wardrobes, each piece one size of them.
import { block, cabinet, grip, soft, type Mesh, type Paint } from './parts.ts';

/** What stands in one square of a cube shelf. */
export type Cube = 'open' | 'door' | 'drawers' | 'basket';
/** Squares of 0.335 m in a thick frame: `cols` × `rows`, 0.39 m deep. `fill` goes row by row from the top, from the left as seen from the front. */
export function cubes(m: Mesh, p: Paint, cols: number, rows: number, fill: Cube[] = []): void {
  const T = 0.04, t = 0.016, side = (n: number) => 2 * T + (n - 1) * t + n * (cols === 1 && n === 1 ? 0.34 : 0.3365), w = side(cols), h = side(rows), d = 0.39;
  const cw = (w - 2 * T - (cols - 1) * t) / cols, ch = (h - 2 * T - (rows - 1) * t) / rows, x0 = -w / 2, y0 = -d / 2, y1 = d / 2;
  soft(m, x0, y0, 0, x0 + T, y1, h, 0.002, p.frame); soft(m, w / 2 - T, y0, 0, w / 2, y1, h, 0.002, p.frame);
  m.box(x0 + T, y0, w / 2 - T, y1, 0, T, p.frame); m.box(x0 + T, y0, w / 2 - T, y1, h - T, h, p.frame);
  for (let i = 1; i < cols; i++) { const x = x0 + T + i * cw + (i - 1) * t; m.box(x, y0, x + t, y1 - 0.003, T, h - T, p.frame); }
  for (let j = 1; j < rows; j++) { const z = T + j * ch + (j - 1) * t; for (let i = 0; i < cols; i++) { const x = x0 + T + i * (cw + t); m.box(x, y0, x + cw, y1 - 0.003, z, z + t, p.frame); } }
  fill.forEach((what, k) => {
    if (what === 'open') return;
    const i = cols - 1 - (k % cols), j = rows - 1 - Math.floor(k / cols), x = x0 + T + i * (cw + t), z = T + j * (ch + t), g = 0.003;
    if (what === 'basket') { soft(m, x + 0.012, y0 + 0.03, z, x + cw - 0.012, y1 - 0.015, z + ch - 0.045, 0.012, p.fabric); soft(m, x + cw / 2 - 0.045, y1 - 0.016, z + ch * 0.6, x + cw / 2 + 0.045, y1 - 0.009, z + ch * 0.6 + 0.022, 0.003, p.fabric_dark); return; }
    m.box(x + g, y0 + 0.02, x + cw - g, y1 - 0.024, z + g, z + ch - g, p.frame_dark);
    if (what === 'door') { soft(m, x + g, y1 - 0.024, z + g, x + cw - g, y1 - 0.006, z + ch - g, 0.002, p.frame); grip(m, 'knob', x + cw - 0.04, y1 - 0.006, z + ch / 2, p.metal); }
    else for (const s of [0, 1]) { const a = z + g + (s * (ch - g)) / 2; soft(m, x + g, y1 - 0.024, a, x + cw - g, y1 - 0.006, a + (ch - g) / 2 - g, 0.002, p.frame); grip(m, 'knob', x + cw / 2, y1 - 0.006, a + (ch - g) / 4, p.metal); }
  });
}

/** A chest of drawers: rows of drawers from the bottom up as shares of its height, each with so many side by side. */
export function chest(m: Mesh, p: Paint, w: number, h: number, rows: { h: number; n: number }[]): void {
  const d = 0.48, leg = 0.09, z = leg, T = 0.022, bw = w - 0.02, bd = d - 0.012;
  soft(m, -w / 2, -d / 2, h - T, w / 2, d / 2, h, 0.004, p.frame);
  // each row has its own number of drawers, so each is a cabinet front of its own on one body
  const y1 = -d / 2 + bd, fy = y1 - 0.018, H = h - T - z, x0 = -bw / 2, x1 = bw / 2;
  m.box(x0, -d / 2, x1, fy, z, z + H, p.frame);
  const sum = rows.reduce((s, r) => s + r.h, 0), g = 0.004;
  let a = z;
  for (const r of rows) {
    const rh = (H * r.h) / sum, fw = (bw + g) / r.n - g;
    for (let i = 0; i < r.n; i++) {
      const x = x0 + i * (fw + g);
      soft(m, x, fy, a + g / 2, x + fw, y1, a + rh - g / 2, 0.003, p.frame);
      for (const k of fw > 0.55 ? [-0.27, 0.27] : [0]) grip(m, 'knob', x + fw / 2 + k * fw, y1, a + rh / 2, p.metal);
    }
    a += rh;
  }
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) block(m, sx * (bw / 2 - 0.035), sy * (bd / 2 - 0.045) - 0.006, 0, 0.045, 0.045, leg, 0.005, p.frame);
}

/** A wardrobe on a plinth, 0.6 m deep and 2.36 m high, with so many hinged doors. */
export function wardrobe(m: Mesh, p: Paint, w: number, doors: 1 | 2, framed = false): void {
  const h = 2.36, d = 0.6, z = 0.06;
  m.box(-w / 2 + 0.002, -d / 2, w / 2 - 0.002, d / 2 - 0.05, 0, z, p.frame);
  cabinet(m, { w, d, h: h - z, z, columns: [{ cells: [{ is: doors === 2 ? 'doors' : 'door-left' }] }], body: p.frame, fronts: p.frame, pulls: p.metal, grip_long: 0.2, framed, pull_at: 0.45 });
}

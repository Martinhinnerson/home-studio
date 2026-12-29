// The seating families of the library (#937): sofas and their modules, and what a bed is made up with.
import { block, legs, pillow, put, rod, soft, type Mesh, type Paint } from './parts.ts';

export const SOFA = { d: 0.93, seat: 0.45, arm: 0.17, back: 0.18, foot: 0.09 };
/** A straight piece of sofa between x0 and x1 with its back at y = -d/2: base, back, and so many loose cushions. */
export function sofaRun(m: Mesh, p: Paint, x0: number, x1: number, n: number, d = SOFA.d, y0 = -SOFA.d / 2, backs = n): void {
  const { seat, back, foot } = SOFA, w = (x1 - x0) / n, b = (x1 - x0) / backs;
  soft(m, x0, y0 + back, foot, x1, y0 + d - 0.01, 0.29, 0.015, p.fabric);
  soft(m, x0, y0, foot, x1, y0 + back, 0.7, 0.03, p.fabric);
  for (let i = 0; i < n; i++) soft(m, x0 + i * w + 0.004, y0 + back + 0.004, 0.292, x0 + (i + 1) * w - 0.004, y0 + d, seat + 0.01, 0.035, p.fabric);
  for (let i = 0; i < backs; i++) put(m, x0 + (i + 0.5) * b, y0 + back + 0.085, seat + 0.012, 0, (t) => {
    // a back cushion leans on the back: its foot stands further out than its top
    const h = 0.38, k = 0.07, c = new (t.constructor as new () => Mesh)();
    soft(c, -b / 2 + 0.006, -0.08, 0, b / 2 - 0.006, 0.08, h, 0.05, p.fabric);
    for (const g of c.groups.values()) for (let q = 0; q < g.pos.length; q += 3) g.pos[q + 1]! += k * (0.5 - g.pos[q + 2]! / h);
    t.add(c);
  });
}
export const arm = (m: Mesh, p: Paint, x: number, y0: number, y1: number): void => soft(m, x - SOFA.arm / 2, y0, SOFA.foot, x + SOFA.arm / 2, y1, 0.6, 0.035, p.fabric);
/** Short feet under the corners of a rectangle. */
export function feet(m: Mesh, p: Paint, x0: number, y0: number, x1: number, y1: number, h = SOFA.foot, r = 0.018): void {
  for (const x of [x0 + 0.07, x1 - 0.07]) for (const y of [y0 + 0.07, y1 - 0.07]) rod(m, [x, y, h + 0.01], [x, y, 0], r, p.frame, r * 0.75);
}

/** Mattress, duvet and pillows on a bed whose lying surface is x0..x1 by y0..y1 with its head at y0 and its slats at z. */
export function bedding(m: Mesh, p: Paint, x0: number, y0: number, x1: number, y1: number, z: number, thick = 0.2, pillows = x1 - x0 > 1.3 ? 2 : 1): void {
  const w = x1 - x0, l = y1 - y0, t = z + thick;
  soft(m, x0, y0, z, x1, y1, t, 0.03, p.soft);
  soft(m, x0 - 0.012, y0 + l * 0.3, t - thick * 0.55, x1 + 0.012, y1 + 0.012, t + 0.045, 0.035, p.fabric);
  soft(m, x0 - 0.016, y0 + l * 0.3 - 0.02, t - thick * 0.5, x1 + 0.016, y0 + l * 0.3 + 0.2, t + 0.055, 0.03, p.soft);      // its edge turned back
  const pw = Math.min(0.68, w / pillows - 0.06);
  for (let i = 0; i < pillows; i++) pillow(m, x0 + (w * (i + 0.5)) / pillows, y0 + 0.27, t + 0.055, pw, 0.44, 0.13, p.soft, 5);
}

/** A bed frame round a lying surface w × l: head and foot boards `head` and `foot` high (0: a rail only). Returns nothing;
 *  its outside is w + 0.08 by l + 0.08. */
export function bedFrame(m: Mesh, p: Paint, w: number, l: number, head: number, foot: number, rail = 0.3, under = 0.12): void {
  const T = 0.04, x = w / 2 + T, y = l / 2 + T, r = 0.006;
  soft(m, -x, -y, head ? 0 : under, x, -y + T, head || rail, r, p.frame);
  soft(m, -x, y - T, foot ? 0 : under, x, y, foot || rail, r, p.frame);
  for (const s of [-1, 1]) soft(m, s > 0 ? x - T : -x, -y + T, under, s > 0 ? x : -x + T, y - T, rail, r, p.frame);
  m.box(-x + T, -y + T, x - T, y - T, rail - 0.07, rail - 0.05, p.frame);
  if (!foot) for (const s of [-1, 1]) block(m, s * (x - 0.05), y - 0.05, 0, 0.05, 0.05, under, 0.004, p.frame);
}
export { legs };

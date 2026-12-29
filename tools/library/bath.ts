// Washstands of the library (#937): a cabinet of drawers with one porcelain top and its basins and taps.
import { cabinet, disc, rounded, soft, tube, type Mesh, type Paint, type V2, type V3 } from './parts.ts';

export function washstand(m: Mesh, p: Paint, w: number, basins: number): void {
  const d = 0.48, h = 0.85, t = 0.11, z0 = h - t, bw = w / basins;
  cabinet(m, { w: w - 0.01, d: d - 0.01, h: 0.48, z: z0 - 0.48, columns: Array.from({ length: basins }, () => ({ cells: [{ is: 'drawer' as const }, { is: 'drawer' as const }] })), body: p.frame, pulls: p.metal, grip_long: 0.18 });
  for (let i = 0; i < basins; i++) {
    const cx = -w / 2 + bw * (i + 0.5), a: [number, number, number, number] = [cx - Math.min(0.24, bw / 2 - 0.05), -d / 2 + 0.13, cx + Math.min(0.24, bw / 2 - 0.05), d / 2 - 0.05];
    // the top round the bowl: a ring between the outside and the bowl's rim, then the bowl itself
    const rim = rounded(...a, 0.07, 4), X0 = cx - bw / 2, X1 = cx + bw / 2, Y0 = -d / 2, Y1 = d / 2, mx = (a[0] + a[2]) / 2, my = (a[1] + a[3]) / 2;
    const out = rim.map(([x, y]): V2 => [x > mx ? X1 : X0, y > my ? Y1 : Y0]);          // each round corner of the bowl fans out to a corner of the top
    const n = rim.length, at = (q: V2, z: number): V3 => [q[0], q[1], z], up: V3[] = [[0, 0, 1], [0, 0, 1], [0, 0, 1]];
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n; if (out[j]!.join() !== out[k]!.join()) m.tri(at(rim[j]!, h), at(out[j]!, h), at(out[k]!, h), p.soft, up as [V3, V3, V3]); m.tri(at(rim[j]!, h), at(out[k]!, h), at(rim[k]!, h), p.soft, up as [V3, V3, V3]);
      const s = (q: V2): V2 => [mx + (q[0] - mx) * 0.72, my + (q[1] - my) * 0.72], lo = h - 0.1;
      m.face([at(rim[j]!, h), at(rim[k]!, h), at(s(rim[k]!), lo), at(s(rim[j]!), lo)], p.soft); m.tri([mx, my, lo - 0.008], at(s(rim[j]!), lo), at(s(rim[k]!), lo), p.soft);
    }
    disc(m, mx, my, 0.022, h - 0.107, h - 0.102, p.soft_metal, 12, 0.001);
    const y = -d / 2 + 0.065; m.cyl(cx, y, 0.022, h, h + 0.012, p.soft_metal, 12); m.cyl(cx, y, 0.015, h + 0.012, h + 0.11, p.soft_metal, 10); tube(m, [[cx, y, h + 0.095], [cx, y + 0.06, h + 0.115], [cx, y + 0.12, h + 0.1]], 0.011, p.soft_metal, 8); m.box(cx - 0.007, y - 0.03, cx + 0.007, y + 0.025, h + 0.11, h + 0.118, p.soft_metal);
  }
  for (const [x0, y0, x1, y1] of [[-w / 2, -d / 2, w / 2, -d / 2], [w / 2, -d / 2, w / 2, d / 2], [w / 2, d / 2, -w / 2, d / 2], [-w / 2, d / 2, -w / 2, -d / 2]] as const) m.face([[x0, y0, z0], [x1, y1, z0], [x1, y1, h], [x0, y0, h]], p.soft);
  m.face([[-w / 2, -d / 2, z0], [-w / 2, d / 2, z0], [w / 2, d / 2, z0], [w / 2, -d / 2, z0]], p.soft);
  // it hangs on the wall: a plinth set back keeps it standing in the drawing
  soft(m, -w / 2 + 0.03, -d / 2, 0, w / 2 - 0.03, d / 2 - 0.09, z0 - 0.48, 0.002, p.frame);
}

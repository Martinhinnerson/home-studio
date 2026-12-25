// What a gap between two traced wall pieces in line shows (#612): a door (a swing arc, two sliding leaves, or nothing
// in a door's width), a window (thin lines across it), a plain opening, or nothing that can be told, and then the gap
// stays a gap. Looks at the ink of the working picture (src/core/trace-plan.ts); pure.

/** The ink, one byte a pixel, `s` metres a pixel, with the wall running along the rows. */
export interface InkGrid { w: number; h: number; ink: Uint8Array }
/** `u` runs along the wall, `v` across it, metres. */
export interface GapSeen {
  kind: 'door' | 'window' | 'open';
  confidence: number;
  /** a single swing arc only: the jamb the leaf hangs on, and where its tip stands when open */
  hinge?: [number, number]; swing?: [number, number];
  /** the drawing showed two hinged leaves, or two leaves sliding past each other (#357) */
  leaves?: 'double' | 'sliding';
}

/** The widest of each: wider stays a gap. */
const ARC_DOOR = 1.35, DOUBLE_DOOR = 2.6, EMPTY_DOOR = 1.15, EMPTY_OPEN = 2.2;

/** The gap from `u0` to `u1` in a wall `t` thick whose centre line is at `c`. */
export function lookAtGap(g: InkGrid, s: number, c: number, t: number, u0: number, u1: number): GapSeen | null {
  const W = u1 - u0;
  const pixel = (u: number, v: number) => {
    const x = Math.floor(u / s), y = Math.floor(v / s);
    return x >= 0 && y >= 0 && x < g.w && y < g.h ? g.ink[y * g.w + x] : 0;
  };
  const tol = Math.max(1, Math.round(0.025 / s));
  const near = (u: number, v: number) => {
    for (let j = -tol; j <= tol; j++) for (let i = -tol; i <= tol; i++) if (pixel(u + i * s, v + j * s)) return true;
    return false;
  };
  return doorArc() ?? linesAcross();

  /** How much of a quarter circle round (end, v0) is drawn, and how much of the circles just inside and outside it. */
  function quarter(end: number, dir: number, v0: number, side: number, r: number): { on: number; off: number } {
    let hit = 0, stray = 0, n = 0;
    for (let k = 0; k < 30; k++) {
      const a = (10 + 70 * k / 29) * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
      const v = v0 + side * r * sin;
      if (Math.abs(v - c) <= t / 2 + (tol + 1) * s) continue;        // inside the wall's own band: not the arc's
      n++;
      if (near(end + dir * r * cos, v)) hit++;
      for (const q of [0.78, 1.2]) if (near(end + dir * q * r * cos, v0 + side * q * r * sin)) stray++;
    }
    return n < 12 ? { on: 0, off: 1 } : { on: hit / n, off: stray / (2 * n) };
  }

  function doorArc(): GapSeen | null {
    if (W > DOUBLE_DOOR) return null;
    type Arc = { on: number; end: 0 | 1; side: number; r: number };
    const best = (share: [number, number]): Arc[] => {
      const found: Arc[] = [];
      for (const end of [0, 1] as const) for (const side of [-1, 1]) {
        let top: Arc | null = null;
        const u = end ? u1 : u0, dir = end ? -1 : 1;
        for (const v0 of [c, c + side * t / 2]) for (let r = share[0] * W; r <= share[1] * W + 1e-9; r += Math.max(s, 0.02)) {
          const q = quarter(u, dir, v0, side, r);
          if (q.on >= 0.78 && q.off <= 0.3 && q.on > (top?.on ?? 0)) top = { on: q.on, end, side, r };
        }
        if (top) found.push(top);
      }
      return found.sort((a, b) => b.on - a.on);
    };
    if (W <= ARC_DOOR) {
      const [a, b] = best([0.8, 1.06]);
      if (a) {
        const confidence = a.on >= 0.9 ? 0.92 : 0.75, u = a.end ? u1 : u0;
        // two arcs that fit about as well: a door, but which way cannot be told
        if (b && b.on > a.on - 0.07) return { kind: 'door', confidence: 0.7 };
        return { kind: 'door', confidence, hinge: [u, c], swing: [u, c + a.side * a.r] };
      }
    }
    if (W >= 1) {   // two leaves, each half: a door, with no one hinge to name
      const two = best([0.45, 0.55]);
      // no one hinge to name, but both arcs show the side it opens to (the hinge given is the first jamb)
      const first = two.find((a) => a.end === 0 && two.some((b) => b.end === 1 && b.side === a.side));
      if (first) return { kind: 'door', confidence: 0.75, leaves: 'double', hinge: [u0, c], swing: [u0, c + first.side * first.r] };
    }
    return null;
  }

  function linesAcross(): GapSeen | null {
    const edge = Math.max(2 * s, 0.03), from = Math.floor((u0 + edge) / s), to = Math.ceil((u1 - edge) / s), n = to - from;
    if (n < 4) return null;
    const top = Math.floor((c - t / 2) / s) - tol, bottom = Math.ceil((c + t / 2) / s) + tol;
    // a thin line a little off straight, or faint, wanders between two rows: each row is read with the one under it
    const at = (x: number, y: number) => g.ink[y * g.w + from + x] || g.ink[(y + 1) * g.w + from + x];
    /** each row's long stretches, in pixels from `from` */
    const rows: { y: number; a: number; b: number }[] = [];
    let ink = 0;
    for (let y = Math.max(0, top); y <= Math.min(g.h - 2, bottom); y++) {
      for (let x = 0; x <= n;) {
        if (x === n || !at(x, y)) { x++; continue; }
        let end = x + 1;
        for (let k = end, hole = 0; k < n && hole <= 4; k++) if (at(k, y)) { end = k + 1; hole = 0; } else hole++;
        if (end - x >= 0.3 * n) rows.push({ y, a: x, b: end });
        x = end;
      }
      for (let x = Math.round(0.05 * n); x < n - Math.round(0.05 * n); x++) ink += g.ink[y * g.w + from + x];
    }
    /** rows that touch make one line */
    const lines: { y0: number; y1: number; a: number; b: number }[] = [];
    for (const r of rows) {
      const l = lines.find((q) => r.y - q.y1 <= 1 && Math.min(q.b, r.b) - Math.max(q.a, r.a) > 0.5 * Math.min(q.b - q.a, r.b - r.a));
      if (l) { l.y1 = r.y; l.a = Math.min(l.a, r.a); l.b = Math.max(l.b, r.b); }
      else lines.push({ y0: r.y, y1: r.y, a: r.a, b: r.b });
    }
    if (lines.some((l) => (l.y1 - l.y0) * s > Math.max(0.07, 0.5 * t))) return null;       // something filled stands there
    const full = lines.filter((l) => l.b - l.a >= 0.92 * n);
    if (full.length >= 2) return { kind: 'window', confidence: full.length > 2 ? 0.9 : 0.72 };
    if (full.length === 1) return { kind: 'open', confidence: 0.5 };
    // sliding leaves: one from each jamb, side by side, each about half
    const half = lines.filter((l) => l.b - l.a <= 0.8 * n);
    if (lines.length === 2 && half.some((p) => p.a <= 0.08 * n && half.some((q) => q !== p && q.b >= 0.92 * n && Math.abs(q.y0 - p.y0) >= 2 && p.b >= q.a - 0.1 * n))) return { kind: 'door', confidence: 0.7, leaves: 'sliding' };
    const clear = ink <= 0.01 * n * (bottom - top + 1);
    if (!clear || lines.length) return null;
    if (W >= 0.6 && W <= EMPTY_DOOR) return { kind: 'door', confidence: 0.55 };
    return W > EMPTY_DOOR && W <= EMPTY_OPEN ? { kind: 'open', confidence: 0.5 } : null;
  }
}

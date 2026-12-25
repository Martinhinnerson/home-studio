// Made-up floor plans drawn as pictures, for the wall tracing (#590): every wall drawn is known, so what is found,
// missed and invented can be counted. The same options give the same picture.
import { deflateSync } from 'node:zlib';

export type P = [number, number];
/** A wall along x or y in metres (y down, as drawn), centre line, with openings [from, to] along it. */
export interface Gap {
  at: number; w: number; as: 'door' | 'window' | 'open' | 'sliding';
  /** a door: which end of the gap (along the wall as listed) it hangs on, and the side it swings to (+1: down or right) */
  hinge?: 'start' | 'end'; side?: 1 | -1;
  /** a window: how many thin lines run across it (3) */
  lines?: 2 | 3 | 4;
  /** a window's lines drawn inside the wall, not at its faces */
  inset?: boolean;
}
export interface PlanWall { from: P; to: P; t: number; gaps?: Gap[] }
export interface Plan { size: P; walls: PlanWall[]; rooms: { at: P; name: string }[]; furniture: 'none' | 'some' | 'much' }

const E = 0.3, I = 0.12;
export const PLANS: Record<string, Plan> = {
  // 10 x 8 m, four rooms
  cottage: { size: [10, 8], furniture: 'some', rooms: [{ at: [2, 2], name: 'KITCHEN' }, { at: [7, 2], name: 'LIVING' }, { at: [2, 6.6], name: 'BED' }, { at: [7.6, 6.3], name: 'HALL' }], walls: [
    { from: [0, 0], to: [10, 0], t: E, gaps: [{ at: 1.2, w: 1.4, as: 'window' }, { at: 6, w: 2, as: 'window' }] },
    { from: [0, 8], to: [10, 8], t: E, gaps: [{ at: 1.5, w: 1.2, as: 'window' }, { at: 7, w: 1, as: 'door' }] },
    { from: [0, 0], to: [0, 8], t: E }, { from: [10, 0], to: [10, 8], t: E, gaps: [{ at: 1.5, w: 1.6, as: 'window' }] },
    { from: [4, 0], to: [4, 8], t: I, gaps: [{ at: 2.8, w: 0.9, as: 'door' }, { at: 5.4, w: 0.8, as: 'door' }] },
    { from: [0, 5], to: [4, 5], t: I }, { from: [4, 4.6], to: [10, 4.6], t: I, gaps: [{ at: 2, w: 1.5, as: 'open' }] },
  ] },
  // 15 x 11 m: a corridor, small rooms, short pieces between doors, a stair
  house: { size: [15, 11], furniture: 'much', rooms: [{ at: [2, 2], name: 'BEDROOM' }, { at: [6, 2], name: 'BATH' }, { at: [11.5, 2.4], name: 'LIVING ROOM' }, { at: [2, 8.6], name: 'KITCHEN' }, { at: [7, 9], name: 'STUDY' }, { at: [12.6, 9.6], name: 'HALL' }], walls: [
    { from: [0, 0], to: [15, 0], t: 0.35, gaps: [{ at: 1, w: 1.5, as: 'window' }, { at: 5.6, w: 0.8, as: 'window' }, { at: 9.5, w: 2.6, as: 'window' }] },
    { from: [0, 11], to: [15, 11], t: 0.35, gaps: [{ at: 1.4, w: 1.6, as: 'window' }, { at: 6.2, w: 1.4, as: 'window' }, { at: 11, w: 1, as: 'door' }] },
    { from: [0, 0], to: [0, 11], t: 0.35, gaps: [{ at: 7.6, w: 1.2, as: 'window' }] }, { from: [15, 0], to: [15, 11], t: 0.35, gaps: [{ at: 1.4, w: 2.2, as: 'window' }] },
    { from: [0, 4.4], to: [15, 4.4], t: 0.1, gaps: [{ at: 2.8, w: 0.8, as: 'door' }, { at: 4.6, w: 0.8, as: 'door' }, { at: 9, w: 1.8, as: 'open' }] },
    { from: [0, 5.8], to: [9, 5.8], t: 0.1, gaps: [{ at: 1.2, w: 0.9, as: 'door' }, { at: 6, w: 0.9, as: 'door' }] },
    { from: [4.2, 0], to: [4.2, 4.4], t: 0.1 }, { from: [7.8, 0], to: [7.8, 4.4], t: 0.15 },
    { from: [4.6, 5.8], to: [4.6, 11], t: 0.1 }, { from: [9, 5.8], to: [9, 11], t: 0.15, gaps: [{ at: 3.4, w: 0.9, as: 'door' }] },
  ] },
  // an L-shaped flat, thinner walls, drawn after the tracing was settled: what it scores was not tuned for
  flat: { size: [12, 9], furniture: 'much', rooms: [{ at: [2, 1.6], name: 'SLEEPING' }, { at: [9.6, 2.2], name: 'LOUNGE' }, { at: [6, 4.4], name: 'ENTRY' }, { at: [2, 5.4], name: 'BATH' }, { at: [6.6, 7.6], name: 'COOKING' }], walls: [
    { from: [0, 0], to: [12, 0], t: 0.2, gaps: [{ at: 1.3, w: 1.2, as: 'window' }, { at: 5.2, w: 1.2, as: 'window' }, { at: 9, w: 1.8, as: 'window' }] },
    { from: [12, 0], to: [12, 5.5], t: 0.2, gaps: [{ at: 2, w: 2, as: 'window' }] }, { from: [8.5, 5.5], to: [12, 5.5], t: 0.2 },
    { from: [8.5, 5.5], to: [8.5, 9], t: 0.2, gaps: [{ at: 1.2, w: 1, as: 'window' }] }, { from: [0, 9], to: [8.5, 9], t: 0.2, gaps: [{ at: 5, w: 1.6, as: 'window' }] }, { from: [0, 0], to: [0, 9], t: 0.2 },
    { from: [3.7, 0], to: [3.7, 9], t: 0.12, gaps: [{ at: 2.6, w: 0.8, as: 'door' }, { at: 5, w: 0.7, as: 'door' }, { at: 7.4, w: 0.8, as: 'door' }] },
    { from: [0, 3.8], to: [3.7, 3.8], t: 0.08 }, { from: [0, 6.6], to: [3.7, 6.6], t: 0.08 },
    { from: [7.4, 0], to: [7.4, 3.2], t: 0.12, gaps: [{ at: 1.9, w: 0.9, as: 'open' }] }, { from: [3.7, 5.5], to: [8.5, 5.5], t: 0.12, gaps: [{ at: 1.6, w: 0.9, as: 'door' }] },
  ] },
};

export interface Draw { plan: Plan; mpp: number; style: 'solid' | 'lines' | 'grey' | 'hatched';
  /** words and boxes close beside the openings */ clutter?: boolean; turn?: number; noise?: number; shade?: boolean; text?: boolean; dims?: boolean; furniture?: boolean; seed?: number }
export interface Drawn { width: number; height: number; data: Uint8Array; /** the wall pieces between openings, in the picture's pixels */ truth: { from: P; to: P; t: number }[];
  /** the openings drawn: the gap's middle and width (picture pixels), and for a single door its hinge jamb and open leaf tip */
  openings: { at: P; width: number; kind: 'door' | 'window' | 'open'; sliding?: boolean; hinge?: P; tip?: P }[] }
const MARGIN = 2.2;

/** Strokes of a few capital letters on a 4 x 6 grid; other letters borrow one of these. */
const GLYPHS: [number, number, number, number][][] = [
  [[0, 0, 0, 6], [0, 0, 4, 0], [0, 3, 3, 3], [0, 6, 4, 6]], [[0, 0, 0, 6], [4, 0, 4, 6], [0, 3, 4, 3]], [[0, 0, 0, 6], [0, 6, 4, 6]], [[2, 0, 2, 6], [0, 0, 4, 0]],
  [[0, 0, 0, 6], [0, 0, 4, 6], [4, 0, 4, 6]], [[0, 0, 4, 0], [4, 0, 4, 6], [4, 6, 0, 6], [0, 6, 0, 0]], [[0, 0, 0, 6], [0, 0, 4, 0], [4, 0, 4, 3], [4, 3, 0, 3], [1, 3, 4, 6]], [[2, 0, 2, 6]],
];

export function draw(o: Draw): Drawn {
  const { plan, mpp, style } = o, [pw, ph] = plan.size, fine = mpp / 2;
  const w = Math.round((pw + 2 * MARGIN) / fine), h = Math.round((ph + 2 * MARGIN) / fine), sheet = new Uint8Array(w * h).fill(250);
  const px = (v: number) => Math.round((v + MARGIN) / fine);
  const rect = (x0: number, y0: number, x1: number, y1: number, v: number) => { for (let y = Math.max(0, px(y0)); y < Math.min(h, px(y1)); y++) sheet.fill(v, y * w + Math.max(0, px(x0)), y * w + Math.max(0, Math.min(w, px(x1)))); };
  const pen = Math.max(0.018, mpp);
  const line = (x0: number, y0: number, x1: number, y1: number, v = 40, width = pen) => {
    if (x0 === x1 || y0 === y1) return rect(Math.min(x0, x1) - width / 2, Math.min(y0, y1) - width / 2, Math.max(x0, x1) + width / 2, Math.max(y0, y1) + width / 2, v);
    const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / fine);
    for (let i = 0; i <= n; i++) { const x = x0 + (x1 - x0) * i / n, y = y0 + (y1 - y0) * i / n; rect(x - width / 2, y - width / 2, x + width / 2, y + width / 2, v); }
  };
  const box = (x0: number, y0: number, x1: number, y1: number, v = 60) => { line(x0, y0, x1, y0, v); line(x1, y0, x1, y1, v); line(x1, y1, x0, y1, v); line(x0, y1, x0, y0, v); };
  const arc = (cx: number, cy: number, r: number, a0: number, a1: number) => { for (let k = 0; k < 40; k++) { const a = a0 + (a1 - a0) * k / 40, b = a0 + (a1 - a0) * (k + 1) / 40; line(cx + r * Math.cos(a), cy + r * Math.sin(a), cx + r * Math.cos(b), cy + r * Math.sin(b), 70); } };
  const write = (x: number, y: number, text: string, size: number) => {
    [...text].forEach((ch, i) => { if (ch !== ' ') for (const [a, b, c, d] of GLYPHS[ch.charCodeAt(0) % GLYPHS.length]) line(x + (i * 5.6 + a) * size / 6, y + b * size / 6, x + (i * 5.6 + c) * size / 6, y + d * size / 6, 30, size / 7); });
  };

  // walls: filled between their openings, then the inside cleared where they are drawn with lines
  const pieces: { from: P; to: P; t: number }[] = [], blocks: [number, number, number, number][] = [];
  const holes: { at: P; width: number; kind: 'door' | 'window' | 'open'; sliding?: boolean; hinge?: P; tip?: P }[] = [];
  for (const wall of plan.walls) {
    const along = wall.from[1] === wall.to[1] ? 0 : 1, a0 = wall.from[along], b0 = wall.to[along], c = wall.from[1 - along], L = b0 - a0;
    let at = 0;
    const cut = [...(wall.gaps ?? []), { at: L, w: 0, as: 'open' as const }];
    for (const g of cut) {
      const a = a0 + at, b = a0 + g.at, p = (v: number): P => (along ? [c, v] : [v, c]);
      if (b - a > 0.01) pieces.push({ from: p(a), to: p(b), t: wall.t });
      // the outer ends run on to the outer corner
      const x0 = a - (at === 0 && outer(wall.from, plan) ? wall.t / 2 : 0), x1 = b + (g.w === 0 && outer(wall.to, plan) ? wall.t / 2 : 0);
      if (b - a > 0.01) blocks.push(along ? [c - wall.t / 2, x0, c + wall.t / 2, x1] : [x0, c - wall.t / 2, x1, c + wall.t / 2]);
      at = g.at + g.w;
      if (!g.w) continue;
      const q = (u: number, v: number): P => (along ? [v, u] : [u, v]), stroke = (u0: number, v0: number, u1: number, v1: number, ink: number) => line(...q(u0, v0), ...q(u1, v1), ink);
      const hole: (typeof holes)[number] = { at: q(b + g.w / 2, c), width: g.w, kind: g.as === 'sliding' ? 'door' : g.as };
      holes.push(hole);
      if (g.as === 'window') {
        const n = g.lines ?? 3, half = g.inset ? wall.t / 6 : wall.t / 2 - pen / 2;
        for (let k = 0; k < n; k++) { const off = -half + 2 * half * k / (n - 1); stroke(b, c + off, b + g.w, c + off, 50); }
      }
      if (g.as === 'door') {
        const end = g.hinge === 'end', side = g.side ?? 1, hu = end ? b + g.w : b, du = end ? -1 : 1;
        stroke(hu, c, hu, c + side * g.w, 60);
        const [hx, hy] = q(hu, c), [ax, ay] = q(du, 0), [bx, by] = q(0, side);
        for (let k = 0; k < 40; k++) {
          const p = (i: number): P => { const a = i / 40 * Math.PI / 2; return [hx + g.w * (ax * Math.cos(a) + bx * Math.sin(a)), hy + g.w * (ay * Math.cos(a) + by * Math.sin(a))]; };
          line(...p(k), ...p(k + 1), 70);
        }
        hole.hinge = q(hu, c); hole.tip = q(hu, c + side * g.w);
      }
      if (g.as === 'sliding') {
        hole.sliding = true;
        const off = Math.min(wall.t / 4, 0.05);
        stroke(b, c - off, b + g.w * 0.55, c - off, 50);
        stroke(b + g.w * 0.45, c + off, b + g.w, c + off, 50);
      }
    }
  }
  for (const b of blocks) rect(...b, 25);
  if (style !== 'solid') for (const [x0, y0, x1, y1] of blocks) rect(x0 + pen, y0 + pen, x1 - pen, y1 - pen, style === 'grey' ? 205 : 250);
  // hatched: strokes at 45 degrees inside the outline, close enough to read as a filled wall
  if (style === 'hatched') for (const [x0, y0, x1, y1] of blocks) {
    const step = 0.07;
    for (let y = Math.max(0, px(y0)); y < Math.min(h, px(y1)); y++) for (let x = Math.max(0, px(x0)); x < Math.min(w, px(x1)); x++) if ((x + y) % Math.round(step / fine) < Math.round(pen / fine)) sheet[y * w + x] = 60;
  }
  if (o.clutter) for (const [i, hole] of holes.entries()) {
    const [x, y] = hole.at, flat = plan.walls.some((v) => v.from[1] === v.to[1] && v.from[1] === y), away = hole.width + 0.3;
    if (x < 0.5 || y < 0.5 || x > pw - 0.5 || y > ph - 0.5) continue;
    if (flat) { write(x - 0.4, y - away, 'DOOR 9', 0.18); if (i % 2) box(x - 0.5, y + away, x + 0.3, y + away + 0.5); }
    else { write(x + away, y - 0.1, 'W 12', 0.18); if (i % 2) box(x - away - 0.5, y - 0.3, x - away, y + 0.5); }
  }

  if (o.furniture !== false && plan.furniture !== 'none') {
    const bed = plan.furniture === 'much' ? 7 : 5.9;
    box(4.35, 1, 5.35, 1.6); box(0.2, bed, 2.2, bed + 1.6); line(0.6, bed, 0.6, bed + 1.6, 60);          // table, bed with a pillow line
    box(8.4, 2.9, 9.4, 4.1); box(8.4, 2.9, 8.6, 4.1);                                                    // a sofa with a back 20 cm deep
    arc(6.6, 3.3, 0.5, 0, 2 * Math.PI);
    if (plan.furniture === 'much') {
      for (let k = 0; k < 9; k++) line(12.2 + k * 0.26, 6.2, 12.2 + k * 0.26, 7.2, 60);                  // stair treads
      line(12.2, 6.2, 14.28, 6.2, 60); line(12.2, 7.2, 14.28, 7.2, 60);
      box(0.2, 9.9, 3.6, 10.5); for (const x of [0.8, 1.4, 2, 2.6, 3.2]) line(x, 9.9, x, 10.5, 60);      // a kitchen run
      box(12.4, 0.5, 14.2, 0.8);                                                                         // a bookcase 30 cm deep
    }
  }
  if (o.text !== false) { for (const r of plan.rooms) { write(r.at[0] - 0.6, r.at[1], r.name, 0.22); write(r.at[0] - 0.4, r.at[1] + 0.4, '12 M', 0.16); } write(0, ph + 1.3, 'GROUND FLOOR', 0.45); }
  if (o.dims !== false) {
    for (const off of [0.8, 1.2]) { line(0, -off, pw, -off, 50); for (const x of off < 1 ? [0, 4, pw] : [0, pw]) { line(x, -off - 0.12, x, -off + 0.12, 50); line(x - 0.08, -off + 0.08, x + 0.08, -off - 0.08, 50); } write(pw / 2 - 0.3, -off - 0.25, '400', 0.15); }
    line(-0.9, 0, -0.9, ph, 50); for (const y of [0, 5, ph]) line(-1.02, y, -0.78, y, 50);
  }

  // onto the picture: turned about its middle, a little soft, then the scanner's noise
  const W = Math.round(w / 2), H = Math.round(h / 2), out = new Uint8Array(W * H), rnd = random(o.seed ?? 7);
  const cos = Math.cos((o.turn ?? 0) * Math.PI / 180), sin = Math.sin((o.turn ?? 0) * Math.PI / 180);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let sum = 0;
    for (let j = 0.25; j < 1; j += 0.5) for (let i = 0.25; i < 1; i += 0.5) {
      const u = x + i - W / 2, v = y + j - H / 2, X = Math.floor((u * cos + v * sin) * 2 + w / 2), Y = Math.floor((v * cos - u * sin) * 2 + h / 2);
      sum += X >= 0 && Y >= 0 && X < w && Y < h ? sheet[Y * w + X] : 250;
    }
    let g = sum / 4;
    if (o.shade) g *= 1 - 0.3 * (x / W) * (y / H) - 0.05;
    if (o.noise) { g += gauss(rnd) * o.noise; const r = rnd(); if (r < 0.004) g = 20; else if (r > 0.996) g = 250; }
    out[y * W + x] = Math.max(0, Math.min(255, Math.round(g)));
  }
  const place = ([x, y]: P): P => { const u = (x + MARGIN) / mpp - W / 2, v = (y + MARGIN) / mpp - H / 2; return [W / 2 + u * cos - v * sin, H / 2 + u * sin + v * cos]; };
  return { width: W, height: H, data: out, truth: pieces.map((p) => ({ from: place(p.from), to: place(p.to), t: p.t })),
    openings: holes.map((v) => ({ ...v, at: place(v.at), width: v.width / mpp, ...(v.hinge ? { hinge: place(v.hinge), tip: place(v.tip!) } : {}) })) };
}
/** Two walls end here, square to each other: a corner. */
const outer = (p: P, plan: Plan) => { const at = plan.walls.filter((w) => [w.from, w.to].some((q) => q[0] === p[0] && q[1] === p[1])); return new Set(at.map((w) => w.from[0] === w.to[0])).size === 2; };
const random = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const gauss = (rnd: () => number) => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());

export interface Count { walls: number; found: number; missed: number; false: number; offBy: number; thicknessOff: number }
/** Found: a drawn piece at least 90 % covered by traced walls lying within 5 cm of it. False: a traced wall with less
 *  than 70 % of its length on a drawn one. `offBy`: the worst distance of a found wall's centre line (metres). */
export function compare(truth: Drawn['truth'], got: { from: P; to: P; thickness: number }[], mpp: number): Count {
  const near = 0.05 / mpp, sub = (p: P, q: P): P => [p[0] - q[0], p[1] - q[1]], len = (p: P) => Math.hypot(p[0], p[1]);
  /** the part of a's length, and how far off, that lies on one of `bs` */
  const on = (a: { from: P; to: P }, bs: { from: P; to: P }[]) => {
    const d = sub(a.to, a.from), L = len(d), n = Math.max(4, Math.round(L * mpp / 0.02));
    let hit = 0, off = 0;
    for (let i = 0; i < n; i++) {
      const k = (i + 0.5) / n, p: P = [a.from[0] + d[0] * k, a.from[1] + d[1] * k];
      let best = Infinity;
      for (const b of bs) {
        const e = sub(b.to, b.from), M = len(e), q = sub(p, b.from), t = (q[0] * e[0] + q[1] * e[1]) / M;
        if (Math.abs(d[0] * e[0] + d[1] * e[1]) / (L * M) < 0.98 || t < -near || t > M + near) continue;
        best = Math.min(best, Math.abs(q[0] * e[1] - q[1] * e[0]) / M);
      }
      if (best <= near) { hit++; off = Math.max(off, best); }
    }
    return { part: hit / n, off: off * mpp };
  };
  const seen = truth.map((w) => on(w, got)), found = seen.filter((s) => s.part >= 0.9);
  let thicknessOff = 0;
  truth.forEach((w, i) => {
    if (seen[i].part < 0.9) return;
    const mine = got.filter((g) => on({ from: g.from, to: g.to }, [w]).part > 0.5);
    if (mine.length) thicknessOff = Math.max(thicknessOff, Math.min(...mine.map((g) => Math.abs(g.thickness - w.t))));
  });
  return { walls: truth.length, found: found.length, missed: truth.length - found.length, false: got.filter((g) => on(g, truth).part < 0.7).length, offBy: Math.max(0, ...found.map((s) => s.off)), thicknessOff };
}

/** A grey PNG (8 bits). */
export function png(width: number, height: number, grey: Uint8Array): Buffer {
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) raw.set(grey.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4); data.copy(out, 8);
    out.writeUInt32BE(Bun.hash.crc32(out.subarray(4, 8 + data.length)) >>> 0, 8 + data.length);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

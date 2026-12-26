// slabsMinus sweeps only the levels the kept area spans (#776). The pieces must be the ones a sweep of every level
// and every edge gives, number for number and in the same order: `sweepAll` below is that sweep, as it was.
import { expect, test } from 'bun:test';
import { areaMinus, boundsOf, signedArea, slabsMinus, type P } from '../src/geom/site-shape.ts';

const EPS = 1e-9;
const ROUNDS = Number(process.env.SLABS_FUZZ ?? 3);      // SLABS_FUZZ=200 for a long run after a change to the sweep
interface Edge { x0: number; y0: number; x1: number; y1: number; poly: number }

function sweepAll(keep: P[][], cut: P[][]): P[][] {
  const polys = [...keep, ...cut].filter((p) => p.length >= 3);
  const nKeep = keep.filter((p) => p.length >= 3).length;
  const cb = boundsOf(keep);
  if (!cb) return [];
  const edges: Edge[] = [];
  polys.forEach((p, k) => {
    if (k >= nKeep) {                                  // a cut entirely off the kept area changes nothing
      const b = boundsOf([p])!;
      if (b[2] < cb[0] || b[0] > cb[2] || b[3] < cb[1] || b[1] > cb[3]) return;
    }
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      if (Math.abs(a[1] - b[1]) < EPS) continue;
      edges.push(a[1] < b[1] ? { x0: a[0], y0: a[1], x1: b[0], y1: b[1], poly: k } : { x0: b[0], y0: b[1], x1: a[0], y1: a[1], poly: k });
    }
  });
  const ys: number[] = [];
  for (const e of edges) ys.push(e.y0, e.y1);
  edges.sort((a, b) => a.y0 - b.y0);
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    for (let j = i + 1; j < edges.length && edges[j].y0 < e.y1; j++) {
      const f = edges[j];
      const lo = Math.max(e.y0, f.y0), hi = Math.min(e.y1, f.y1);
      if (hi - lo < EPS) continue;
      const xe = (y: number) => e.x0 + ((e.x1 - e.x0) * (y - e.y0)) / (e.y1 - e.y0);
      const xf = (y: number) => f.x0 + ((f.x1 - f.x0) * (y - f.y0)) / (f.y1 - f.y0);
      const d0 = xe(lo) - xf(lo), d1 = xe(hi) - xf(hi);
      if ((d0 > EPS && d1 < -EPS) || (d0 < -EPS && d1 > EPS)) ys.push(lo + ((hi - lo) * d0) / (d0 - d1));
    }
  }
  ys.sort((a, b) => a - b);
  const levels: number[] = [];
  for (const y of ys) if (!levels.length || y - levels.at(-1)! > 1e-7) levels.push(y);
  const out: P[][] = [];
  const parity = new Uint8Array(polys.length);
  for (let k = 0; k + 1 < levels.length; k++) {
    const ya = levels[k], yb = levels[k + 1], ym = (ya + yb) / 2;
    const act: { xa: number; xb: number; xm: number; poly: number }[] = [];
    for (let i = 0; i < edges.length && edges[i].y0 < ym; i++) {
      const e = edges[i];
      if (e.y1 <= ym) continue;
      const at = (y: number) => e.x0 + ((e.x1 - e.x0) * (y - e.y0)) / (e.y1 - e.y0);
      act.push({ xa: at(ya), xb: at(yb), xm: at(ym), poly: e.poly });
    }
    act.sort((a, b) => a.xm - b.xm);
    parity.fill(0);
    let inKeep = 0, inCut = 0, on: (typeof act)[number] | null = null;
    for (const e of act) {
      const was = inKeep > 0 && inCut === 0;
      const isKeep = e.poly < nKeep;
      parity[e.poly] ^= 1;
      const d = parity[e.poly] ? 1 : -1;
      if (isKeep) inKeep += d; else inCut += d;
      const now = inKeep > 0 && inCut === 0;
      if (!was && now) on = e;
      else if (was && !now && on) {
        const q: P[] = [];
        for (const v of [[on.xa, ya], [e.xa, ya], [e.xb, yb], [on.xb, yb]] as P[]) {
          if (!q.length || Math.hypot(v[0] - q.at(-1)![0], v[1] - q.at(-1)![1]) > 1e-9) q.push(v);
        }
        if (q.length > 3 && Math.hypot(q[0][0] - q.at(-1)![0], q[0][1] - q.at(-1)![1]) <= 1e-9) q.pop();
        if (q.length >= 3 && Math.abs(signedArea(q)) > 1e-10) out.push(q);
        on = null;
      }
    }
  }
  return out;
}


function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}
const blob = (r: () => number, cx: number, cy: number, size: number, n: number, snap: number): P[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2, d = size * (0.4 + 0.6 * r());
    const q = (v: number) => (snap ? Math.round(v / snap) * snap : v);
    return [q(cx + Math.cos(a) * d), q(cy + Math.sin(a) * d)] as P;
  });

test('the same pieces as a sweep of everything: cells of a grid against holes of every size', () => {
  const t0 = performance.now();
  const r = rng(7);
  let pieces = 0, calls = 0;
  for (let round = 0; round < ROUNDS; round++) {
    // holes like the ground's: a lake of many corners, rectangles on the grid's own lines, slanted quads, far ones
    const snap = round % 3 === 0 ? 0.5 : 0;
    const holes: P[][] = [blob(r, 10 + r() * 6, 8 + r() * 6, 5 + r() * 6, 12 + Math.floor(r() * 50), snap)];
    for (let k = 0; k < 6; k++) {
      const x = Math.floor(r() * 24), y = Math.floor(r() * 20), w = 1 + Math.floor(r() * 4), h = 1 + Math.floor(r() * 4), e = round % 2 ? 0.04 : 0;
      holes.push([[x + e, y + e], [x + w - e, y + e], [x + w - e, y + h - e], [x + e, y + h - e]]);
      holes.push(blob(r, r() * 24, r() * 20, 0.3 + r() * 3, 3 + Math.floor(r() * 5), 0));
    }
    holes.push([[100, 100], [101, 100], [101, 101]]);
    for (let j = 0; j < 20; j++) for (let i = 0; i < 24; i++) {
      const cell: P[] = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
      const cb = boundsOf([cell])!;
      const near = holes.filter((q) => { const b = boundsOf([q])!; return b[0] < cb[2] && b[2] > cb[0] && b[1] < cb[3] && b[3] > cb[1]; });
      if (!near.length) continue;
      const got = slabsMinus([cell], near), want = sweepAll([cell], near);
      expect(got).toEqual(want);
      pieces += want.length; calls++;
    }
    // and whole areas: the plot minus every hole, holes minus holes, several kept shapes
    expect(slabsMinus([[[0, 0], [24, 0], [24, 20], [0, 20]]], holes)).toEqual(sweepAll([[[0, 0], [24, 0], [24, 20], [0, 20]]], holes));
    expect(slabsMinus(holes.slice(0, 4), holes.slice(4))).toEqual(sweepAll(holes.slice(0, 4), holes.slice(4)));
    expect(slabsMinus(holes, [])).toEqual(sweepAll(holes, []));
  }
  if (process.env.SLABS_FUZZ) console.log(`${calls} cells, ${pieces} pieces, ${Math.round(performance.now() - t0)} ms`);
  expect(calls).toBeGreaterThan(ROUNDS * 200);
  expect(pieces).toBeGreaterThan(ROUNDS * 100);
});

test('levels a hair apart at the edge of the kept area', () => {
  // corners of holes within the levels' tolerance of the kept area's bottom and top
  for (const d of [0, 1e-10, 5e-8, 1e-7, 2e-7, 9e-7, 1e-6, 5e-6, 1e-5, 2e-5, 1e-4]) for (const s of [-1, 1]) {
    const keep: P[][] = [[[0, 0], [1, 0], [1, 1], [0, 1]]];
    const cut: P[][] = [
      [[0.2, -3], [0.6, s * d], [0.9, -2]], [[0.1, 1 + s * d], [0.7, 4], [0.4, 5]],
      [[-1, -2], [0.5, -2 + 1e-7], [2, -2 - 1e-7], [0.5, 0.5]], [[-5, s * d - 1e-7], [5, s * d], [5, 0.3], [-5, 0.31]],
    ];
    expect(slabsMinus(keep, cut)).toEqual(sweepAll(keep, cut));
    expect(slabsMinus(keep, cut.slice(0, 2))).toEqual(sweepAll(keep, cut.slice(0, 2)));
  }
});

test('nothing kept, nothing cut', () => {
  expect(slabsMinus([], [[[0, 0], [1, 0], [1, 1]]])).toEqual([]);
  expect(areaMinus([[[0, 0], [2, 0], [2, 1], [0, 1]]], [])).toEqual([[[0, 0], [2, 0], [2, 1], [0, 1]]]);
});

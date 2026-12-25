// #389 · Rooms from a capture: the closed loops of its (tidied) walls, and a name for each from what is in it. Pure geometry.
import type { CapObject, CapSection, P2 } from '../io/capture-import.ts';

const r3 = (v: number) => Math.round(v * 1e3) / 1e3 + 0;
export const polyArea = (p: P2[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;
export function inPoly(p: P2, poly: P2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export const centroid = (p: P2[]): P2 => {
  const A = polyArea(p) || 1e-9; let cx = 0, cy = 0;
  p.forEach((a, i) => { const b = p[(i + 1) % p.length], k = a[0] * b[1] - b[0] * a[1]; cx += (a[0] + b[0]) * k; cy += (a[1] + b[1]) * k; });
  return [cx / (6 * A), cy / (6 * A)];
};

/** The bounded faces of the wall graph (counter-clockwise, at least `minArea` m²): ends within `snap` m are one corner, an
 *  end on another wall splits it (a T), dangling walls are dropped. */
export function wallLoops(segs: { from: P2; to: P2 }[], snap = 0.03, minArea = 1): P2[][] {
  const nodes: P2[] = [];
  const node = (p: P2) => { let k = nodes.findIndex((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= snap); if (k < 0) { nodes.push(p); k = nodes.length - 1; } return k; };
  let edges: [number, number][] = segs.map((s) => [node(s.from), node(s.to)] as [number, number]).filter(([a, b]) => a !== b);
  // T-junctions: split an edge at every node lying inside it
  for (let again = true; again;) {
    again = false;
    for (let e = 0; e < edges.length && !again; e++) {
      const [a, b] = edges[e], A = nodes[a], B = nodes[b], L = Math.hypot(B[0] - A[0], B[1] - A[1]);
      for (let k = 0; k < nodes.length; k++) {
        if (k === a || k === b) continue;
        const P = nodes[k], t = ((P[0] - A[0]) * (B[0] - A[0]) + (P[1] - A[1]) * (B[1] - A[1])) / L;
        const d = Math.abs((P[0] - A[0]) * (B[1] - A[1]) - (P[1] - A[1]) * (B[0] - A[0])) / L;
        if (t > snap && t < L - snap && d <= snap) { edges.splice(e, 1, [a, k], [k, b]); again = true; break; }
      }
    }
  }
  const key = (a: number, b: number) => a < b ? `${a},${b}` : `${b},${a}`;
  edges = [...new Map(edges.map((e) => [key(e[0], e[1]), e] as const)).values()];
  // drop dangling walls
  for (let again = true; again;) {
    const deg = new Map<number, number>();
    for (const [a, b] of edges) { deg.set(a, (deg.get(a) ?? 0) + 1); deg.set(b, (deg.get(b) ?? 0) + 1); }
    const keep = edges.filter(([a, b]) => deg.get(a)! > 1 && deg.get(b)! > 1);
    again = keep.length < edges.length; edges = keep;
  }
  const out = new Map<number, number[]>();
  for (const [a, b] of edges) { (out.get(a) ?? out.set(a, []).get(a)!).push(b); (out.get(b) ?? out.set(b, []).get(b)!).push(a); }
  const ang = (a: number, b: number) => Math.atan2(nodes[b][1] - nodes[a][1], nodes[b][0] - nodes[a][0]);
  for (const [a, l] of out) l.sort((x, y) => ang(a, x) - ang(a, y));
  const used = new Set<string>(), faces: P2[][] = [];
  for (const [a0, b0] of edges.flatMap(([a, b]) => [[a, b], [b, a]])) {
    if (used.has(`${a0}>${b0}`)) continue;
    const loop: number[] = [];
    let u = a0, v = b0;
    for (let guard = 0; guard < 4 * edges.length + 4 && !used.has(`${u}>${v}`); guard++) {
      used.add(`${u}>${v}`); loop.push(u);
      const l = out.get(v)!, i = l.indexOf(u), w = l[(i - 1 + l.length) % l.length];   // the next one clockwise from v→u
      u = v; v = w;
    }
    const poly = simplify(loop.map((k) => nodes[k]));
    if (poly.length >= 3 && polyArea(poly) >= minArea) faces.push(poly.map((p) => [r3(p[0]), r3(p[1])] as P2));
  }
  return faces;
}
/** Drop corners where the outline goes straight on. */
function simplify(p: P2[]): P2[] {
  return p.filter((b, i) => {
    const a = p[(i - 1 + p.length) % p.length], c = p[(i + 1) % p.length];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    return Math.abs(cross) / (Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - b[0], c[1] - b[1]) || 1) > 0.01;
  });
}

const LABELS: Record<string, string> = { livingroom: 'Living room', bedroom: 'Bedroom', bathroom: 'Bathroom', kitchen: 'Kitchen', diningroom: 'Dining room', hallway: 'Hall', hall: 'Hall', office: 'Office', laundryroom: 'Laundry', garage: 'Garage', closet: 'Closet', toilet: 'Toilet' };
const BY_OBJECT: [string[], string][] = [[['bathtub', 'toilet', 'shower'], 'Bathroom'], [['bed'], 'Bedroom'], [['oven', 'stove', 'refrigerator', 'dishwasher'], 'Kitchen'],
  [['washerdryer'], 'Laundry'], [['sofa', 'television', 'fireplace'], 'Living room'], [['table'], 'Dining room']];
const pretty = (label: string) => (Object.hasOwn(LABELS, label.toLowerCase()) ? LABELS[label.toLowerCase()] : undefined) ?? label.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase()).replace(/ (\w)/g, (_, c) => ' ' + c.toLowerCase());

/** A room's suggested name: a RoomPlan section label inside it, else what its objects say (a bed: Bedroom), else Room. */
export function roomName(poly: P2[], sections: CapSection[], objects: CapObject[]): { name: string; from: 'section' | 'objects' | 'default' } {
  const s = sections.find((x) => inPoly(x.at, poly));
  if (s) return { name: pretty(s.label), from: 'section' };
  const cats = new Set(objects.filter((o) => inPoly(o.at, poly)).map((o) => o.category.toLowerCase()));
  const hit = BY_OBJECT.find(([cs]) => cs.some((c) => cats.has(c)));
  return hit ? { name: hit[1], from: 'objects' } : { name: 'Room', from: 'default' };
}

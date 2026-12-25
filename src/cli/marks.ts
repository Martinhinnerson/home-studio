// Numbered visual references (#235, for #313): the legend a marked preview writes, resolving a number
// back to an id, and placing the number badges. Pure: no files, no DOM.
import type { Rect } from '../core/spec.ts';

export interface Mark { n: number; id: string; kind: string; name: string }
export interface MarkLegend {
  version: 1;
  view: 'plan' | 'elevation' | 'iso';
  revision: string;                 // the house file's, as inspect and edit --expect give it
  floor: string;                    // a floor id, or 'site'
  focus?: string;                   // iso only: the framing
  crop: Rect;                       // plan: metres x0,y0,x1,y1; elevation: metres along the face and above the floor; iso: image pixels
  wall?: string; side?: string;     // elevation only
  image: { file: string; width: number; height: number; bytes: number; sha256: string };
  marks: Mark[];
  unlabelled?: Unlabelled;
  collisions?: Collision[];         // --collisions: the marks are the things involved
  hidden?: { count: number; ids: string[] };   // iso: in the floor but not seen from the camera
  idmap?: { file: string; width: number; height: number; bytes: number; background: string; colours: Record<string, { id: string; kind: string; n?: number }> };
}
/** One thing overlapping or blocking another (preview --collisions). `n` are the marks of a and b (absent when not drawn). */
export interface Collision {
  kind: 'overlap' | 'door-swing' | 'walkway' | 'inside-wall';
  a: string; b: string | null;      // b null: a way that is too narrow by itself
  n: (number | null)[];
  metres: number | null;            // how deep the one is into the other (garden walkway: how much too narrow); null indoors for a walkway
  severity: 'high' | 'medium' | 'low';
  reason: string;
}
export interface Unlabelled { count: number; ids: string[]; hint: string }

export class MarkError extends Error {
  constructor(readonly code: 'invalid' | 'stale' | 'image' | 'unknown' | 'ambiguous', message: string) { super(message); }
}

/** What "move 7" means: the object numbered n in this image of this house revision. `revision` is the
 *  house's current one; `imageSha256`, when given, must be the image the legend was written for. */
export function resolveMark(legend: unknown, n: number, revision: string, imageSha256?: string): Mark & { floor: string } {
  const l = legend as Partial<MarkLegend> | null | undefined;
  if (!l || l.version !== 1 || typeof l.revision !== 'string' || !l.revision || typeof l.floor !== 'string' ||
      typeof l.image?.sha256 !== 'string' || !Array.isArray(l.marks)) {
    throw new MarkError('invalid', 'not a version 1 marks legend (write one with preview --marks)');
  }
  if (l.revision !== revision) {
    throw new MarkError('stale', `stale legend: it was drawn from revision ${l.revision}, the house is now ${revision || 'unknown'}. Render the marked view again`);
  }
  if (imageSha256 !== undefined && imageSha256 !== l.image.sha256) {
    throw new MarkError('image', `the legend belongs to a different image (${l.image.file}): use the legend written with the image you are looking at`);
  }
  const hits = l.marks.filter(m => m.n === n);
  if (hits.length !== 1) {
    const listed = l.marks.map(m => m.n).sort((a, b) => a - b);
    throw new MarkError('unknown', `no mark ${n} in this legend: ` +
      (listed.length ? `it labels ${listed.length} object(s), numbers ${listed[0]}..${listed.at(-1)}` : 'it labels nothing') +
      (l.unlabelled ? ` (${l.unlabelled.count} left unlabelled)` : ''));
  }
  const { id, kind, name } = hits[0];
  return { n, id, kind, name, floor: l.floor };
}

// --- badge placement, in image pixels ----------------------------------------------------------

export interface Target { key: string; anchor: [number, number]; box: Rect }
export interface Placed { at: [number, number]; leader: boolean }

const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
const area = (a: Rect) => Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]);

/** A spot for each target's badge (radius r), in the order given. A badge stays inside the image, never
 *  overlaps another badge and never hides more than a quarter of its own object; other objects, their
 *  centres and `avoid` boxes (room names) are kept clear where possible. A target with no spot is left out. */
export function placeBadges(targets: Target[], width: number, height: number, r: number, avoid: Rect[] = []): Map<string, Placed> {
  const out = new Map<string, Placed>();
  const taken: [number, number][] = [];
  for (const t of targets) {
    const [ax, ay] = t.anchor, [x0, y0, x1, y1] = t.box, g = r + 2;
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    const spots: [number, number][] = [[ax, ay],
      [mx, y0 - g], [mx, y1 + g], [x1 + g, my], [x0 - g, my],
      [x1 + g, y0 - g], [x0 - g, y0 - g], [x1 + g, y1 + g], [x0 - g, y1 + g]];
    for (const ring of [2.4, 3.8, 5.4, 7.5]) for (let i = 0; i < 12; i++) {
      const a = (i / 12) * 2 * Math.PI - Math.PI / 2;
      spots.push([ax + Math.cos(a) * ring * r, ay + Math.sin(a) * ring * r]);
    }
    let best: [number, number] | undefined, cost = Infinity;
    for (const [x, y] of spots) {
      if (x < r + 1 || y < r + 1 || x > width - r - 1 || y > height - r - 1) continue;
      if (taken.some(([u, v]) => Math.hypot(u - x, v - y) < 2 * r + 2)) continue;
      const badge: Rect = [x - r, y - r, x + r, y + r];
      const own = area(t.box) ? overlap(badge, t.box) / area(t.box) : 0;
      if (own > .25) continue;
      let c = Math.hypot(x - ax, y - ay) / r;
      for (const o of targets) {
        if (o === t) continue;
        if (Math.hypot(o.anchor[0] - x, o.anchor[1] - y) < r + 2) c += 12;
        if (area(o.box)) c += 8 * overlap(badge, o.box) / area(o.box) + 2 * overlap(badge, o.box) / area(badge);
      }
      for (const a of avoid) c += 10 * overlap(badge, a) / area(badge);
      if (c < cost - 1e-9) { cost = c; best = [x, y]; }
    }
    if (!best) continue;
    taken.push(best);
    out.set(t.key, { at: best, leader: Math.hypot(best[0] - ax, best[1] - ay) > 1 });
  }
  return out;
}

const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** A numbered badge (and, when it sits away from its object, a leader line to it), in image pixels. */
export function badgeSvg(n: number, p: Placed, anchor: [number, number], r: number, family: string): string {
  const [x, y] = p.at.map(v => Number(v.toFixed(1))), [ax, ay] = anchor.map(v => Number(v.toFixed(1)));
  const leader = p.leader ? `<path d="M${ax} ${ay}L${x} ${y}" stroke="#1b1b1b" stroke-width="1.5"/><circle cx="${ax}" cy="${ay}" r="2.5" fill="#1b1b1b"/>` : '';
  return `${leader}<circle cx="${x}" cy="${y}" r="${r}" fill="#ffe14d" stroke="#1b1b1b" stroke-width="1.5"/>` +
    `<text x="${x}" y="${y + 4}" text-anchor="middle" font-family="${esc(family)}" font-size="${n > 99 ? 9 : 11.5}" font-weight="bold" fill="#000000">${n}</text>`;
}

/** A distinct flat colour for the i-th object (0 based): an odd multiplier never repeats in 24 bits, nor gives black. */
export const idColour = (i: number) => '#' + (Math.imul(i + 1, 0x9e3779) & 0xffffff).toString(16).padStart(6, '0');

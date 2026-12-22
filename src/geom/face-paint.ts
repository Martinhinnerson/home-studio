// Painting one segment of a wall face (#47). Pure: takes a face's house-file value (a material, or a
// list of its material and bands) and returns the new one. Paint is a full-height band (no `z`) over
// the segment; bands with heights (tiles, a dado) stay after it, so they lie over the paint.
// Repainting a segment replaces its band, partly covered paint bands are clipped, paint bands sit side
// by side in order and merge when equal, a band in the face's own material goes, and paint covering
// the whole face becomes the face's material. Metres along the wall from its `from` point.

export type FaceValue = string | (string | Record<string, unknown>)[] | null | undefined;

export interface PaintSpan { a: number; b: number; length: number; whole?: boolean }

const EPS = 1e-3;
const round = (v: number) => Math.round(v * 1e4) / 1e4 + 0;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

interface Paint { material: string; lo: number; hi: number }

/** A paint band's span on a face `length` long: `offset` alone runs to the end, `width` alone from the start. */
function spanOf(e: Record<string, unknown>, length: number): [number, number] {
  const off = typeof e.offset === 'number' ? e.offset : null, width = typeof e.width === 'number' ? e.width : null;
  const lo = off ?? 0, hi = width === null ? length : lo + width;
  return [Math.max(0, lo), Math.min(length, hi)];
}

function bandOf(p: Paint, length: number): Record<string, unknown> {
  const b: Record<string, unknown> = { material: p.material };
  const start = p.lo <= EPS, end = p.hi >= length - EPS;
  if (!start) b.offset = round(p.lo);
  if (!end) b.width = round(p.hi - (start ? 0 : p.lo));
  return b;
}

/** The face's value after painting `span` with `material`. */
export function paintFace(value: FaceValue, span: PaintSpan, material: string, preserveHeightBands = false): FaceValue {
  const length = span.length;
  if (span.whole || (span.a <= EPS && span.b >= length - EPS)) {
    const bands = preserveHeightBands && Array.isArray(value) ? value.filter((e) => isObj(e) && e.z !== undefined) : [];
    return bands.length ? [material, ...bands] : material;
  }
  const list = value == null ? [] : Array.isArray(value) ? value : [value];
  let base: string | null = null;
  const paint: Paint[] = [], others: Record<string, unknown>[] = [];
  for (const e of list) {
    if (typeof e === 'string') { if (e.trim()) base = e; continue; }
    if (!isObj(e)) continue;
    if (e.z === undefined && typeof e.material === 'string') {
      const keys = Object.keys(e).filter((k) => !['material', 'offset', 'width'].includes(k));
      if (!keys.length) { const [lo, hi] = spanOf(e, length); if (hi - lo > EPS) paint.push({ material: e.material, lo, hi }); continue; }
    }
    others.push(e);
  }
  // hand-written paint bands lying over each other: keep their order, put the new one last
  const sorted = [...paint].sort((p, q) => p.lo - q.lo);
  const overlapping = sorted.some((p, k) => k > 0 && p.lo < sorted[k - 1].hi - EPS);
  const a = Math.max(0, span.a), b = Math.min(length, span.b);
  let out: Paint[];
  if (overlapping) out = [...paint, { material, lo: a, hi: b }];
  else {
    out = [];
    for (const p of sorted) {
      if (p.hi <= a + EPS || p.lo >= b - EPS) { out.push(p); continue; }
      if (p.lo < a - EPS) out.push({ ...p, hi: a });
      if (p.hi > b + EPS) out.push({ ...p, lo: b });
    }
    out.push({ material, lo: a, hi: b });
    out.sort((p, q) => p.lo - q.lo);
    const merged: Paint[] = [];
    for (const p of out) {
      const last = merged[merged.length - 1];
      if (last && last.material === p.material && p.lo <= last.hi + EPS) last.hi = Math.max(last.hi, p.hi);
      else merged.push({ ...p });
    }
    out = merged.filter((p) => p.material !== base);
    const all = out.length === 1 && out[0].lo <= EPS && out[0].hi >= length - EPS;
    if (all) { base = out[0].material; out = []; }
  }
  const result: (string | Record<string, unknown>)[] = [...(base ? [base] : []), ...out.map((p) => bandOf(p, length)), ...others];
  if (!result.length) return undefined;
  if (result.length === 1 && typeof result[0] === 'string') return result[0];
  return result;
}

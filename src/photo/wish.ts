// What the editor asks for when it renders a picture (#823): made by the page (picture-panel.ts), read again by the
// server (photo-api.ts), which takes nothing on trust.
export interface PhotoWish {
  /** where to stand and look, in house metres; none: where the house shows best */
  camera?: { position: [number, number, number]; target: [number, number, number]; fov: number };
  /** the sun as it is then at the house's place; none: a good sun for the view */
  sun?: { date: string; minutes: number };
  width: number; height: number; samples: number;
}

/** Pictures of the same number of dots, whatever their shape. */
export const SIZES = { quick: { dots: 960 * 540, samples: 16 }, full: { dots: 1920 * 1080, samples: 32 } } as const;
export type SizeName = keyof typeof SIZES;
export function shapeOf(size: SizeName, aspect: number): { width: number; height: number; samples: number } {
  const a = Math.min(2.4, Math.max(0.5, Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9)), { dots, samples } = SIZES[size];
  const even = (v: number) => Math.round(v / 2) * 2;
  return { width: even(Math.sqrt(dots * a)), height: even(Math.sqrt(dots / a)), samples };
}

const triple = (v: unknown): [number, number, number] | null => (Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Math.abs(x) < 1e5) ? [v[0], v[1], v[2]] : null);

/** The wish as it may be, or null: anything else in it is dropped. */
export function readWish(v: unknown): PhotoWish | null {
  const w = v as any, whole = (n: unknown, lo: number, hi: number): n is number => Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi;
  if (!w || typeof w !== 'object' || !whole(w.width, 64, 3840) || !whole(w.height, 64, 3840) || w.width % 2 || w.height % 2 || w.width * w.height > 2_200_000 || !whole(w.samples, 1, 64)) return null;
  const out: PhotoWish = { width: w.width, height: w.height, samples: w.samples };
  if (w.camera !== undefined) {
    const position = triple(w.camera?.position), target = triple(w.camera?.target), fov = w.camera?.fov;
    if (!position || !target || typeof fov !== 'number' || !(fov >= 5 && fov <= 100) || Math.hypot(position[0] - target[0], position[1] - target[1]) < 0.01) return null;
    out.camera = { position, target, fov };
  }
  if (w.sun !== undefined) {
    if (typeof w.sun?.date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(w.sun.date) || Number.isNaN(Date.parse(w.sun.date)) || !whole(w.sun.minutes, 0, 1439)) return null;
    out.sun = { date: w.sun.date, minutes: w.sun.minutes };
  }
  return out;
}

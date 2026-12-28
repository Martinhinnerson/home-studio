// What the editor asks for when it renders a picture (#823): made by the page (picture-panel.ts), read again by the
// server (photo-api.ts), which takes nothing on trust.
export interface PhotoWish {
  /** where to stand and look, in house metres; none: where the house shows best */
  camera?: { position: [number, number, number]; target: [number, number, number]; fov: number };
  /** the sun as it is then at the house's place; none: a good sun for the view */
  sun?: { date: string; minutes: number };
  /** what the 3D view shows, when the picture is of that view; none: the whole house (shown.ts) */
  shown?: PhotoShown;
  width: number; height: number; samples: number;
}
/** What the editor's 3D view shows (photo-shown.ts takes it from the viewport). */
export interface PhotoShown {
  /** the floor looked at, by id */
  floor: string;
  /** the whole plot or the roof level: the house closed */
  outside: boolean;
  /** the floor alone, without the floors below and the garden */
  alone: boolean;
  /** walls whole; otherwise cut at the floor's cut */
  whole: boolean;
  hiddenBuildings: string[];
  /** hidden objects, by uid and place in the file (object-states.ts) */
  hidden: string[];
  /** where the building on screen stands, when it has a place of its own: `lowered` and `doors` are in its metres */
  frame?: { at: [number, number]; rot: number };
  /** walls folded down towards the camera: what is not drawn in each, [x0, y0, x1, y1, z0, z1] */
  lowered: [number, number, number, number, number, number][];
  /** doors kept low in those walls, by where each stands */
  doors: [number, number, number][];
}

/** Sizes with a name; `view` has the shape of the drawing, `own` is typed. */
export const SIZES = { small: [1280, 720], full: [1920, 1080], large: [3840, 2160], square: [1440, 1440], portrait: [1080, 1920] } as const;
export type SizeName = keyof typeof SIZES | 'view' | 'own';
/** How many light paths each dot gets. Every picture is smoothed afterwards, so few already look clean: more keep fine detail. */
export const QUALITIES = { draft: 8, normal: 32, high: 96 } as const;
export type Quality = keyof typeof QUALITIES;
export const SIDE = { min: 64, max: 3840 }, MAX_DOTS = 3840 * 2160;

/** The shape of the drawing, with as many dots as a full-size picture. */
export function viewSize(aspect: number): [number, number] {
  const a = Math.min(2.4, Math.max(0.5, Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9)), dots = 1920 * 1080;
  const even = (v: number) => Math.round(v / 2) * 2;
  return [even(Math.sqrt(dots * a)), even(Math.sqrt(dots / a))];
}
/** A typed size as it can be rendered (even numbers), or null. */
export function ownSize(width: number, height: number): [number, number] | null {
  const ok = (v: number) => Number.isInteger(v) && v >= SIDE.min && v <= SIDE.max;
  return ok(width) && ok(height) && width * height <= MAX_DOTS ? [width & ~1, height & ~1] : null;
}
/** The field of view (up and down, degrees) that keeps all that a view of another shape shows. */
export function fovFor(fov: number, viewAspect: number, aspect: number): number {
  const wider = viewAspect / aspect;
  return wider > 1.01 ? Math.min(100, (Math.atan(Math.tan((fov * Math.PI) / 360) * wider) * 360) / Math.PI) : fov;
}
/** About how many seconds a picture takes: measured on an M2 with a small house. `pace` is how this house compares. */
export const guessSeconds = (width: number, height: number, samples: number, pace = 1): number => (3 + (0.4 * width * height * samples) / 1e6) * pace;

/** When a picture is stopped: far beyond the guess, as a large house on a slower Mac may need, but never without end. */
export const limitMinutes = (width: number, height: number, samples: number): number => Math.min(60, Math.max(20, (8 * guessSeconds(width, height, samples)) / 60));

/** What was last chosen for a house, as kept in this browser. */
export interface Kept { size: SizeName; quality: Quality; width: number; height: number; pace: number }
export function readKept(raw: string | null): Kept {
  let v: any = null;
  try { v = JSON.parse(raw ?? 'null'); } catch { /* not ours */ }
  const own = ownSize(v?.width, v?.height) ?? [1920, 1080], size = v?.size;
  return {
    size: size === 'view' || size === 'own' || (typeof size === 'string' && Object.hasOwn(SIZES, size)) ? size : 'view',
    quality: typeof v?.quality === 'string' && Object.hasOwn(QUALITIES, v.quality) ? v.quality : 'normal',
    width: own[0], height: own[1], pace: typeof v?.pace === 'number' && v.pace >= 0.1 && v.pace <= 20 ? v.pace : 1,
  };
}

const triple = (v: unknown): [number, number, number] | null => (Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Math.abs(x) < 1e5) ? [v[0], v[1], v[2]] : null);

const numbers = (v: unknown, n: number): v is number[] => Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Math.abs(x) < 1e5);
const list = <T>(v: unknown, most: number, ok: (x: unknown) => boolean): T[] | null => (Array.isArray(v) && v.length <= most && v.every(ok) ? (v as T[]) : null);
const name = (x: unknown): boolean => typeof x === 'string' && x.length <= 200;

function readShown(v: any): PhotoShown | null {
  if (!v || typeof v !== 'object' || !name(v.floor) || [v.outside, v.alone, v.whole].some((b) => typeof b !== 'boolean')) return null;
  const hiddenBuildings = list<string>(v.hiddenBuildings, 100, name), hidden = list<string>(v.hidden, 20_000, name);
  const lowered = list<PhotoShown['lowered'][number]>(v.lowered, 64, (b) => numbers(b, 6)), doors = list<PhotoShown['doors'][number]>(v.doors, 500, (p) => numbers(p, 3));
  if (!hiddenBuildings || !hidden || !lowered || !doors || (v.frame !== undefined && !(numbers(v.frame?.at, 2) && numbers([v.frame.rot], 1)))) return null;
  return { floor: v.floor, outside: v.outside, alone: v.alone, whole: v.whole, hiddenBuildings, hidden, lowered, doors, ...(v.frame ? { frame: { at: [v.frame.at[0], v.frame.at[1]], rot: v.frame.rot } } : {}) };
}

/** The wish as it may be, or null: anything else in it is dropped. */
export function readWish(v: unknown): PhotoWish | null {
  const w = v as any, whole = (n: unknown, lo: number, hi: number): n is number => Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi;
  if (!w || typeof w !== 'object' || !whole(w.width, SIDE.min, SIDE.max) || !whole(w.height, SIDE.min, SIDE.max) || w.width % 2 || w.height % 2 || w.width * w.height > MAX_DOTS || !whole(w.samples, 1, QUALITIES.high)) return null;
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
  if (w.shown !== undefined) {
    const shown = readShown(w.shown);
    if (!shown) return null;
    out.shown = shown;
  }
  return out;
}

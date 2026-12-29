// The aerial photos of Lantmäteriet's picture catalogue (#929, `geo fetch-photo`): which photos an answer lists, whether
// the trees had leaves, and turning the files' pixels into a picture in the model's own frame. The asking is in
// src/cli/geo-photo.ts. Pure: nothing leaves the computer. What is known of the files: docs/map-sources.md.
import type { P2, Rect } from '../core/spec.ts';
import type { PictureWindow } from './cog-window.ts';
import { isPhotoCollection } from './lantmateriet.ts';

/** `soon`: near the days when leaves come out or fall. `unknown`: the catalogue has only the year. */
export type Leaves = 'off' | 'on' | 'soon' | 'unknown';
export interface PhotoTile { id: string; href: string; /** what the file covers, SWEREF 99 TM */ box?: Rect }
export interface AerialPhoto {
  /** the catalogue's collection, one a district and year */
  collection: string; year: number; /** the day, when it is known */ date?: string;
  colour: boolean; /** metres a pixel */ pixel: number; leaves: Leaves; tiles: PhotoTile[];
  /** how much of the box the files cover, 0 to 1 */
  covers: number;
}

const DAY = 86400000;
/** Whether trees with leaves stand green on a day in Sweden: guessed from the date and how far north it is. Leaves come
 *  out about 1 May in the far south and 4 June in the far north, and are down again from late to early October. */
export function leavesOn(date: string, lat: number): Leaves {
  const t = Date.parse(date.slice(0, 10));
  if (!Number.isFinite(t)) return 'unknown';
  const day = (t - Date.UTC(new Date(t).getUTCFullYear(), 0, 1)) / DAY + 1, north = Math.max(0, Math.min(12, lat - 56));
  const out = 121 + 3.1 * north, down = 298 - 2.2 * north;
  return day < out - 7 || day > down + 7 ? 'off' : day > out + 7 && day < down - 14 ? 'on' : 'soon';
}

const isBox = (v: unknown): v is Rect => Array.isArray(v) && v.length === 4 && v.every(Number.isFinite);
/** The share of a box that boxes cover, by a grid of points. */
export function covered(box: Rect, by: (Rect | undefined)[], n = 9): number {
  let hit = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x = box[0] + ((box[2] - box[0]) * i) / (n - 1), y = box[1] + ((box[3] - box[1]) * j) / (n - 1);
    if (by.some((b) => !b || (x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]))) hit++;
  }
  return hit / (n * n);
}

/** The photos among the catalogue's items, the newest first: files of one collection, kind and pixel size are one photo.
 *  Infrared photos and the photos of the surface model are left out. `box` in SWEREF 99 TM. */
export function photosIn(items: readonly { id?: unknown; collection?: unknown; properties?: Record<string, any>; assets?: Record<string, any> }[], box: Rect, lat: number, base: string): AerialPhoto[] {
  const found = new Map<string, AerialPhoto>();
  for (const it of items) {
    const p = it.properties ?? {}, href = it.assets?.data?.href, kind = String(p.spektraltyp ?? '').toLowerCase(), pixel = Number(p.upplosning);
    if (!isPhotoCollection(it.collection) || typeof href !== 'string' || !['rgb', 'rgbi', 'gra', 'pan'].includes(kind) || !(pixel > 0)) continue;
    const time = typeof p.datetime === 'string' ? p.datetime : '', year = Number(p.flygar) || Number(time.slice(0, 4)) || 0;
    const date = /^\d{4}-\d\d-\d\d/.test(time) && !/^\d{4}-01-01T00:00:00/.test(time) ? time.slice(0, 10) : undefined;      // 1 January: only the year is known
    const key = `${it.collection}|${kind}|${pixel}`;
    let photo = found.get(key);
    if (!photo) found.set(key, photo = { collection: it.collection as string, year, ...(date ? { date } : {}), colour: kind.startsWith('rgb'), pixel, leaves: date ? leavesOn(date, lat) : 'unknown', tiles: [], covers: 0 });
    const own = p['proj:code'] === undefined || p['proj:code'] === 'EPSG:3006' ? it.assets?.data?.['proj:bbox'] ?? p['proj:bbox'] : undefined;
    photo.tiles.push({ id: String(it.id ?? href), href: new URL(href, base + '/').href, ...(isBox(own) ? { box: own } : {}) });
  }
  const out = [...found.values()];
  for (const p of out) p.covers = covered(box, p.tiles.map((t) => t.box));
  return out.filter((p) => p.covers > 0).sort((a, b) => b.year - a.year || (b.date ?? '').localeCompare(a.date ?? '') || a.pixel - b.pixel);
}

/** The photo to take: in colour and over the whole box when there is one, else the best of what there is; the newest. */
export function choosePhoto(all: AerialPhoto[], want: { leaves?: 'on' | 'off'; year?: number }): { photo: AerialPhoto; warnings: string[] } | null {
  const best = (list: AerialPhoto[]) => list.find((p) => p.colour && p.covers > 0.99) ?? list.find((p) => p.colour) ?? list.find((p) => p.covers > 0.99) ?? list[0];
  const those = want.year ? all.filter((p) => p.year === want.year) : all, warnings: string[] = [];
  let photo = best(want.leaves ? those.filter((p) => p.leaves === want.leaves) : those);
  if (!photo && want.leaves) {
    photo = best(those.filter((p) => p.leaves === 'soon'));
    if (photo) warnings.push(`no photo is surely with leaves ${want.leaves}: this one is from ${photo.date}, when leaves come out or fall. Look at it`);
  }
  if (!photo) return null;
  if (photo.covers <= 0.99) warnings.push(`the photo covers about ${Math.round(photo.covers * 100)} % of the box`);
  return { photo, warnings };
}

/** The most pixels that are read from the files, and the size of the picture that is made. */
export const MOST_READ = 40_000_000, MOST_SIDE = 4096, MOST_PIXELS = 12_000_000;
/** Metres a pixel of the picture: the photo's own, coarser when that would be too many. */
export const pixelFor = (w: number, h: number, own: number): number => Math.max(own, Math.max(w, h) / MOST_SIDE, Math.sqrt((w * h) / MOST_PIXELS));

/** The windows as one picture in the model's frame: `width` by `height` pixels of `step` metres round `centre`, the
 *  model's +y up. `toFile` gives a model point in the files' system. Where no file has a picture (black, as the product
 *  marks it) it is white. Returns the pixels (4 bytes each) and the share that has a picture. */
export function inModelFrame(windows: readonly PictureWindow[], centre: P2, width: number, height: number, step: number, toFile: (p: P2) => P2): { rgba: Uint8Array; filled: number } {
  const rgba = new Uint8Array(width * height * 4).fill(255), left = centre[0] - (width * step) / 2, top = centre[1] + (height * step) / 2;
  const fine = Math.min(...windows.map((w) => w.dx)), n = Math.max(1, Math.min(8, Math.ceil(step / fine - 0.05)));      // several looks a pixel when it is coarser
  const sum = [0, 0, 0], one = [0, 0, 0];
  let filled = 0;
  const line = (y: number) => { const a = toFile([left, y]), b = toFile([left + width * step, y]); return [a[0], a[1], (b[0] - a[0]) / (width * step), (b[1] - a[1]) / (width * step)] as const; };
  for (let r = 0; r < height; r++) {
    // a row of the model is a straight line in the files' system to a millimetre: only its ends are converted
    const lines = Array.from({ length: n }, (_, k) => line(top - (r + (k + 0.5) / n) * step));
    for (let c = 0; c < width; c++) {
      let hits = 0;
      sum[0] = sum[1] = sum[2] = 0;
      for (const [x0, y0, ux, uy] of lines) for (let k = 0; k < n; k++) {
        const d = (c + (k + 0.5) / n) * step, x = x0 + ux * d, y = y0 + uy * d;
        for (const w of windows) if (sample(w, (x - w.west) / w.dx, (w.north - y) / w.dy, one)) { sum[0]! += one[0]!; sum[1]! += one[1]!; sum[2]! += one[2]!; hits++; break; }
      }
      if (!hits) continue;
      const o = (r * width + c) * 4;
      for (let k = 0; k < 3; k++) rgba[o + k] = Math.round(sum[k]! / hits);
      filled++;
    }
  }
  return { rgba, filled: filled / (width * height) };
}

/** The colour at a place in a window (in its pixels, whole numbers in their middles), between the four pixels round it.
 *  False off the window and where the file has no picture (every band 0). */
function sample(w: PictureWindow, fx: number, fy: number, out: number[]): boolean {
  if (fx < -0.5 || fy < -0.5 || fx > w.width - 0.5 || fy > w.height - 0.5) return false;
  const i = Math.max(0, Math.min(w.width - 1, Math.floor(fx))), j = Math.max(0, Math.min(w.height - 1, Math.floor(fy)));
  const i1 = Math.min(w.width - 1, i + 1), j1 = Math.min(w.height - 1, j + 1), tx = Math.max(0, Math.min(1, fx - i)), ty = Math.max(0, Math.min(1, fy - j));
  const n = w.samples, bands = n >= 3 ? 3 : 1;
  let weight = 0;
  out[0] = out[1] = out[2] = 0;
  for (let q = 0; q < 4; q++) {
    const share = (q & 1 ? tx : 1 - tx) * (q & 2 ? ty : 1 - ty);
    if (share <= 0) continue;
    const at = ((q & 2 ? j1 : j) * w.width + (q & 1 ? i1 : i)) * n;
    let any = 0;
    for (let k = 0; k < bands; k++) any |= w.data[at + k]!;
    if (!any) continue;
    weight += share;
    for (let k = 0; k < 3; k++) out[k]! += share * w.data[at + (bands === 3 ? k : 0)]!;
  }
  if (weight < 0.5) return false;
  for (let k = 0; k < 3; k++) out[k]! /= weight;
  return true;
}

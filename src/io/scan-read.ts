// A room scan picked or dropped in the editor (#389): is it one the importer reads, and are its numbers those of a house?
// The importer itself is capture-import.ts and roomplan.ts. Pure: text in, a Capture or a ScanError out.
import { CaptureError, parseCapture, type Capture } from './capture-import.ts';
import { isRoomPlan } from './roomplan.ts';

export const SCAN_FILE = /\.json$/i;
/** Scans in formats nothing here reads: named, so that the answer can say what to do. */
export const OTHER_SCAN = /\.(usdz|ply|e57|las|laz|pts|xyz)$/i;
export const SCAN_LIMITS = { bytes: 30 * 1024 * 1024, walls: 300, things: 3000, storeys: 8, metres: 500, height: 30 };
export const SCAN_REFUSALS = {
  big: 'This room scan is too big to read.',
  other: 'This kind of scan cannot be read. In the scanning app, export the room as JSON (Apple RoomPlan) and open that file.',
  text: 'This file is damaged or is no room scan.',
  unknown: 'This is not a room scan that can be read. Apple RoomPlan scans saved as JSON can.',
  damaged: 'This room scan is damaged: something in it has no usable place or size.',
  empty: 'There are no walls in this room scan.',
  size: 'The room scan has impossible measurements.',
} as const;
export class ScanError extends Error {
  constructor(readonly key: keyof typeof SCAN_REFUSALS) { super(SCAN_REFUSALS[key]); this.name = 'ScanError'; }
}

/** What the scan is called in the house file, in place of the file's name (which may say whose home it is). */
const SOURCE = 'room scan';

/** Reads a room scan. Throws ScanError for anything else. */
export function readScan(text: string): Capture {
  if (text.length > SCAN_LIMITS.bytes) throw new ScanError('big');
  let j: any;
  try { j = JSON.parse(text); } catch { throw new ScanError('text'); }
  const plan = isRoomPlan(j);
  if (!plan && !(j && typeof j === 'object' && j.format === 'room-scan')) {
    const looks = j && typeof j === 'object' && !Array.isArray(j) && (Array.isArray(j.walls) || Array.isArray(j.rooms)) && ['doors', 'windows', 'objects', 'sections'].some((k) => Array.isArray(j[k]) || j.rooms?.some?.((r: any) => Array.isArray(r?.[k])));
    throw new ScanError(looks ? 'empty' : 'unknown');
  }
  // counted before the walls are compared with each other
  const lists = [j, ...(Array.isArray(j.rooms) ? j.rooms : [])].map((r) => ['walls', 'doors', 'windows', 'openings', 'objects'].map((k) => (Array.isArray(r?.[k]) ? r[k].length : 0)));
  if (lists.some((l) => l[0]! > SCAN_LIMITS.walls * 2) || lists.flat().reduce((a, b) => a + b, 0) > SCAN_LIMITS.things * 2) throw new ScanError('big');
  let cap: Capture;
  try { cap = parseCapture(text, { file: SOURCE }); } catch (e) {
    if (Array.isArray(j.walls) && !j.walls.length && !plan) throw new ScanError('empty');
    if (e instanceof CaptureError || e instanceof TypeError) throw new ScanError('damaged');
    throw e;
  }
  const things = [...cap.walls, ...cap.openings, ...cap.objects];
  if (cap.walls.length > SCAN_LIMITS.walls || things.length > SCAN_LIMITS.things) throw new ScanError('big');
  const storeys = new Set(things.map((x) => x.story ?? 0));
  const far = (v: number) => !(Math.abs(v) <= SCAN_LIMITS.metres), tall = (v: number | undefined) => v !== undefined && !(v >= 0 && v <= SCAN_LIMITS.height);
  if (storeys.size > SCAN_LIMITS.storeys || cap.walls.some((w) => [...w.from, ...w.to].some(far) || tall(w.height) || (w.thickness ?? 0) > 2 || (w.height ?? 2.5) < 0.3)
    || cap.openings.some((o) => o.at.some(far) || !(o.width > 0.05 && o.width < 50) || tall(o.height) || tall(o.sill))
    || cap.objects.some((o) => o.at.some(far) || o.size.some((v) => !(v >= 0 && v <= SCAN_LIMITS.height)))) throw new ScanError('size');
  return cap;
}

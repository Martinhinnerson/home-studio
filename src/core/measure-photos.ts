// Photos of a measurement session (#390). A photo given to `measure record --photo FILE` is copied into the private
// sidecar folder `<house>.measure/photos/<sha256>.<ext>` and the log stores that file name (the content hash), so the
// same photo is kept once, a renamed or moved original does not matter, and the log never holds a path of the
// owner's machine. The folder is private like the #263 records: no build, export or viewer reads it, and `pack`
// leaves it out unless `--private` is given. Photos are evidence, not input: a photo-only reading changes no mark.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { extname, join } from 'node:path';
import { MeasureError, namedReadings, type Measurement, type Session } from './measure.ts';
import { openProject } from '../io/project.ts';

/** The private folder next to the house file: `<house>.measure/` (its `photos/` holds the images). */
export const privateDir = (house: string) => openProject(house).paths.measureDir;
export const photosDir = (house: string) => openProject(house).paths.photos;
export const PHOTO_NAME = /^[0-9a-f]{64}\.[a-z0-9]{1,5}$/;

/** Copies `file` into the photo folder (atomically: temp name, then rename) and returns its log name `<sha256>.<ext>`. */
export function storePhoto(house: string, file: string): string {
  if (!existsSync(file)) throw new MeasureError(`photo: no such file: ${file}`);
  const bytes = readFileSync(file);
  if (!bytes.length) throw new MeasureError(`photo: ${file} is empty`);
  const ext = extname(file).slice(1).toLowerCase();
  if (!/^[a-z0-9]{1,5}$/.test(ext)) throw new MeasureError(`photo: ${file} needs a short file extension (jpg, png, heic ...)`);
  const name = `${createHash('sha256').update(bytes).digest('hex')}.${ext}`;
  const dir = photosDir(house), dest = join(dir, name);
  if (!existsSync(dest)) {
    mkdirSync(dir, { recursive: true });
    const tmp = `${dest}.${process.pid}.tmp`;
    copyFileSync(file, tmp); renameSync(tmp, dest);
  }
  return name;
}

export interface PhotoRef { target: string; what: string; photo: string; path: string; present: boolean; source: string; taken_at: string; note?: string }

/** The photos logged for a target (a stable id or room key; every quantity of it unless `what` is given), oldest first. With the
 *  house (`raw`) a wall without an id is followed to its place now, and what cannot be told is left out (#616). */
export function listPhotos(house: string, s: Session, target: string, what?: string, raw?: any): PhotoRef[] {
  const name = raw && new Map(namedReadings(raw, s).map((x) => [x.measurement, x.name]));
  return s.measurements
    .filter((m: Measurement) => m.photo && (name ? name.get(m) === target || (!m.place && m.target === target) : m.target === target) && (!what || m.what === what))
    .map((m) => ({ target: m.target, what: m.what, photo: m.photo!, path: join(photosDir(house), m.photo!), present: PHOTO_NAME.test(m.photo!) && existsSync(join(photosDir(house), m.photo!)), source: m.source, taken_at: m.taken_at, ...(m.note ? { note: m.note } : {}) }));
}

/** Names in the photo folder (for pack --private and checks). */
export const photoFiles = (house: string): string[] => (existsSync(photosDir(house)) ? readdirSync(photosDir(house)).filter((n) => PHOTO_NAME.test(n)) : []);

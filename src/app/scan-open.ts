// A room scan (#389) picked or dropped in the editor: read here on this computer, never sent anywhere. With a house open
// tool-scan.ts reviews it against the house; without one it becomes a new house, with a report of what came in. Neither
// the file's name nor its place goes into the house file. Names from the scan are set as text, never as markup.
import { houseOfScan, type Say, type ScannedHouse, type ScanThing } from '../core/scan-review.ts';
import type { Capture } from '../io/capture-import.ts';
import { OTHER_SCAN, readScan, SCAN_LIMITS, SCAN_REFUSALS, ScanError } from '../io/scan-read.ts';
import { FileRefused } from './file-problem.ts';
import { msg, t, tn } from './i18n.ts';
import { importReport } from './import-report.ts';
import { plainRefusal } from './refusals.ts';
import { outerNote } from './trace-review.ts';

export interface ScanFile { name: string; cap: Capture }

/** The reader's own texts, for the language check (test/app-i18n.test.ts); test/scan-review.test.ts keeps the list whole. */
export const SCAN_WORDS = [
  msg('This room scan is too big to read.'), msg('This kind of scan cannot be read. In the scanning app, export the room as JSON (Apple RoomPlan) and open that file.'),
  msg('This file is damaged or is no room scan.'), msg('This is not a room scan that can be read. Apple RoomPlan scans saved as JSON can.'),
  msg('This room scan is damaged: something in it has no usable place or size.'), msg('There are no walls in this room scan.'), msg('The room scan has impossible measurements.'),
];
/** What a scan calls rooms and things, in the editor's words. */
const NAMES: Record<string, string> = {
  'Living room': t('Living room'), Bedroom: t('Bedroom'), Bathroom: t('Bathroom'), Kitchen: t('Kitchen'), 'Dining room': t('Dining room'), Hall: t('Hall'), Office: t('Office'), Laundry: t('Laundry'),
  Garage: t('Garage'), Closet: t('Closet'), Toilet: t('Toilet'), Room: t('Room'),
  sofa: t('Sofa'), couch: t('Sofa'), bed: t('Bed'), table: t('Table'), 'dining table': t('Table'), 'coffee table': t('Table'), chair: t('Chair'), storage: t('Storage'), refrigerator: t('Fridge'), fridge: t('Fridge'), stove: t('Stove'), oven: t('Oven'),
  dishwasher: t('Dishwasher'), washerdryer: t('Washing machine'), sink: t('Sink'), toilet: t('Toilet'), bathtub: t('Bathtub'), fireplace: t('Fireplace'), television: t('TV'), tv: t('TV'), stairs: t('Stairs'),
};
export const say: Say = (word, n = 1) => (word === 'storey' ? (n === 1 ? t('Ground floor') : n === 2 ? t('Upper floor') : t('Floor {n}', { n })) : Object.hasOwn(NAMES, word) ? NAMES[word]! : word.slice(0, 60));

/** What to do about a refused scan (#703). */
const nextStep = (key: keyof typeof SCAN_REFUSALS): string => (key === 'other' ? '' : key === 'big' ? t('Scan fewer rooms at a time.')
  : key === 'empty' ? t('Scan the room again, so that the app sees the walls.') : t('Export the scan again from the scanning app, or pick another file.'));

/** Reads the picked or dropped file. Throws an Error that says in the editor's language why it cannot be used. */
export async function readScanFile(file: File): Promise<ScanFile> {
  try {
    if (OTHER_SCAN.test(file.name)) throw new ScanError('other');
    if (file.size > SCAN_LIMITS.bytes) throw new ScanError('big');
    return { name: file.name.replace(/\.json$/i, ''), cap: readScan(await file.text()) };
  } catch (e) {
    if (e instanceof ScanError) throw new FileRefused(file.name, t(SCAN_REFUSALS[e.key]), nextStep(e.key));
    throw e;
  }
}

/** "4 walls", "1 door": things counted by kind. */
export function counted(things: ScanThing[]): string[] {
  const n = (test: (x: ScanThing) => boolean) => things.filter(test).length, kind = (k: string) => n((x) => x.s.kind === k), opening = (k: string) => n((x) => x.s.kind === 'opening' && x.s.data.kind === k);
  const list: [n: number, one: string, many: string][] = [[kind('floor'), msg('{n} floor'), msg('{n} floors')], [kind('wall'), msg('{n} wall'), msg('{n} walls')], [opening('door'), msg('{n} door'), msg('{n} doors')],
    [opening('window'), msg('{n} window'), msg('{n} windows')], [opening('open'), msg('{n} open passage'), msg('{n} open passages')], [kind('room'), msg('{n} room'), msg('{n} rooms')]];
  return [...list.filter(([k]) => k).map(([k, one, many]) => tn(k, one, many)),
    ...(kind('object') ? [tn(kind('object'), '{n} piece of furniture', '{n} pieces of furniture')] : [])];
}
/** What the scan itself could not give, from the importer's warnings. */
export function lost(warnings: string[]): { changed: string[]; out: string[] } {
  const n = (re: RegExp) => new Set(warnings.filter((w) => re.test(w))).size, curved = n(/: curved; /), short = n(/: shorter than 5 cm/), loose = n(/: no wall under it/);
  return { changed: curved ? [tn(curved, '{n} curved wall was made straight.', '{n} curved walls were made straight.')] : [],
    out: [...(short ? [tn(short, '{n} wall only a few centimetres long', '{n} walls only a few centimetres long')] : []), ...(loose ? [tn(loose, '{n} door, window or passage that has no place in a wall', '{n} doors, windows or passages that have no place in a wall')] : [])] };
}
export const refusedLine = (r: { thing: ScanThing; why: string }): string => `${thingName(r.thing)}: ${plainRefusal(r.why)}`;

/** A thing in a few words: "Door", "Living room". */
export function thingName(x: ScanThing): string {
  const D = x.s.data;
  if (x.s.kind === 'wall') return D.outer ? t('Outer wall') : t('Wall');
  if (x.s.kind === 'opening') return D.kind === 'door' ? t('Door') : D.kind === 'window' ? t('Window') : t('Opening');
  if (x.s.kind === 'floor') return x.state === 'new' ? t('New floor') : t('Ceiling height');
  return String(D.name);
}

export const scanHouse = (scan: ScanFile): ScannedHouse => houseOfScan(scan.cap, scan.name.trim().slice(0, 80) || t('House'), say);

/** What became of the scan as a house of its own. */
export function scanReport(scan: ScanFile, made: ScannedHouse): void {
  const gone = new Set(made.refused.map((r) => r.thing.key)), came = made.things.filter((x) => !gone.has(x.key)), { changed, out } = lost(made.warnings);
  const unsure = came.filter((x) => x.notes.includes('unsure')).length;
  if (Math.abs(made.turned) >= 0.5) changed.unshift(t('The scan was turned {deg}° so that its walls run straight on the plan.', { deg: Math.round(made.turned) }));
  if (made.thin) changed.push(t('A scan sees only the faces of walls: one that was not scanned from both sides got the usual thickness.'));
  if (made.outside?.unmarked.length) changed.push(outerNote(made.outside));
  if (unsure) changed.push(tn(unsure, 'The scan was unsure of {n} thing. Check it.', 'The scan was unsure of {n} things. Check them.'));
  const floors = new Set(['ground', ...came.map((x) => x.floor)]).size, rest = counted(came.filter((x) => x.s.kind !== 'floor'));
  importReport(t('{name} from a room scan', { name: scan.name }), [tn(floors, '{n} floor', '{n} floors'), ...rest], changed, [...out, ...made.refused.map(refusedLine)]);
}

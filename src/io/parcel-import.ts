// Bringing a property line in from a file (#255, #653): what `import-parcel` and the editor's "Bring in from a file…"
// share. Pure: no file access, nothing leaves the computer. Only the corners in the house's own metres are written,
// never the file's coordinates, its names or its properties.
import type { HouseDocument } from '../core/document.ts';
import type { P2, Parcel } from '../core/spec.ts';
import { detectUnits, openRing, toLocal, UNIT_FACTOR, type Registration, type Units } from './registration.ts';

/** Writes an outline from `importParcel`: the corners and the copy that tells hand edits apart at the next import.
 *  Setbacks stay as they are, but for those of sides the new line no longer has (the file would not load). */
export function writeImportedParcel(doc: HouseDocument, had: Parcel | undefined, next: Parcel): void {
  doc.set(['site', 'parcel', 'outline'], next.outline);
  doc.set(['site', 'parcel', 'imported'], next.imported);
  if (!had) { doc.set(['site', 'parcel', 'setbacks'], next.setbacks.default); return; }
  if (Object.keys(had.setbacks.edges).every((k) => next.setbacks.edges[Number(k)] !== undefined)) return;
  const at = ['site', 'parcel', 'setbacks', 'edges'];
  if (Object.keys(next.setbacks.edges).length) doc.set(at, next.setbacks.edges);
  else doc.remove(at);
}

/** A file's corners as the house's metres: through the survey registration, else as they stand in `units`. */
export function localCorners(points: P2[], reg: Registration | null, units?: Units): P2[] {
  const f = UNIT_FACTOR[units ?? detectUnits(points).units];
  return openRing(points).map((p) => (reg ? toLocal(reg, p) : [p[0] * f, p[1] * f]) as P2);
}

/** A corner further than this from the house's origin is not on its plot. */
export const FAR_METRES = 5000;

/** Why the file's corners cannot be placed on this house's plan, or null. The command line takes them anyway and
 *  warns; the editor refuses, as it would store where the house is or a line nowhere near it.
 *  degrees: latitude and longitude. unregistered: survey coordinates and no registration to place them by.
 *  misfit: far from the house even through its registration. */
export function placeProblem(points: P2[], reg: Registration | null, units?: Units): 'degrees' | 'unregistered' | 'misfit' | null {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  if (span < 1 && xs.every((x) => Math.abs(x) <= 180) && ys.every((y) => Math.abs(y) <= 90)) return 'degrees';
  if (localCorners(points, reg, units).some((p) => Math.abs(p[0]) > FAR_METRES || Math.abs(p[1]) > FAR_METRES)) return reg ? 'misfit' : 'unregistered';
  return null;
}

// `home-studio migrate` (#368): an older house file to the current form. Today that is the roofs: from
// site.roofs (or the single site.roof) onto the roof level, the last entry of floors (src/core/roof-level.ts).
import { HouseDocument } from '../core/document.ts';
import { freeLevelId, hasOldRoofs, roofLevelIndex } from '../core/roof-level.ts';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Moves site.roofs (or the old site.roof) onto a roof level at the end of `floors`, through the
 *  document (the rest of the file keeps its layout and comments; the roofs are written again, so a
 *  comment inside the old roofs list goes). Returns the text unchanged (moved 0) when there is nothing
 *  to move or the file already has a roof level. */
export function migrateRoofLevel(text: string): { text: string; moved: number } {
  const doc = HouseDocument.parse(text);
  const raw = doc.raw();
  if (!isObj(raw) || roofLevelIndex(raw) >= 0 || !hasOldRoofs(raw)) return { text, moved: 0 };
  const list: any[] = Array.isArray(raw.site.roofs) && raw.site.roofs.length ? raw.site.roofs : [{ name: 'Roof', ...raw.site.roof }];
  const roofs = structuredClone(list);
  if (raw.site.roofs !== undefined) doc.remove(['site', 'roofs']);
  if (raw.site.roof !== undefined) doc.remove(['site', 'roof']);
  const site = doc.raw().site;
  if (isObj(site) && !Object.keys(site).length) doc.remove(['site']);
  const n = doc.raw().floors.length;
  doc.insert(['floors'], n, { id: freeLevelId(raw), name: 'Roof', kind: 'roof', roofs });
  return { text: doc.toString(), moved: roofs.length };
}

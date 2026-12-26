// `home-studio migrate` (#368): an older house file to the current form. Today that is the roofs: from
// site.roofs (or the single site.roof) onto the roof level, the last entry of floors (src/core/roof-level.ts).
import { HouseDocument } from '../core/document.ts';
import { freeLevelId, hasOldRoofs, roofLevelIndex } from '../core/roof-level.ts';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Moves site.roofs (or the old site.roof) onto a roof level at the end of `floors`, in the document (the rest of the
 *  file keeps its layout and comments; the roofs are written again, so a comment inside the old roofs list goes).
 *  Nothing moves when the file already has a roof level or has no old roofs; with `create` a file with none gets an
 *  empty roof level (#559). `id`: the level's id (default a free one). Returns how many roofs moved and whether a level was made. */
export function moveRoofsToLevel(doc: HouseDocument, opts: { create?: boolean; id?: string; name?: string } = {}): { moved: number; created: boolean; id: string | null } {
  const raw = doc.raw();
  if (!isObj(raw) || !Array.isArray(raw.floors)) return { moved: 0, created: false, id: null };
  const k = roofLevelIndex(raw);
  if (k >= 0) return { moved: 0, created: false, id: String(raw.floors[k].id) };
  const old = hasOldRoofs(raw);
  if (!old && !opts.create) return { moved: 0, created: false, id: null };
  const id = opts.id ?? freeLevelId(raw);
  let roofs: any[] = [];
  if (old) {
    const list: any[] = Array.isArray(raw.site.roofs) && raw.site.roofs.length ? raw.site.roofs : [{ name: 'Roof', ...raw.site.roof }];
    roofs = structuredClone(list);
    if (raw.site.roofs !== undefined) doc.remove(['site', 'roofs']);
    if (raw.site.roof !== undefined) doc.remove(['site', 'roof']);
    const site = doc.raw().site;
    if (isObj(site) && !Object.keys(site).length) doc.remove(['site']);
  }
  doc.insert(['floors'], doc.raw().floors.length, { id, name: opts.name ?? 'Roof', kind: 'roof', roofs });
  return { moved: roofs.length, created: true, id };
}

/** `home-studio migrate`: the text with its roofs on a roof level; unchanged (moved 0) when there is nothing to move. */
export function migrateRoofLevel(text: string, name?: string): { text: string; moved: number } {
  const doc = HouseDocument.parse(text);
  const r = moveRoofsToLevel(doc, { name });
  return r.created ? { text: doc.toString(), moved: r.moved } : { text, moved: 0 };
}

// The roof level (#368): the roofs are a level of their own, the last entry of `floors`:
//
//   floors:
//     - {id: ground, z: 0, walls: [...]}
//     - {id: upper, z: 2.8, walls: [...]}
//     - id: roof
//       kind: roof
//       roofs:
//         - {name: Main, type: gable, pitch: 35}
//         - {name: Bay, floor: ground, type: shed, rect: [2, -1.2, 5, 0]}
//
// It is the roof plan: every roof of the house (and of its detached buildings) seen from above, each
// still resting on its `floor` (default: the house's top floor), so a roof builds exactly where it did
// under the old `site.roofs`. The level has no walls, rooms or z of its own: it sits on top of the
// floor below. The old `site.roofs` / `site.roof` still load (read as the roof level) and
// `home-studio migrate` rewrites them (src/migrate/roof-level.ts). These helpers read the raw file; normalize.ts and the roof
// commands (src/core/ops/roof.ts, roofwin.ts, canopy.ts, building.ts) use them.

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The keys a roof level takes. */
export const ROOF_LEVEL_KEYS = ['id', 'name', 'kind', 'roofs', 'confirmed', 'guessed'] as const;
/** The id a new roof level gets (or `roof_level` when a floor already has it). */
export const ROOF_LEVEL_ID = 'roof';

export const isRoofLevel = (f: unknown): boolean => isObj(f) && f.kind === 'roof';

/** The index of the roof level in the raw `floors`, or -1. */
export function roofLevelIndex(raw: any): number {
  return Array.isArray(raw?.floors) ? raw.floors.findIndex(isRoofLevel) : -1;
}

/** The raw roofs: the roof level's, else the old site.roofs. */
export function rawRoofs(raw: any): any[] {
  const k = roofLevelIndex(raw);
  if (k >= 0) return Array.isArray(raw.floors[k].roofs) ? raw.floors[k].roofs : [];
  return Array.isArray(raw?.site?.roofs) ? raw.site.roofs : [];
}

/** Where the roofs list is (or goes) in the file: the roof level's `roofs`, else site.roofs (an old file). */
export function roofsPath(raw: any): (string | number)[] {
  const k = roofLevelIndex(raw);
  return k >= 0 ? ['floors', k, 'roofs'] : ['site', 'roofs'];
}

/** The src prefix of the roofs: "roof.roofs" (the level's id) or "site.roofs". */
export function roofSrcPrefix(raw: any): string {
  const k = roofLevelIndex(raw);
  return k >= 0 ? `${raw.floors[k].id}.roofs` : 'site.roofs';
}

/** Whether the file keeps its roofs the old way (site.roofs or site.roof with something in it). */
export function hasOldRoofs(raw: any): boolean {
  const s = raw?.site;
  if (!isObj(s)) return false;
  return (Array.isArray(s.roofs) && s.roofs.length > 0) || (isObj(s.roof) && Object.keys(s.roof).length > 0);
}

/** A free id for a new roof level. */
export function freeLevelId(raw: any): string {
  const ids = new Set((Array.isArray(raw?.floors) ? raw.floors : []).map((f: any) => String(f?.id)));
  if (!ids.has(ROOF_LEVEL_ID)) return ROOF_LEVEL_ID;
  for (let n = 2; ; n++) if (!ids.has(`roof_level${n === 2 ? '' : n}`)) return `roof_level${n === 2 ? '' : n}`;
}

/** What a house path into the roofs points at: ['floors', k, 'roofs', i, ...] (the roof level),
 *  ['site', 'roofs', i, ...] or ['site', 'roof', ...] (an older file). Null for anything else. */
export function roofAt(path: readonly (string | number)[]): { i: number; k?: number; w?: number; solar?: number } | null {
  if (path[0] === 'site' && path[1] === 'roof') return roofAt(['site', 'roofs', 0, ...path.slice(2)]);
  const n = path[0] === 'site' ? 1 : path[0] === 'floors' ? 2 : 0;
  const i = path[n + 1];
  if (!n || path[n] !== 'roofs' || typeof i !== 'number') return null;
  const part = path[n + 2], j = path[n + 3];
  return { i, ...(part === 'dormers' && typeof j === 'number' ? { k: j } : {}), ...(part === 'windows' && typeof j === 'number' ? { w: j } : {}), ...(part === 'solar' && typeof j === 'number' ? { solar: j } : {}) };
}

/** What on a roof a house path points at; null: the roof itself (or no roof). */
export function roofPart(path: readonly (string | number)[]): 'dormer' | 'window' | 'solar' | null {
  const at = roofAt(path);
  return !at ? null : at.k !== undefined ? 'dormer' : at.w !== undefined ? 'window' : at.solar !== undefined ? 'solar' : null;
}

/** The roof's index of a src in the roofs ("roof.roofs[1].windows[0]", "site.roofs[1]", "site.roof"), else null.
 *  Only the roof level (and `site`) holds roofs, so the head needs no checking. */
export function roofIndexOfSrc(src: string): number | null {
  if (/^site\.roof(?![\w[])/.test(src)) return 0;
  const m = /^[^.[\]]+\.roofs\[(\d+)\]/.exec(src);
  return m ? Number(m[1]) : null;
}

/** Roof i's src in a normalized house, as the file keeps it: "<level id>.roofs[i]", else "site.roofs[i]". */
export function roofRef(house: { roofLevel?: { id: string; src: string | null } }, i: number): string {
  return `${house.roofLevel?.src ? house.roofLevel.id : 'site'}.roofs[${i}]`;
}

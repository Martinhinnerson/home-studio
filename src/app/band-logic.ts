// A wall face's finish bands (#860, docs/format.md "Finish bands"), as plain values: which sides a wall has, under
// which key each is written, and the face's value after one band changes. panel-bands.ts draws them.
export type Obj = Record<string, unknown>;
export type Band = Obj & { material: string; z?: number[]; offset?: number; width?: number };
export type Face = string | (string | Band)[] | undefined;

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** The faces of a wall: the side as it is shown, the key the file writes it under and its value. A wall on an axis
 *  has two compass sides, which the file may also call left and right (seen from `from`); others have left and right. */
export function wallFaces(wall: unknown): { side: string; key: string; value: Face }[] {
  const w: Obj = Array.isArray(wall) ? { from: wall.slice(0, 2), to: wall.slice(2, 4) } : isObj(wall) ? wall : {};
  const a = w.from as number[] | undefined, b = w.to as number[] | undefined;
  if (!Array.isArray(a) || !Array.isArray(b)) return [];
  const curved = !!w.bulge || Array.isArray(w.through);
  const horiz = !curved && Math.abs(a[1]! - b[1]!) < 1e-6, vert = !curved && Math.abs(a[0]! - b[0]!) < 1e-6;
  const sides = horiz ? ['n', 's'] : vert ? ['e', 'w'] : ['left', 'right'];
  const fwd = horiz ? b[0]! > a[0]! : b[1]! > a[1]!;
  const other: Record<string, string> = horiz ? { n: fwd ? 'left' : 'right', s: fwd ? 'right' : 'left' } : vert ? { w: fwd ? 'left' : 'right', e: fwd ? 'right' : 'left' } : {};
  const finish = isObj(w.finish) ? w.finish : {};
  return sides.map((side) => {
    const alt = other[side];
    const key = finish[side] === undefined && alt && finish[alt] !== undefined ? alt : side;
    return { side, key, value: finish[key] as Face };
  });
}

const list = (v: Face): (string | Band)[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

/** The face's own material under the bands, and the bands with their place in the list. */
export function faceParts(v: Face): { base: string; bands: { at: number; band: Band }[] } {
  let base = '';
  const bands: { at: number; band: Band }[] = [];
  list(v).forEach((e, at) => { if (typeof e === 'string') base = e; else if (isObj(e)) bands.push({ at, band: e as Band }); });
  return { base, bands };
}

/** A face with nothing but its own material is written as that material again; an empty one is taken out. */
const tidy = (entries: (string | Band)[]): Face | null => (!entries.length ? null : entries.length === 1 && typeof entries[0] === 'string' ? entries[0] : entries);

export const addBand = (v: Face, band: Band): Face => [...list(v), band];
export const removeBand = (v: Face, at: number): Face | null => tidy(list(v).filter((_, i) => i !== at));
/** The keys of one band changed; a key given as null is taken out. */
export function setBand(v: Face, at: number, patch: Obj): Face {
  return list(v).map((e, i) => {
    if (i !== at || typeof e === 'string') return e;
    const out: Obj = { ...e };
    for (const [k, x] of Object.entries(patch)) if (x === null || x === undefined) delete out[k]; else out[k] = x;
    return out as Band;
  });
}
export function setBase(v: Face, material: string | null): Face | null {
  const bands = list(v).filter((e) => typeof e !== 'string');
  return tidy(material ? [material, ...bands] : bands);
}

/** A band's `z` after one end changed: `end` 0 is from, 1 to; null puts that end back to the floor or the wall's
 *  height, and with both there the band has no `z` (the whole height). */
export function bandHeights(band: Band, end: 0 | 1, value: number | null, height: number): number[] | null {
  const z = [...(band.z ?? [0, height])] as [number, number];
  z[end] = value ?? (end ? height : 0);
  return value === null && z[0] === 0 && z[1] === height ? null : z;
}

/** A new band: tiles where a splashback goes, within a low wall's height. */
export const newBand = (height: number): Band => {
  const to = Math.min(1.5, height);
  return { material: 'wall_tiles', z: [Math.round(Math.min(0.9, to * 0.6) * 1000) / 1000, to] };
};

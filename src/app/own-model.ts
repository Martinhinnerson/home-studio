// A model file of the person's own (#343), dropped on the drawing or picked in the Furniture tab. A .glb is read and checked
// here; an STL or 3MF file is made into one first (#990, print-model-run.ts). It is shown under the pointer by the Place tool, and kept beside the house (models/) once it is placed.
import { readGlb } from '../io/glb-read.ts';
import { glbStats } from '../io/asset-inventory.ts';
import { t } from './i18n.ts';

export const MAX_BYTES = 64 << 20;
/** From here a model makes the drawing slow. */
export const HEAVY = 200_000;

/** glTF is in metres, but many files are not: what one unit of the file is. */
export const UNITS = { m: 1, cm: 0.01, mm: 0.001, in: 0.0254 } as const;
export type FileUnit = keyof typeof UNITS;

export interface OwnModel {
  name: string;                       // the file's, readable: "Oak chair"
  fileName: string;
  bytes: Uint8Array;
  extent: [number, number, number];   // in the file's own unit
  unit: FileUnit;                     // the likely one
  unitKnown?: boolean;                // the file says it: nothing to choose
  paint?: string;                     // it is all in this one colour, which can be changed like another piece's
  textures: number;                   // pictures it has, which are not drawn
  triangles: number;
}

/** The files that can be picked and dropped. */
export const MODEL_FILE = /\.(glb|3mf|stl)$/i;
export const MODEL_ACCEPT = '.glb,.3mf,.stl,model/gltf-binary,model/3mf,model/stl';

/** What a file is, by what is in it first: a wrong name is common. Throws, in the editor's language, for what is none. */
export function modelKind(fileName: string, bytes: Uint8Array): 'glb' | '3mf' | 'stl' {
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 256));
  if (start.startsWith('glTF')) return 'glb';
  if (start.startsWith('ISO-10303-21') || /\.(step|stp|stpz)$/i.test(fileName)) throw new Error(t('{file} is a STEP file, which cannot be opened here. Export the model as 3MF instead.', { file: fileName }));
  if (/\.3mf$/i.test(fileName) || (start.startsWith('PK\x03\x04') && MODEL_FILE.test(fileName))) return '3mf';
  if (/\.stl$/i.test(fileName)) return 'stl';
  throw new Error(t('{file} is not a model that can be read. Export the model as .glb, .3mf or .stl and try again.', { file: fileName }));
}

/** What a placed piece says about its file. A model in one colour is painted in it, so that Material changes it. */
export function ownExtra(m: Pick<OwnModel, 'paint'> & { path: string }, size: [number, number, number]): Record<string, unknown> {
  return { model: m.path, size, ...(m.paint ? { material: m.paint } : { keep_materials: true }) };
}

/** The unit that makes the longest side a likely piece of furniture (5 cm to 8 m); metres when none does. */
export function likelyUnit(extent: readonly number[]): FileUnit {
  const long = Math.max(...extent);
  return (Object.keys(UNITS) as FileUnit[]).find((u) => long * UNITS[u] >= 0.05 && long * UNITS[u] <= 8) ?? 'm';
}

export function sizeIn(extent: readonly number[], unit: FileUnit): [number, number, number] {
  return extent.map((v) => Math.max(0.001, Math.round(v * UNITS[unit] * 1000) / 1000)) as [number, number, number];
}

export function modelTitle(fileName: string): string {
  const s = fileName.replace(/\.[^.]*$/, '').replace(/[_\-.\s]+/g, ' ').trim().slice(0, 60);
  return s ? s[0].toUpperCase() + s.slice(1) : t('Own model');
}

/** Checks the file and measures it. Throws, in the editor's language, when it cannot be used. */
export function readOwnModel(fileName: string, bytes: Uint8Array): OwnModel {
  if (bytes.length > MAX_BYTES) throw new Error(t('{file} is too big: {size} MB, and at most {max} MB fits.', { file: fileName, size: Math.ceil(bytes.length / 1048576), max: MAX_BYTES >> 20 }));
  const packed = packing(bytes);
  if (packed) throw new Error(t('{file} is compressed ({how}), which cannot be read yet. Export it without compression.', { file: fileName, how: packed }));
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  try {
    for (const n of readGlb(bytes, { name: fileName }).nodes) {
      const b = n.mesh.bounds();
      if (b) for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], b.min[i]); max[i] = Math.max(max[i], b.max[i]); }
    }
  } catch (e) { throw new Error(t('{file} could not be read: {why}', { file: fileName, why: (e as Error).message })); }
  const extent = max.map((v, i) => v - min[i]) as [number, number, number];
  if (!extent.every(Number.isFinite) || Math.max(...extent) <= 0) throw new Error(t('{file} has nothing to draw in it.', { file: fileName }));
  const stats = glbStats(bytes);
  return { name: modelTitle(fileName), fileName, bytes, extent, unit: likelyUnit(extent), textures: stats?.textures ?? 0, triangles: stats?.triangles ?? 0 };
}

/** The mesh compression a file cannot be read without; null when it has none. */
function packing(bytes: Uint8Array): string | null {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 20) return null;
  try {
    const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + dv.getUint32(12, true))));
    const needs: string[] = json.extensionsRequired ?? [];
    return needs.some((x) => /draco/i.test(x)) ? 'Draco' : needs.some((x) => /meshopt/i.test(x)) ? 'Meshopt' : null;
  } catch { return null; }
}

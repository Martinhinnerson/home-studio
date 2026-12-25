// The pure parts of the start screen (#305): the small plan of a project card, the files a house is missing and a
// house without their models, and what a recovered draft differs in from the file it started from.

import { parse } from 'yaml';
import { HouseDocument } from '../core/document.ts';
import { mainFloors } from '../core/outbuild.ts';
import { diffSnapshots, type SnapshotDiff } from '../core/snapshots.ts';
import type { Floor } from '../core/spec.ts';
import { cleanPath, dependencyPaths } from '../io/project-deps.ts';
import { planBounds, planDrawing } from './plan.ts';
import { PAPER } from './plan-style.ts';

/** The most characters a card's picture may take in the browser's storage. */
export const PICTURE_MAX = 60_000;

const svg = (f: Floor) => {
  const [x, y, u, v] = planBounds(f), box = [x - .6, -v - .6, u - x + 1.2, v - y + 1.2].map((n) => +n.toFixed(2));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.join(' ')}"><rect x="${box[0]}" y="${box[1]}" width="${box[2]}" height="${box[3]}" fill="${PAPER}"/>${planDrawing(f)}</svg>`;
};

/** A small plan of the ground floor, without any words; '' when there is nothing to draw or it cannot be. */
export function planThumb(text: string, max = PICTURE_MAX): string {
  try {
    const floors = mainFloors(HouseDocument.parse(text).house({ dir: '.' }).floors).filter((f) => f.walls.length || f.rooms.length);
    const floor = [...floors].sort((a, b) => a.z - b.z).find((f) => f.z >= -0.01) ?? floors[0];
    if (!floor) return '';
    const full = svg(floor);
    if (full.length <= max) return full;
    const plain = svg({ ...floor, furniture: [], devices: [], lamps: [] });      // a full house: walls and rooms still say which
    return plain.length <= max ? plain : '';
  } catch { return ''; }
}

export const pictureUrl = (picture: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(picture)}`;

export const isModelFile = (path: string) => /\.(glb|gltf)$/i.test(path);

/** The files the house text names that cannot be read. */
export async function missingFiles(text: string, readFile: (path: string) => Promise<unknown>): Promise<string[]> {
  let paths: string[];
  try { paths = dependencyPaths(parse(text)); } catch { return []; }
  const out: string[] = [];
  for (const p of paths) { try { await readFile(p); } catch { out.push(p); } }
  return out;
}

/** The house as it is drawn without the objects whose model file is one of `skip`. Nothing is changed in place. */
export function withoutModels<T>(value: T, skip: ReadonlySet<string>): T {
  const gone = (x: unknown) => !!x && typeof x === 'object' && typeof (x as { model?: unknown }).model === 'string' && skip.has(cleanPath((x as { model: string }).model));
  const walk = (v: any): any => {
    if (Array.isArray(v)) {
      const out = v.filter((x) => !gone(x)).map(walk);
      return out.length === v.length && out.every((x, i) => x === v[i]) ? v : out;
    }
    if (!v || typeof v !== 'object' || Object.getPrototypeOf(v) !== Object.prototype) return v;
    let copy: any = v;
    for (const [k, x] of Object.entries(v)) {
      const next = walk(x);
      if (next !== x) copy = { ...copy, [k]: next };
    }
    return copy;
  };
  return walk(value);
}

/** What `draft` differs in from `base`, or null when either cannot be read. */
export function draftDiff(base: string, draft: string): SnapshotDiff | null {
  const none = { house: '', alts: {}, assets: {} };
  try { return diffSnapshots({ text: base, manifest: none }, { text: draft, manifest: none }); } catch { return null; }
}

/** The house's own name, '' when it has none or cannot be read. */
export function houseName(text: string): string {
  try {
    const name = parse(text)?.house;
    return typeof name === 'string' ? name : '';
  } catch { return ''; }
}

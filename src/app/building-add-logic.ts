// "Add building" on the site plan (#602), DOM-free: what is placed (its outline from a template or another house file),
// the name it gets, and the command that writes it. The command itself is core's: building.add for a drawn box,
// building.import for a template or a file.
import { HouseDocument } from '../core/document.ts';
import { toSite } from '../core/frame.ts';
import { mainFloors } from '../core/outbuild.ts';
import type { House, Rect } from '../core/spec.ts';
import { floorBox } from '../geom/settle.ts';
import { planHouse, templates, type TemplateInfo } from '../core/templates.ts';
import { r3, wallLength, wallLinesFromWalls, wallShape, type P } from './snap.ts';
import type { EditCommand } from './commands.ts';

/** The smallest side building.add takes. */
export const MIN_SIDE = 1;

export interface Shape {
  /** its outer size, metres */
  size: [number, number];
  /** the ground floor's walls round the middle of the footprint, x and y as written */
  walls: P[][];
  floors: number;
  /** how many floors of its own detached buildings stay behind */
  others: number;
}
export type Source = { kind: 'template'; id: string; params: Record<string, number | string> } | { kind: 'file'; text: string };

/** The templates that are a building: with walls and, unlike a flat, a roof of its own. */
export const buildingTemplates = (): TemplateInfo[] => templates().filter((x) => x.id !== 'empty' && x.id !== 'apartment');
/** The questions about the plot are not asked: the building goes on this one. */
export const buildingParams = (id: string) => (templates().find((x) => x.id === id)?.params ?? []).filter((p) => !['plot_width', 'plot_depth', 'slope', 'cars'].includes(p.name));

/** The outline of a house file's own house; throws, in plain words, when there is nothing to place. */
export function shapeOf(house: House, nothing: string): Shape {
  const own = mainFloors(house.floors).filter((f) => f.walls.length);
  const base = own.filter((f) => f.z >= -1e-6).sort((a, b) => a.z - b.z)[0] ?? own.at(-1), box = base && floorBox(base);
  if (!base || !box) throw new Error(nothing);
  const mid: P = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  return {
    size: [r3(box[2] - box[0]), r3(box[3] - box[1])], floors: own.length,
    others: new Set(house.floors.flatMap((f) => (f.building ? [f.building] : []))).size,
    walls: wallLinesFromWalls(base.walls).map((w) => wallShape(w, w.thickness, -w.thickness / 2, wallLength(w) + w.thickness / 2).map(([x, y]) => [x - mid[0], y - mid[1]] as P)),
  };
}

export const sourceText = (s: Source): string => (s.kind === 'file' ? s.text : planHouse(s.id, s.params, { name: s.id }).text);
export const readShape = (s: Source, nothing: string): Shape => shapeOf(HouseDocument.parse(sourceText(s)).house({ dir: '.' }), nothing);
/** The name a house file gives itself. */
export function fileName(text: string, file: string): string {
  try { const n = HouseDocument.parse(text).raw()?.house; if (typeof n === 'string' && n.trim()) return n.trim().slice(0, 60); } catch { /* the file's own name */ }
  return file.replace(/\.(house\.)?ya?ml$/i, '').slice(0, 60);
}

/** The walls where the building would stand. */
export const placed = (s: Shape, at: P, rot: number): P[][] => s.walls.map((w) => w.map((p) => toSite({ at, rot }, p) as P));

/** `want`, or the first of "want 2", "want 3"... no building or floor has. */
export function freeName(house: Pick<House, 'floors'>, want: string): string {
  const used = new Set(house.floors.flatMap((f) => [f.building, f.name, f.id]).filter(Boolean).map((s) => String(s).toLowerCase()));
  const stem = want.trim() || 'Building';
  if (!used.has(stem.toLowerCase())) return stem;
  let n = 2;
  while (used.has(`${stem} ${n}`.toLowerCase())) n++;
  return `${stem} ${n}`;
}

export const boxOf = (a: P, b: P): Rect => [r3(Math.min(a[0], b[0])), r3(Math.min(a[1], b[1])), r3(Math.max(a[0], b[0])), r3(Math.max(a[1], b[1]))];
export const tooSmall = (r: Rect): boolean => !(r[2] - r[0] > MIN_SIDE && r[3] - r[1] > MIN_SIDE);

/** The one command that writes it. */
export const drawnCommand = (name: string, rect: Rect, height: number): EditCommand => ({ op: 'building.add', building: name, rect, height }) as unknown as EditCommand;
export const importCommand = (name: string, s: Source, at: P, rot: number): EditCommand =>
  ({ op: 'building.import', name, at: [r3(at[0]), r3(at[1])], ...(rot ? { rot } : {}), ...(s.kind === 'file' ? { text: s.text } : { template: s.id, params: s.params }) }) as unknown as EditCommand;

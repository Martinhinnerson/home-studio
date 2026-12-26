// The DOM-free part of the Designs panel (#688): which buildings have designs, what a new design is made of, what one
// building looks like in a house (to tell two designs apart) and its figures.
import { parse } from 'yaml';
import type { Alternative } from '../core/alternatives.ts';
import { metricsOf } from '../core/compare-alts.ts';
import { freshBuildingOps, leftOutOps } from '../core/design-new.ts';
import { buildingNames, composeDesigns } from '../core/designs.ts';
import { loadHouse } from '../core/index.ts';
import { baseFloorOf, floorBox, stackFloors } from '../geom/settle.ts';
import { rawRoofs } from '../core/roof-level.ts';
import { revisionOf } from '../core/sha256.ts';
import type { House } from '../core/spec.ts';
import { buildingFigures, type BuildingFigures } from '../geom/building-figures.ts';
import { altHouseText } from './renovation-logic.ts';
import { stageCommands, type EditCommand } from './commands.ts';
import type { Say } from '../core/templates.ts';

type Obj = Record<string, any>;
const canon = (v: unknown): string => JSON.stringify(v ?? null, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

/** One building of a house file as a string: its floors, the roofs on them and where it stands. */
export function buildingPrint(text: string, b: string): string {
  const raw: any = parse(text) ?? {};
  const floors = (raw.floors ?? []).filter((f: Obj) => f?.building === b);
  const ids = new Set(floors.map((f: Obj) => String(f.id)));
  const walls = new Set(floors.flatMap((f: Obj) => (f.walls ?? []).flatMap((w: Obj, i: number) => [`${f.id}.walls[${i}]`, ...(w?.id ? [String(w.id)] : [])])));
  const roofs = rawRoofs(raw).filter((r: any) => ids.has(String(r?.floor)) || walls.has(r?.wall)).map(canon).sort();
  return canon([floors.map(canon).sort(), roofs, (raw.buildings ?? []).filter((x: Obj) => x?.name === b)]);
}

export { buildingNames };

/** A building's size on its ground floor, outside its walls, to the centimetre; null when it has no walls. */
export function buildingSize(house: Pick<House, 'floors'>, b: string): [number, number] | null {
  const base = baseFloorOf(stackFloors(house.floors, b), b), box = base && floorBox(base);
  if (!base || !box) return null;
  const cm = (v: number) => Math.round(v * 100) / 100;
  return [cm(box[2] - box[0]), cm(box[3] - box[1])];
}

/** The buildings the panel lists: those of the house, then those only a design has (left out, or not built yet). */
export function designBuildings(house: unknown, alts: Pick<Alternative, 'building'>[]): { name: string; inHouse: boolean }[] {
  const have = buildingNames(house);
  const only = [...new Set(alts.map((a) => a.building).filter((b): b is string => !!b && !have.includes(b)))];
  return [...have.map((name) => ({ name, inHouse: true })), ...only.map((name) => ({ name, inHouse: false }))];
}

/** The house with one design on it, loaded; null when it cannot be shown on this house. */
export function houseWith(real: string, alt: Alternative | null): House | null {
  try {
    if (!alt) return loadHouse(real, { lenient: true }).house;
    const r = composeDesigns(real, [{ alt, text: altHouseText(alt) }]);
    return r.applied.length ? loadHouse(r.text, { lenient: true }).house : null;
  } catch { return null; }
}

export interface DesignFigures {
  /** null: the design leaves the building out */
  built: BuildingFigures | null;
  rooms: number; wallLength: number; openings: number;
}
export function figuresOf(house: House, building: string): DesignFigures {
  const floors = house.floors.filter((f) => f.building === building);
  const m = metricsOf({ ...house, floors }, 0);
  return { built: floors.length ? buildingFigures(house, building) : null, rooms: m.roomCount, wallLength: m.wallLength, openings: m.openings.total };
}

export type NewKind = 'copy' | 'template' | 'box' | 'out';
export interface NewDesign {
  name: string; title: string; kind: NewKind;
  /** 'copy': the design that is shown now, if one is */
  from?: Alternative | null;
  template?: string; params?: Record<string, number>; roof?: { type: string; pitch?: number };
  box?: [number, number]; height?: number;
  /** a template's names in the editor's language (#710) */
  say?: Say;
}
/** A new design of `b`, made from the house as it is. Throws when it cannot be made. */
export function newDesign(real: string, b: string, o: NewDesign, now = new Date()): Alternative {
  const head = { name: o.name, ...(o.title !== o.name ? { title: o.title } : {}), created: now.toISOString(), building: b };
  if (o.kind === 'copy' && o.from) {
    const { adopted: _a, partial: _p, name: _n, title: _t, created: _c, ...rest } = o.from;
    return { ...rest, ...head };
  }
  const ops = o.kind === 'template' ? freshBuildingOps(real, b, { template: o.template, params: o.params })
    : o.kind === 'box' ? freshBuildingOps(real, b, { box: o.box, height: o.height, roof: o.roof })
    : o.kind === 'out' ? leftOutOps(b) : undefined;
  const base = { revision: revisionOf(real), text: real };
  // ops are replayed wherever the design is read, in English: with names in another language the design keeps the
  // house they made instead
  const alt: Alternative = o.kind === 'template' && o.say ? { ...head, base, text: stageCommands(real, ops as EditCommand[], false, { say: o.say }).document.toString() }
    : { ...head, base, ...(ops ? { ops: ops as Alternative['ops'] } : {}) };
  const r = composeDesigns(real, [{ alt, text: altHouseText(alt) }]);
  if (!r.applied.length) throw new Error(r.refused[0]?.reason ?? [...r.conflicts.flatMap((c) => c.elements.map((e) => e.key)), ...r.clashes.map((c) => c.id)].join(', '));
  return alt;
}

/** Where the choice of shown designs is kept, per opened house. */
export const shownKey = (source: { example?: string; label: string; name: string }): string => `home-studio:designs-shown:${source.example ?? `${source.label}/${source.name}`}`;
export function readShown(raw: string | null): Record<string, string> {
  try {
    const v = JSON.parse(raw ?? '{}');
    return Object.fromEntries(Object.entries(v && typeof v === 'object' ? v : {}).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch { return {}; }
}


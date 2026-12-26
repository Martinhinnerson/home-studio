// The houses on the plot (#746): the main house, each detached building, and the sheds among the garden's things,
// each with its outer size, floor area and floors. Pure: a normalized house in.
import { roomArea } from './compare-alts.ts';
import { canBeHouse, shedSize } from './ops/from-shed.ts';
import { floorBox, groundFloorOf, stackFloors } from '../geom/settle.ts';
import type { House, Item } from './spec.ts';

export interface PlotHouse {
  kind: 'main' | 'building' | 'shed';
  /** null: the main house; a shed's own name */
  name: string | null;
  /** the shed's id */
  uid?: string;
  /** outer size of its ground floor, metres; null when it has no walls */
  size: [number, number] | null;
  /** m², the rooms of all its floors; null for a shed */
  area: number | null;
  floors: number;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

export function plotHouses(house: House): PlotHouse[] {
  const names = [...new Set(house.floors.map((f) => f.building ?? null))].sort((a, b) => Number(a !== null) - Number(b !== null));
  const out: PlotHouse[] = names.map((b) => {
    const floors = stackFloors(house.floors, b), base = groundFloorOf(house.floors, b, house.site), box = base && floorBox(base);
    return {
      kind: b === null ? 'main' : 'building', name: b,
      size: box ? [r2(box[2] - box[0]), r2(box[3] - box[1])] : null,
      area: r2(floors.reduce((s, f) => s + f.rooms.reduce((a, r) => a + roomArea(f, r), 0), 0)),
      floors: floors.filter((f) => f.walls.length || f.rooms.length).length,
    };
  });
  for (const it of house.site.outdoor as Item[]) {
    if (!canBeHouse(it) || !it.uid) continue;
    const [w, d] = shedSize(it);
    out.push({ kind: 'shed', name: String(it.name ?? ''), uid: it.uid, size: [r2(w), r2(d)], area: null, floors: 1 });
  }
  return out;
}

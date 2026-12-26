// The edit ops that start a new design of a building (#607): from a template, as an empty box, or left out. Used by
// `alt create` (cli/alt.ts) and the Designs panel (app/designs-logic.ts).
import { baseFloorOf, floorBox, stackFloors } from '../geom/settle.ts';
import { designPrefix } from './designs.ts';
import { HouseDocument } from './document.ts';
import { AltError } from './alternatives.ts';
import { toSite } from './frame.ts';
import { loadHouse } from './index.ts';

/** The building is not built in this design. */
export const leftOutOps = (b: string): unknown[] => [{ op: 'building.delete', building: b, drop_refs: true }];

/** The edit ops that start a design of `b` from a template or as an empty box, standing where the building stands. */
export function freshBuildingOps(text: string, b: string, o: { template?: string; params?: Record<string, string | number>; box?: [number, number]; height?: number; /** over the box; none when left out */ roof?: { type: string; pitch?: number } }): unknown[] {
  const { house } = loadHouse(text, { lenient: true }), raw: any = HouseDocument.parse(text).raw();
  const base = baseFloorOf(stackFloors(house.floors, b), b), box = base && floorBox(base);
  if (!box) throw new AltError(base ? `floor ${base.id} has no walls: draw ${b}'s walls first` : `there is no building ${b} to stand in the place of`, 'invalid_input');
  const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
  const mid: [number, number] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], frame = base.frame;
  const drop = leftOutOps(b)[0];
  if (o.template) {
    const params = Object.fromEntries(Object.entries(o.params ?? {}).map(([k, v]) => [k, typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : v]));
    return [drop, { op: 'building.import', name: b, template: o.template, ...(Object.keys(params).length ? { params } : {}), at: toSite(frame, mid).map(r3), ...(frame?.rot ? { rot: frame.rot } : {}), id_prefix: designPrefix(b) }];
  }
  const [w, d] = o.box!;
  const id = (raw.floors as any[]).find((f) => f?.id === base.id)?.id ?? base.id;
  return [drop,
    { op: 'building.add', building: b, id, rect: [r3(mid[0] - w / 2), r3(mid[1] - d / 2), r3(mid[0] + w / 2), r3(mid[1] + d / 2)], z: base.z, height: o.height ?? 2.4 },
    ...(frame ? [{ op: 'building.place', building: b, at: frame.at, rot: frame.rot, keep_z: true }] : []),
    ...(o.roof ? [{ op: 'roof.add', floor: id, type: o.roof.type, ...(o.roof.pitch !== undefined && o.roof.type !== 'flat' ? { pitch: o.roof.pitch } : {}), name: `${b} roof` }] : [])];
}

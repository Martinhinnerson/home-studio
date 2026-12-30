// Where the light of a lamp drawn as a library model is (#947): its shade or bulb, not the middle of its footprint.
//
// Such a lamp is two entries (#459): the model, a piece of furniture, and at the same place a light without a fitting
// (`mesh: false`). A library model can say where that light is, `light` in its model.json and the index: one or several
// points in the model's own measure, metres at its natural size from the middle of its box across and deep, and up from
// its base, as it stands when its `facing` is north. The builder, photos and the realistic light put the light there,
// wherever the model stands, however it is turned or stretched. A model without `light` leaves the light where the
// house file has it, and so does a lamp that is not paired with a model. The house file is never changed: the point
// written there stays at the model's middle, which is what pairs the two. Pure.

import modelIndex from '../../library/models/index.json';
import type { Floor, Item } from '../core/spec.ts';
import { defaultSize, fullSize } from './furniture.ts';
import { TURN } from './furniture-library.ts';
import { sz } from './furniture-shapes.ts';
import type { V3 } from './mesh.ts';

interface Entry { model: string; size: number[]; facing?: string; light?: number[][] }
const LIT = new Map((modelIndex.models as Entry[]).filter((m) => m.light).map((m) => [m.model, m]));

/** Whether this light without a fitting is the one in this piece: at its place, and with its link or name. */
export function lightIn(item: any, lamp: any): boolean {
  const q = lamp?.mesh === false && lamp.points?.length === 1 ? lamp.points[0] : null;
  return !!q && Array.isArray(item?.at) && Math.hypot(item.at[0] - q[0], item.at[1] - q[1]) <= 0.02
    && ((!!item.lamp && item.lamp === lamp.entity) || (!!item.name && item.name === lamp.name));
}

/** The places of a placed model's light on its floor (height above the floor), or null when its model says none. */
export function modelLightPoints(item: Item): V3[] | null {
  const m = LIT.get(String(item.model ?? ''));
  if (!m || !Array.isArray(item.at)) return null;
  const natural = m.size as V3;
  const { size } = defaultSize(item.type || 'box', item, fullSize(item.size) ? undefined : natural);
  const [w, d, h0] = sz(item, size[0], size[1], size[2]);
  const h = h0 ?? (w / natural[0]) * natural[2];
  const face = (typeof item.facing === 'string' ? item.facing : m.facing) ?? 's';
  const turn = TURN[face] ?? 180, quarter = turn % 180 !== 0;
  // stretched along the model's own axes, then turned with its front and with the piece
  const kx = (quarter ? d : w) / natural[0], ky = (quarter ? w : d) / natural[1], kz = h / natural[2];
  const a = ((turn + Number(item.rot ?? 0)) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return m.light!.map(([x, y, z]) => [Number(item.at![0]) + x! * kx * c - y! * ky * s, Number(item.at![1]) + x! * kx * s + y! * ky * c, Number(item.z ?? 0) + z! * kz]);
}

/** The lamp as it is to be built: the light in a library model that says where its light is, at those places. Several
 *  places share the lamp's watts. Any other lamp is returned as it is. */
export function lampInModel(floor: Pick<Floor, 'furniture'>, lamp: Item): Item {
  if (lamp.mesh !== false) return lamp;
  const item = floor.furniture.find((it) => lightIn(it, lamp)), points = item && modelLightPoints(item);
  if (!points) return lamp;
  return { ...lamp, points, ...(points.length > 1 ? { watts: Number(lamp.watts ?? 60) / points.length } : {}) };
}

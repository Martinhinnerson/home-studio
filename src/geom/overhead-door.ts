// A garage door that is an opening with an overhead style (sectional, up-and-over, #527) and a lift device (an HA
// cover or contact sensor drawn as a flat panel in the same opening, #537): the opening's styled leaf is the door
// that moves, so the device draws no leaf of its own and hands its entity (and how far it rises) to that leaf.
import type { Door, Floor, House, Item } from '../core/spec.ts';
import { lookupStyle, type DoorStyle } from './opening-styles.ts';

/** How far from the closed leaf's line a lift device's centre may stand and still be that opening's door. */
const NEAR = 0.6;

const centre = (it: Item): [number, number] | null =>
  Array.isArray(it.at) ? [Number(it.at[0]), Number(it.at[1])] : it.rect ? [(it.rect[0] + it.rect[2]) / 2, (it.rect[1] + it.rect[3]) / 2] : null;

const distToLeaf = (d: Door, p: [number, number]): number => {
  const [ax, ay] = d.hinge, [bx, by] = d.free, dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / l2)) : 0;
  return Math.hypot(ax + t * dx - p[0], ay + t * dy - p[1]);
};

export const overheadStyle = (d: Door, house: House): DoorStyle | undefined => {
  const st = d.style ? lookupStyle(d.style, house.openingStyles) : undefined;
  return st?.kind === 'door' && st.overhead ? st : undefined;
};

/** The lift devices that drive an overhead door: its own entity's, else those standing at its leaf (as bindOverheadDoors matches them). */
export function liftDevicesOf(d: Door, f: Floor): Item[] {
  return f.devices.filter((it) => it.kind === 'lift' && (d.entity && it.entity ? d.entity === it.entity : (() => { const c = centre(it); return !!c && distToLeaf(d, c) <= NEAR; })()));
}

/** The floor with its overhead doors given the entity of the lift device standing in them, and the devices to draw no mesh for. */
export function bindOverheadDoors(f: Floor, house: House): { floor: Floor; skip: Set<Item> } {
  const skip = new Set<Item>();
  const lifts = f.devices.filter((it) => it.kind === 'lift' && it.entity);
  if (!lifts.length || !f.doors.some((d) => overheadStyle(d, house))) return { floor: f, skip };
  const doors = f.doors.map((d) => {
    if (!overheadStyle(d, house)) return d;
    const dev = lifts.find((it) => !skip.has(it) && (d.entity ? d.entity === it.entity : (() => { const c = centre(it); return !!c && distToLeaf(d, c) <= NEAR; })()));
    if (!dev) return d;
    skip.add(dev);
    return { ...d, entity: String(dev.entity), ...(typeof d.lift !== 'number' && typeof dev.lift === 'number' ? { lift: dev.lift } : {}) };
  });
  return { floor: { ...f, doors }, skip };
}

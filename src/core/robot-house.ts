// The robots of a house: its devices with a `track:` (#948), as twin.json gives them to the viewer, and what keeps one
// from being shown (#950). Only for those that have one: a house without gets no key and builds as before.
import { toSite } from './frame.ts';
import { MAP_SOURCES, robotKind, trackSpec, type RobotDevice, type TrackSpec } from './robot-track.ts';
import type { House, Item, P2 } from './spec.ts';

/** The house file has something to know the robot's maps by (#957): written when a map is lined up. Only then is a fit
 *  checked; one that says only how the map lies is used as it is. */
export const mapsChecked = (k: TrackSpec): boolean => MAP_SOURCES.includes(k.source) && !!(k.maps || k.map?.signature || k.map?.dock || k.map?.outside);

export function robotsOf(house: Pick<House, 'floors' | 'site'>): RobotDevice[] {
  const out: RobotDevice[] = [];
  let outlines: Record<string, P2[][]> | undefined;
  const rooms = () => (outlines ??= Object.fromEntries(house.floors.map((f) => [f.id, f.rooms.flatMap((r) => (r.points ? [r.points] : r.rects.map(([a, b, c, d]): P2[] => [[a, b], [c, b], [c, d], [a, d]]))).map((o) => o.map((p) => toSite(f.frame, p)))])));
  const take = (it: Item, floor: string, at: number[] | undefined) => {
    const track = trackSpec(it.track);
    if (!track) return;
    const kind = robotKind(it.kind);
    out.push({
      id: it.uid, kind, floor: kind === 'mower' ? 'site' : floor,           // a mower drives on the ground, whichever list it stands in
      ...(it.name && { name: String(it.name) }),
      ...(at && at.length >= 2 && { at: [Number(at[0]), Number(at[1])] as [number, number] }),
      ...(typeof it.entity === 'string' && { entity: it.entity }),
      ...(typeof it.activity === 'string' && { activity: it.activity }),
      track, ...(mapsChecked(track) && { rooms: rooms() }),
    });
  };
  for (const f of house.floors) for (const it of [...f.devices, ...f.furniture]) take(it, f.id, it.at && toSite(f.frame, it.at));
  for (const it of house.site.outdoor ?? []) take(it, 'site', it.at);
  return out;
}

/** What keeps a robot from being shown where it drives: no place on the map for one with GPS, or a map that nobody has
 *  lined up with the drawing. */
export function followProblem(house: Pick<House, 'site'>, r: RobotDevice): 'geo' | 'map' | null {
  if ((r.track.source === 'gps' || r.track.source === 'mammotion') && !house.site.geo) return 'geo';
  return MAP_SOURCES.includes(r.track.source) && !r.track.map && !r.track.maps ? 'map' : null;
}

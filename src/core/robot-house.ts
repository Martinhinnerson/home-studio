// The robots of a house: its devices with a `track:` (#948), as twin.json gives them to the viewer, and what keeps one
// from being shown (#950). Only for those that have one: a house without gets no key and builds as before.
import { toSite } from './frame.ts';
import { robotKind, trackSpec, type RobotDevice } from './robot-track.ts';
import type { House, Item } from './spec.ts';

export function robotsOf(house: Pick<House, 'floors' | 'site'>): RobotDevice[] {
  const out: RobotDevice[] = [];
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
      track,
    });
  };
  for (const f of house.floors) for (const it of [...f.devices, ...f.furniture]) take(it, f.id, it.at && toSite(f.frame, it.at));
  for (const it of house.site.outdoor ?? []) take(it, 'site', it.at);
  return out;
}

/** The vacuums that tell their map or their place in numbers of their own (#954-#956): nothing is shown before `track.map`
 *  says how these lie on the floor. */
export const MAP_SOURCES: readonly string[] = ['dreame', 'xiaomi-map', 'valetudo', 'roborock', 'ecovacs', 'roomba'];
/** What keeps a robot from being shown where it drives: no place on the map for one with GPS, or a map that nobody has
 *  lined up with the drawing. */
export function followProblem(house: Pick<House, 'site'>, r: RobotDevice): 'geo' | 'map' | null {
  if ((r.track.source === 'gps' || r.track.source === 'mammotion') && !house.site.geo) return 'geo';
  return MAP_SOURCES.includes(r.track.source) && !r.track.map ? 'map' : null;
}

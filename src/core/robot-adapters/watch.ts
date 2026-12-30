// All robots of a house that Home Assistant says something of: each by the adapter of its source. A robot placed by
// latitude and longitude needs site.geo: without it it is left out (house-checks.ts says so).
import type { RobotDevice, RobotTrack } from '../robot-track.ts';
import { HISTORY_MS, StateTracker, type HeardHistory, type HeardStates } from './gps.ts';
import { MammotionTracker } from './mammotion.ts';
import type { ToldMap } from '../robot-map.ts';
import type { Answers } from './position-watch.ts';
import { vacuumTrackers } from './vacuum-watch.ts';

type Geo = ConstructorParameters<typeof MammotionTracker>[1];
interface Tracker { readonly places: string[]; readonly told?: ToldMap | null; hear(states: HeardStates, answers?: Answers): void; fill(h: HeardHistory): void; track(now: number): RobotTrack | null }

function trackerOf(r: RobotDevice, geo: Geo | null | undefined): Tracker[] {
  switch (r.track.source) {
    case 'sensors': return [new StateTracker(r, geo ?? null)];
    case 'gps': return geo ? [new StateTracker(r, geo)] : [];
    case 'mammotion': return geo ? [new MammotionTracker(r, geo)] : [];
    default: return vacuumTrackers([r]);                  // the vacuums (#954-#956): nothing before their map is lined up
  }
}

export class RobotWatch {
  readonly trackers: Tracker[];
  private asked = false;
  constructor(robots: readonly RobotDevice[], geo: Geo | null | undefined) { this.trackers = robots.flatMap((r) => trackerOf(r, geo)); }
  hear(states: HeardStates, answers?: Answers): void { for (const t of this.trackers) t.hear(states, answers); }
  /** Ask for the last hours, once, of the entities the places come from. */
  async backfill(ask: (ids: string[], start: Date, end: Date) => Promise<HeardHistory | null | undefined>, now = new Date()): Promise<boolean> {
    const ids = [...new Set(this.trackers.flatMap((t) => t.places))];
    if (this.asked || !ids.length) return false;
    this.asked = true;
    const h = await ask(ids, new Date(now.getTime() - HISTORY_MS), now).catch(() => null);      // no history: the trail starts now
    if (!h) return false;
    for (const t of this.trackers) t.fill(h);
    return true;
  }
  tracks(now: number): RobotTrack[] { return this.trackers.map((t) => t.track(now)).filter((t): t is RobotTrack => !!t); }
}

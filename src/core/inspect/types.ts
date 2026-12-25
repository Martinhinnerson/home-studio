// H10 (#269) · The geometric defects an inspection tour reports. Each finding names one place in the house (a
// reference an agent can pass to inspect/edit), says in one line what is wrong, how bad it is and how big, and
// carries a box in house metres (x, y, z absolute) a camera can frame for its thumbnail.

export type Detector = 'floating' | 'clipping' | 'stairs' | 'terrain' | 'surfaces' | 'doors' | 'windows' | 'walkway' | 'placement';
export type InspectSeverity = 'high' | 'medium' | 'low';
export type Box3 = [number, number, number, number, number, number];   // x0, y0, z0, x1, y1, z1

export interface Finding {
  /** stable across runs for the same defect: detector:ref[:what] */
  key: string;
  detector: Detector;
  severity: InspectSeverity;
  /** the element's id (an item's id or uid, a stair's or room's place) */
  ref: string;
  /** where in the house file ("ground.furniture[4]"), when the ref is not already that */
  place?: string;
  /** the floor it is on, or "site" */
  floor: string;
  reason: string;
  /** metres: the gap, the depth, the length or the side of the area that is wrong; ranks with the severity */
  size: number;
  /** severity weight × size */
  score: number;
  /** every id involved (the ref first); ignore lists match any of them */
  ids: string[];
  box: Box3;
  /** the things to tint in the thumbnail (their uids, as the viewer knows them) */
  uids?: string[];
  /** suppression: what makes repeats alike (the detector, floor and an item's type or model) */
  group?: string;
  /** set on the finding that stands for its repeats */
  similar?: { count: number; refs: string[] };
  /** with `detail`: how far each of the others reaches, one [id, metres] per thing or wall in the way */
  reaches?: [string, number][];
  /** true: a view inside the house (walls cut away); false: from outside */
  interior: boolean;
  /** the side to look from, in plan (a unit vector from the box towards the camera); default south-south-west */
  from?: [number, number];
}

export const WEIGHT: Record<InspectSeverity, number> = { high: 9, medium: 3, low: 1 };
export const r3 = (v: number) => Math.round(v * 1e3) / 1e3;

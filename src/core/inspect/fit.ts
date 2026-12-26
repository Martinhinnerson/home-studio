// How these things stand where they are now (#724): what blocks a door, leaves no way through, or goes into a wall or
// another thing. For a warning after a piece was replaced, in the editor and in `edit`; nothing is refused.
import type { House } from '../spec.ts';
import { houseIgnore, inspectHouse, setAside } from './index.ts';
import type { Finding } from './types.ts';

const FIT = new Set<Finding['detector']>(['doors', 'walkway', 'placement', 'clipping', 'floating']);

/** The findings about these ids, the worst first, without those of little weight and those on the house's ignore list. */
export function fitFindings(house: House, ids: readonly string[], raw?: unknown): Finding[] {
  const about = new Set(ids);
  return setAside(inspectHouse(house, { detail: true }).findings.filter((f) => f.severity !== 'low' && FIT.has(f.detector) && [f.ref, ...f.ids, ...(f.uids ?? [])].some((id) => about.has(id))), houseIgnore(raw)).kept;
}

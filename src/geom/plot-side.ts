// What a side of the property outline is called in a text: "1 (south)". Counted from 1, as the editor counts them, with
// the compass side it faces when no other side faces the same way. The file's setback keys and --json count from 0.
import type { P2 } from '../core/spec.ts';
import { signedArea } from './setbacks.ts';

const WORDS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

/** `north`: the compass bearing of the house's +y (site.geo.north_deg). */
export function plotSide(outline: readonly P2[], edge: number, north = 0): string {
  const turn = signedArea(outline as P2[]) > 0 ? 1 : -1;
  const faces = outline.map((a, i) => { const b = outline[(i + 1) % outline.length]!; const bearing = Math.atan2(turn * (b[1] - a[1]), -turn * (b[0] - a[0])) * 180 / Math.PI + north; return WORDS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8]!; });
  const own = faces[edge];
  return `${edge + 1}${own !== undefined && faces.filter((f) => f === own).length === 1 ? ` (${own})` : ''}`;
}

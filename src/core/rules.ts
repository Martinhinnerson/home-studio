// The design rules (#827): what the check of a house looks for, how serious each is, and the number it goes by. A house
// changes them under `inspect: {rules: {walkway: {level: error, limit: 0.7}}}`; what it does not name is as here.
// The check itself is core/rule-check.ts. It runs when asked, never by an edit; an edit tells only of the breaks it made
// itself (freeBreaks, #914).
import type { House } from './spec.ts';

export type RuleLevel = 'error' | 'warning' | 'off';
export const RULE_LEVELS: readonly RuleLevel[] = ['error', 'warning', 'off'];
export type RuleGroup = 'ways' | 'furniture' | 'building' | 'plot';
export interface RuleLimit { usual: number; min: number; max: number; /** metres, or a share from 0 to 1 */ unit: 'm' | 'share' }
export interface RuleDef { id: string; group: RuleGroup; level: RuleLevel; limit?: RuleLimit; /** one English line, for the command line */ what: string }

const m = (usual: number, min: number, max: number): RuleLimit => ({ usual, min, max, unit: 'm' });

export const RULES = [
  { id: 'door-blocked', group: 'ways', level: 'error', limit: m(0.8, 0.3, 2), what: 'nothing stands where a door or gate opens, or within this distance on either side of it' },
  { id: 'door-swing', group: 'ways', level: 'warning', what: 'an opening door hits no wall and no other door' },
  { id: 'walkway', group: 'ways', level: 'warning', limit: m(0.6, 0.3, 1.5), what: 'there is a way this wide from each door into the room, and along each path' },
  { id: 'stairs', group: 'ways', level: 'error', limit: m(0.03, 0.005, 0.2), what: 'a stair meets the floors it joins, within this distance' },
  { id: 'stair-turn', group: 'ways', level: 'warning', what: 'the wedge steps of a turning or spiral stair are 22 cm deep on the walking line, 5 cm at their narrow end and as deep as the straight ones, with 2 m of free height' },
  { id: 'chair-room', group: 'furniture', level: 'warning', limit: m(0.75, 0.3, 1.5), what: 'there is this much room to pull out a chair, from the edge of the table' },
  { id: 'appliance-room', group: 'furniture', level: 'warning', what: 'the doors of the fridge, oven, dishwasher and washing machine can open, and the floor in front of a stove is clear' },
  { id: 'overlap', group: 'furniture', level: 'warning', limit: m(0.03, 0.005, 0.3), what: 'two things stand no more than this into each other' },
  { id: 'in-wall', group: 'furniture', level: 'warning', limit: m(0.03, 0.005, 0.3), what: 'nothing stands more than this into a wall' },
  { id: 'floating', group: 'furniture', level: 'warning', limit: m(0.02, 0.005, 0.3), what: 'nothing hangs more than this above what is under it' },
  { id: 'window-covered', group: 'furniture', level: 'warning', limit: { usual: 0.25, min: 0.05, max: 1, unit: 'share' }, what: 'tall furniture covers less than this share of a window' },
  { id: 'room-window', group: 'building', level: 'warning', what: 'a room to live in has a window' },
  { id: 'outside-rooms', group: 'furniture', level: 'warning', what: 'furniture stands in a room, and garden things on the plot' },
  { id: 'opening-overlap', group: 'building', level: 'error', what: 'doors and windows in a wall do not overlap' },
  // what free editing (#914) lets an edit leave: the edit is made and these name it
  { id: 'opening-host', group: 'building', level: 'error', what: 'each door and window lies on its wall, inside its ends and clear of other walls' },
  { id: 'opening-clearance', group: 'building', level: 'warning', what: 'each door and window has 10 cm of wall to another wall, to its wall\'s ends and to the next one' },
  { id: 'wall-joint', group: 'building', level: 'warning', what: 'two walls whose corner an edit pulled apart meet again' },
  { id: 'room-overlap', group: 'building', level: 'warning', what: 'two rooms of a floor are not in the same place' },
  { id: 'constraint', group: 'building', level: 'error', what: 'the constraints of the house hold (centred, gaps, heights, parallel walls, stairs)' },
  { id: 'door-form', group: 'building', level: 'warning', what: 'sliding, pocket and double doors have the room they need' },
  { id: 'floor-overlap', group: 'building', level: 'error', what: 'two floors are not in the same height' },
  { id: 'part-member', group: 'building', level: 'warning', what: 'every thing a part of the house names is still in the house' },
  // the building an apartment is in (#917)
  { id: 'home-in-building', group: 'building', level: 'warning', limit: m(2, 0.1, 5), what: 'a home in a larger building stands out of it no farther than this, and its windows and balcony doors look out of it' },
  { id: 'gaps', group: 'building', level: 'off', what: 'rooms are closed by walls and have a roof or a floor over them (off until the house is drawn)' },
  { id: 'ground', group: 'plot', level: 'warning', what: 'the ground does not come up through a floor, and no floor stands in the air' },
  // 44 in, 1.12 m: the depth of a window well from which the International Residential Code wants a ladder or steps (R310)
  { id: 'window-well', group: 'plot', level: 'warning', limit: m(1.1, 0.3, 3), what: 'a window well deeper than this has a grating over it, and nothing else stands where a well is' },
  { id: 'setback', group: 'plot', level: 'error', what: 'each building keeps the distance to the property line that is set there' },
  { id: 'building-limits', group: 'plot', level: 'error', what: 'the limits on what may be built are met' },
  { id: 'path-slope', group: 'plot', level: 'warning', what: 'no path or driveway is steeper than the most set on it' },
  { id: 'far-off', group: 'plot', level: 'warning', what: 'nothing lies far off the plot or the house' },
  { id: 'robot-place', group: 'plot', level: 'warning', what: 'a followed robot can be shown: with GPS the house has a place on the map (site.geo), a vacuum\'s own map is lined up (track.map)' },
] as const satisfies readonly RuleDef[];
export type RuleId = (typeof RULES)[number]['id'];
const BY_ID = new Map<string, RuleDef>(RULES.map((r) => [r.id, r]));
export const ruleDef = (id: string): RuleDef | undefined => BY_ID.get(id);

export interface RuleSetting { level?: RuleLevel; limit?: number }
export type RuleSettings = Record<string, RuleSetting>;

/** Why a limit does not suit a rule, or null. */
export function limitProblem(def: RuleDef, v: unknown): string | null {
  if (!def.limit) return `${def.id} has no limit to set`;
  const { min, max, unit } = def.limit;
  if (typeof v !== 'number' || !Number.isFinite(v)) return `the limit of ${def.id} is ${unit === 'm' ? 'a length in metres' : 'a share from 0 to 1'}`;
  return v < min - 1e-9 || v > max + 1e-9 ? `the limit of ${def.id} is from ${min} to ${max}${unit === 'm' ? ' m' : ''}` : null;
}

/** `inspect.rules` of a house file. What cannot be read is left as usual, with a warning, so the house still opens. */
export function parseRules(v: unknown, warn: (m: string) => void): RuleSettings {
  const out: RuleSettings = {};
  if (v === undefined || v === null) return out;
  if (typeof v !== 'object' || Array.isArray(v)) { warn('inspect.rules: a mapping of a rule to {level, limit}'); return out; }
  for (const [id, raw] of Object.entries(v)) {
    const def = BY_ID.get(id), at = `inspect.rules.${id}`;
    if (!def) { warn(`${at}: there is no such rule (${RULES.map((r) => r.id).join(', ')})`); continue; }
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) { warn(`${at}: {level, limit}`); continue; }
    const { level, limit } = raw as { level?: unknown; limit?: unknown }, one: RuleSetting = {};
    if (level !== undefined && level !== null) { if (RULE_LEVELS.includes(level as RuleLevel)) one.level = level as RuleLevel; else warn(`${at}.level: ${RULE_LEVELS.join(', ')}`); }
    if (limit !== undefined && limit !== null) { const why = limitProblem(def, limit); if (why) warn(`${at}.limit: ${why}`); else one.limit = limit as number; }
    if (Object.keys(one).length) out[id] = one;
  }
  return out;
}

type Ruled = Pick<House, 'rules'>;
/** How serious a rule is in this house. */
export const ruleLevel = (house: Ruled, id: RuleId): RuleLevel => house.rules?.[id]?.level ?? BY_ID.get(id)!.level;
/** The level the house itself gives a rule: what `tour`, `check` and `health` go by, which had levels of their own before. */
export const ownLevel = (house: Ruled, id: RuleId): RuleLevel | undefined => house.rules?.[id]?.level;
/** The number a rule goes by in this house. */
export const ruleLimit = (house: Ruled, id: RuleId): number => house.rules?.[id]?.limit ?? BY_ID.get(id)!.limit!.usual;

// One check of a house against its design rules (core/rules.ts, #827), as KiCad's DRC: it runs when asked and gives one
// list. The checks are those the tour, `check` and `health` already have; here each result comes under a rule, with the
// level the house gives it. Pure: a loaded house in, a list out. The editor and `home-studio rules` show the same one.
import type { House, P2 } from './spec.ts';
import { checkLimits, type LimitResult } from '../geom/building-figures.ts';
import { slopeProblems } from '../geom/path-profile.ts';
import { houseFootprints, setbackReport } from '../geom/setbacks.ts';
import { groundAt, solveTerrain } from '../geom/terrain.ts';
import { houseDoorFormIssues, type DoorFormIssue } from './door-form-checks.ts';
import { lenRaw, showLength } from './display-units.ts';
import { assess, type ApplianceConflict, type SeatConflict } from './feasibility-checks.ts';
import { houseChecks, openingOverlaps, type HeardDoubt, type HouseCheck } from './house-checks.ts';
import { missingMembers } from './house-parts.ts';
import { inEveryState } from './part-states.ts';
import { ruleOf } from './inspect/by-rule.ts';
import { houseIgnore, inspectHouse, setAside } from './inspect/index.ts';
import type { Finding } from './inspect/types.ts';
import { stairwellProblems, type StairwellProblem } from './overlay.ts';
import { wellIssues, type WellIssue } from './well-checks.ts';
import { withinIssues, type WithinIssue } from './within-checks.ts';
import { RULES, ruleLevel, ruleLimit, type RuleId, type RuleLevel } from './rules.ts';
import type { HouseDocument } from './document.ts';
import { openJoints, openingClearanceIssues, openingHostIssues, roomOverlaps, unmetConstraints, type ClearanceIssue, type HostIssue, type OpenJoint, type RoomOverlap, type UnmetConstraint } from './free-breaks.ts';

/** What a result says, for words in another language than `text`. */
export type About =
  | { kind: 'finding'; finding: Finding }
  | { kind: 'chair'; seat: SeatConflict }
  | { kind: 'appliance'; appliance: ApplianceConflict }
  | { kind: 'dark'; room: string }
  | { kind: 'openings' }
  | { kind: 'door-form'; issue: DoorFormIssue }
  | { kind: 'house'; check: HouseCheck }
  | { kind: 'part'; part: string; name: string; member: string; in?: 'replaces'; both?: true }
  | { kind: 'stairwell'; problem: StairwellProblem }
  | { kind: 'setback'; building: string | null; outside: boolean; distance: number; setback: number }
  | { kind: 'well'; issue: WellIssue }
  | { kind: 'within'; issue: WithinIssue }
  | { kind: 'limit'; limit: LimitResult }
  | { kind: 'slope'; name: string; type: string; slope: number; limit: number; stretches: number }
  | { kind: 'host'; issue: HostIssue }
  | { kind: 'clearance'; issue: ClearanceIssue }
  | { kind: 'joint'; joint: OpenJoint }
  | { kind: 'rooms'; rooms: RoomOverlap }
  | { kind: 'constraint'; constraint: UnmetConstraint };

export interface Violation {
  /** the same for the same thing in the next check; what `inspect.ignore` names */
  key: string;
  rule: RuleId;
  level: Exclude<RuleLevel, 'off'>;
  /** a floor's id, or "site" */
  floor: string;
  /** what it is about: the thing to show first */
  ref: string;
  place?: string;
  ids: string[];
  /** where, in plan metres (of the floor, or of the plot) */
  box?: [number, number, number, number];
  /** English, for the command line */
  text: string;
  about: About;
}
export interface RuleReport { errors: number; warnings: number; list: Violation[]; /** left out by `inspect.ignore`, each with the entry that does it */ aside: { violation: Violation; by: string }[] }

const ORDER = new Map<string, number>(RULES.map((r, i) => [r.id, i]));
const round = (p: P2, r = 0.4): [number, number, number, number] => [p[0] - r, p[1] - r, p[0] + r, p[1] + r];

/** `doc`: the file the house was read from, for what only it tells (where a door or window is placed in the file, the
 *  constraints); without it those rules are not checked. `heard`: what Live heard of the robots' maps (#957). */
export function checkRules(house: House, ignore: readonly string[] = [], doc?: HouseDocument, heard?: HeardDoubt): RuleReport {
  // today's house and the planned one, each on its own (#935): two things that are never there at once do not clash
  const all = inEveryState(house, (h) => stateViolations(h, doc, heard), (v) => v.key);
  if (ruleLevel(house, 'part-member') !== 'off') for (const m of missingMembers(house)) {
    const key = `part-member:${m.part}:${m.in ? 'replaces:' : ''}${m.member}`;
    if (!all.some((v) => v.key === key)) all.push({ key, rule: 'part-member', level: ruleLevel(house, 'part-member') as Violation['level'], floor: 'site', ref: m.part, ids: [m.member],
      text: m.both ? `part ${m.name} (${m.part}) both holds ${m.member} and replaces it: it counts as a member. Take it out of one of them (part.set remove or remove_replaces)`
        : m.in ? `part ${m.name} (${m.part}) replaces ${m.member}, which is not in the house: take it out of the part (part.set remove_replaces)`
        : `part ${m.name} (${m.part}) names ${m.member}, which is not in the house: take it out of the part (part.set remove)`, about: { kind: 'part', ...m } });
  }
  all.sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1) || ORDER.get(a.rule)! - ORDER.get(b.rule)! || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const list: Violation[] = [], aside: RuleReport['aside'] = [];
  for (const v of all) { const by = ignoredBy(v, ignore); if (by === null) list.push(v); else aside.push({ violation: v, by }); }
  const errors = list.filter((v) => v.level === 'error').length;
  return { errors, warnings: list.length - errors, list, aside };
}

/** What breaks the rules in one state of the house. */
function stateViolations(house: House, doc?: HouseDocument, heard?: HeardDoubt): Violation[] {
  const all: Violation[] = [], seen = new Set<string>();
  const on = (rule: RuleId) => ruleLevel(house, rule) !== 'off';
  const add = (rule: RuleId, v: Omit<Violation, 'rule' | 'level'>) => {
    const level = ruleLevel(house, rule);
    if (level === 'off' || seen.has(v.key)) return;
    seen.add(v.key);
    all.push({ rule, level, ...v });
  };

  for (const f of inspectHouse(house, { detail: true }).findings) add(ruleOf(f), {
    key: f.key, floor: f.floor, ref: f.ref, place: f.place, ids: f.ids, box: [f.box[0], f.box[1], f.box[3], f.box[4]], text: f.reason, about: { kind: 'finding', finding: f } });

  if (on('chair-room') || on('appliance-room') || on('room-window')) {
    for (const f of house.floors) {
      const a = assess({ ...house, floors: [f] }, { pullOut: ruleLimit(house, 'chair-room') });
      const near = (id: string) => (a.items[id] ? { box: round(a.items[id].at as P2) } : {});
      for (const s of a.seating) add('chair-room', { key: `chair-room:${s.seat}`, floor: f.id, ref: s.seat, ids: [s.seat, s.at, ...s.by.map((h) => h.id)], ...near(s.seat),
        text: `${s.seat} at ${s.at}: ${showLength(s.free)} of the ${showLength(s.need)} to pull it out is free, ${s.by.map((h) => h.id).join(', ')} in the way`, about: { kind: 'chair', seat: s } });
      for (const s of a.appliances) add('appliance-room', { key: `appliance-room:${s.item}`, floor: f.id, ref: s.item, ids: [s.item, ...s.by.map((h) => h.id)], ...near(s.item),
        text: `${s.item} (${s.type}): ${showLength(s.free)} of the ${showLength(s.need)} its door needs is free, ${s.by.map((h) => h.id).join(', ')} in the way`, about: { kind: 'appliance', appliance: s } });
      for (const d of a.windows.dark) {
        const r = f.rooms.find((x) => `${f.id}/${x.key}` === d.room), q = r?.rects[0];
        add('room-window', { key: `room-window:${d.room}`, floor: f.id, ref: d.room, place: r?.src, ids: [d.room], ...(q ? { box: [q[0], q[1], q[2], q[3]] } : {}), text: `${d.name} (${d.room}) has no window`, about: { kind: 'dark', room: d.name } });
      }
    }
  }

  for (const v of freeViolations(house, doc, on)) add(v.rule, v);
  for (const d of houseDoorFormIssues(house)) {
    const door = house.floors.find((f) => f.id === d.floor)?.doors.find((x) => x.src === d.id);
    add('door-form', { key: `door-form:${d.id}:${d.code}`, floor: d.floor, ref: d.id, ids: [d.id], ...(door ? { box: round([(door.hinge[0] + door.free[0]) / 2, (door.hinge[1] + door.free[1]) / 2], 0.6) } : {}), text: d.message, about: { kind: 'door-form', issue: d } });
  }
  for (const s of stairwellProblems(house)) {
    const q = house.floors.find((f) => f.id === s.floor)?.stairs.find((x) => x.src === s.stair)?.rect.map(Number);
    add('stairs', { key: `stairwell:${s.stair}`, floor: s.floor, ref: s.stair, ids: [s.stair, s.upper], ...(q ? { box: [q[0], q[1], q[2], q[3]] } : {}), text: s.message, about: { kind: 'stairwell', problem: s } });
  }
  for (const c of houseChecks(house, heard)) {
    if (c.code === 'floor-overlap') add('floor-overlap', { key: `floor-overlap:${c.lower}:${c.upper}`, floor: c.upper, ref: c.upper, ids: [c.lower, c.upper], text: c.message, about: { kind: 'house', check: c } });
    else if (c.code === 'robot-place') add('robot-place', { key: `robot-place:${c.id}`, floor: c.floor, ref: c.id, ids: [c.id], ...(c.at ? { box: round(c.at, 0.6) } : {}), text: c.message, about: { kind: 'house', check: c } });
    else add('far-off', { key: `far-off:${c.id}`, floor: c.floor, ref: c.id, place: c.src, ids: [c.id], text: c.message, about: { kind: 'house', check: c } });
  }

  if (on('window-well')) for (const w of wellIssues(house, ruleLimit(house, 'window-well'))) add('window-well', { key: `window-well:${w.code}:${w.src}${w.thing ? `:${w.thing}` : ''}`, floor: w.floor, ref: w.src, place: w.src, ids: [w.src, ...(w.thing ? [w.thing] : [])], box: w.box,
    text: w.code === 'deep' ? `the window well at ${w.src} is ${lenRaw(w.size)} deep and has no grating (window_well: {grating: true}) or other guard`
      : w.code === 'dry' ? `the ground does not reach the window well at ${w.src}, so nothing is dug out` : `the window well at ${w.src} is where ${w.name} stands`, about: { kind: 'well', issue: w } });

  if (on('home-in-building')) for (const w of withinIssues(house, ruleLimit(house, 'home-in-building'), doc?.raw())) {
    const at = { floor: w.floor, box: round(w.at, w.code === 'out' ? 2 : 0.8), about: { kind: 'within' as const, issue: w } };
    if (w.code === 'out') add('home-in-building', { key: 'home-in-building:out', ref: w.floor, ids: [w.floor], text: `the home stands ${lenRaw(w.by)} out of the building it is in (site.within.outline)`, ...at });
    else add('home-in-building', { key: `home-in-building:${w.src}`, ref: w.src, place: w.src, ids: [w.src], text: `${w.src} (${w.kind}) looks into the building the home is in instead of out`, ...at });
  }

  if (on('setback')) {
    const prints = new Map(houseFootprints(house).map((f) => [f.building, f.rect]));
    for (const b of setbackReport(house)?.buildings ?? []) {
      if (b.status === 'ok') continue;
      const e = b.edges.reduce((x, y) => (y.short > x.short ? y : x), b.edges[0]!), who = b.building ?? 'the house', q = prints.get(b.building);
      add('setback', { key: `setback:${b.building ?? 'house'}`, floor: 'site', ref: `building:${b.building ?? 'house'}`, ids: b.building ? [b.building] : [], ...(q ? { box: [q[0], q[1], q[2], q[3]] } : {}),
        text: b.status === 'outside' ? `${who} crosses the property line or stands outside it` : `${who} is ${lenRaw(e.distance)} from the property line, where ${lenRaw(e.setback)} is set`,
        about: { kind: 'setback', building: b.building, outside: b.status === 'outside', distance: e.distance, setback: e.setback } });
    }
  }
  // a building that is not there yet does not count; the limit's own list says so
  if (on('building-limits') && house.site.limits) for (const l of checkLimits(house)) if (l.status !== 'met') add('building-limits', { key: `building-limits:${l.name}`, floor: 'site', ref: l.name, ids: l.buildings,
    text: l.findings.filter((f) => f.status !== 'missing').map((f) => f.message).join('; ') || `${l.name}: cannot be checked`, about: { kind: 'limit', limit: l } });
  if (on('path-slope')) {
    const grid = house.site.features?.length ? solveTerrain(house.site) : null, by = new Map<string, ReturnType<typeof slopeProblems>>();
    for (const s of slopeProblems(house.site.features, grid ? (x, y) => groundAt(grid, x, y) - house.site.grade : undefined)) by.set(s.id, [...(by.get(s.id) ?? []), s]);
    for (const [id, list] of by) {
      const top = list.reduce((a, b) => (Math.abs(b.slope) > Math.abs(a.slope) ? b : a)), pct = (v: number) => Math.round(Math.abs(v) * 10) / 10;
      add('path-slope', { key: `path-slope:${id}`, floor: 'site', ref: id, ids: [id], text: `${top.type} ${top.name} slopes ${pct(top.slope)} %, the most set on it is ${pct(top.limit)} %`,
        about: { kind: 'slope', name: top.name, type: top.type, slope: pct(top.slope), limit: pct(top.limit), stretches: list.length } });
    }
  }

  return all;
}

type Found = Omit<Violation, 'level'>;
/** The results of the rules free editing names (#914): doors and windows off their wall or over each other, corners pulled apart, rooms in the same place, constraints
 *  that do not hold. `on`: whether a rule is checked. */
function freeViolations(house: House, doc: HouseDocument | undefined, on: (rule: RuleId) => boolean): Found[] {
  const out: Found[] = [];
  if (doc && on('opening-host')) for (const o of openingHostIssues(doc)) out.push({ rule: 'opening-host', key: `opening-host:${o.opening}`, floor: o.floor, ref: o.opening, place: o.opening, ids: [o.opening, o.wall], ...wallBox(house, o.floor, o.wall),
    text: `${o.opening} (${o.kind}): ${o.code === 'blocked' ? 'it is inside another wall' : 'it runs off its wall'}: ${o.message}`, about: { kind: 'host', issue: o } });
  if (on('opening-overlap')) for (const o of openingOverlaps(house)) out.push({ rule: 'opening-overlap', key: `opening-overlap:${o.wall}:${o.message.replace(/^.*?: /, '').replace(/ overlap.*$/, '')}`, floor: o.floor, ref: o.wall, place: house.floors.find((f) => f.id === o.floor)?.walls.find((w) => ((w as { id?: string }).id ?? w.src) === o.wall)?.src, ids: o.ids, ...wallBox(house, o.floor, o.wall), text: o.message, about: { kind: 'openings' } });
  if (doc && on('opening-clearance')) for (const o of openingClearanceIssues(doc)) out.push({ rule: 'opening-clearance', key: `opening-clearance:${o.opening}${o.other ? `:${o.other}` : ''}`, floor: o.floor, ref: o.opening, place: o.opening, ids: [o.opening, o.other ?? o.wall], ...wallBox(house, o.floor, o.wall),
    text: `${o.opening} (${o.kind}): ${o.message}`, about: { kind: 'clearance', issue: o } });
  if (on('wall-joint')) for (const j of openJoints(house)) out.push({ rule: 'wall-joint', key: `wall-joint:${j.a}:${j.b}`, floor: j.floor, ref: j.a, place: j.a, ids: [j.a, j.b], box: round(j.at, 0.3),
    text: `${j.a} stops ${lenRaw(j.gap)} past the end of ${j.b}, on its line: the corner between them is open`, about: { kind: 'joint', joint: j } });
  if (on('room-overlap')) for (const r of roomOverlaps(house)) out.push({ rule: 'room-overlap', key: `room-overlap:${r.ids[0]}:${r.ids[1]}`, floor: r.floor, ref: r.a, place: r.a, ids: r.ids, box: r.box,
    text: `${r.names[0]} (${r.ids[0]}) and ${r.names[1]} (${r.ids[1]}) are in the same place, over ${r.area} m²`, about: { kind: 'rooms', rooms: r } });
  if (doc && on('constraint')) for (const c of unmetConstraints(doc)) out.push({ rule: 'constraint', key: `constraint:${c.id}`, floor: 'site', ref: c.id, ids: [c.id], text: c.message, about: { kind: 'constraint', constraint: c } });
  return out;
}
function wallBox(house: House, floor: string, src: string): { box?: [number, number, number, number] } {
  const r = house.floors.find((f) => f.id === floor)?.walls.find((w) => w.src === src || (w as { id?: string }).id === src)?.rect;
  return r ? { box: [r[0], r[1], r[2], r[3]] } : {};
}

/** The keys of the breaks of the rules free editing names, for telling which an edit made (#914); cheap next to checkRules. */
export function freeBreaks(doc: HouseDocument): Violation[] {
  let house: House;
  try { house = doc.house(); } catch { return []; }
  const level = (rule: RuleId) => ruleLevel(house, rule), ignore = houseIgnore(doc.raw());
  return inEveryState(house, (h) => freeViolations(h, doc, (rule) => level(rule) !== 'off'), (v) => v.key).flatMap((v) => {
    const one: Violation = { ...v, level: level(v.rule) as Violation['level'] };
    return ignoredBy(one, ignore) === null ? [one] : [];
  });
}

/** The breaks in `after` that `before` did not have. */
export const newBreaks = (before: readonly Violation[], after: readonly Violation[]): Violation[] => {
  const had = new Set(before.map((v) => v.key));
  return after.filter((v) => !had.has(v.key));
};

/** The entry of an ignore list that leaves a result out, or null: the tour's own rule for its findings, for the others the key, the thing or the rule. */
function ignoredBy(v: Violation, ignore: readonly string[]): string | null {
  const hit = (entry: string) => entry === v.key || entry === v.rule || (v.about.kind === 'finding' ? setAside([v.about.finding], [entry]).aside > 0 : entry === v.ref || entry === v.place);
  return ignore.find(hit) ?? null;
}

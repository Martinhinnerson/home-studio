// The design rules and the results of a check (#827) in the editor's language: names, not ids. The rules are
// core/rules.ts, the results core/rule-check.ts.
import { doubtWords } from './robot-doubt-words.ts';
import type { House } from '../core/spec.ts';
import { showLength } from '../core/display-units.ts';
import type { Finding } from '../core/inspect/types.ts';
import type { Violation } from '../core/rule-check.ts';
import type { RuleGroup, RuleId, RuleLevel } from '../core/rules.ts';
import type { Editor } from './editor.ts';
import { elementName, elements, floorName } from './find-select.ts';
import { cm, metres, nameOf, names, things, type Thing } from './fits-logic.ts';
import { findingWords, otherName } from './limit-words.ts';
import { byRef } from './selection-actions.ts';
import { msg, t } from './i18n.ts';

export const GROUP_NAMES: Record<RuleGroup, string> = { ways: msg('Doors, stairs and ways through'), furniture: msg('Furniture'), building: msg('The building'), plot: msg('The plot') };
export const LEVEL_NAMES: Record<RuleLevel, string> = { error: msg('Error'), warning: msg('Warning'), off: msg('Off') };

/** Each rule's name, and what its number is (or where it is set). */
export const RULE_NAMES: Record<RuleId, { name: string; limit?: string; note?: string }> = {
  'door-blocked': { name: msg('Nothing in the way of a door or gate'), limit: msg('Free on either side') },
  'door-swing': { name: msg('Doors open without hitting a wall or each other') },
  walkway: { name: msg('Room to walk'), limit: msg('Narrowest way through') },
  stairs: { name: msg('Stairs meet the floors'), limit: msg('Most out of line') },
  'stair-turn': { name: msg('Turning and spiral stairs are easy to walk on') },
  'chair-room': { name: msg('Room to pull out chairs'), limit: msg('From the edge of the table') },
  'appliance-room': { name: msg('Room to open the doors of appliances') },
  overlap: { name: msg('Things do not stand in each other'), limit: msg('Most overlap') },
  'in-wall': { name: msg('Things do not stand in a wall'), limit: msg('Most overlap') },
  floating: { name: msg('Nothing hangs in the air'), limit: msg('Largest gap below') },
  'window-covered': { name: msg('Tall furniture leaves windows free'), limit: msg('Most covered (%)') },
  'outside-rooms': { name: msg('Furniture stands in a room, garden things on the plot') },
  'room-window': { name: msg('Every room to live in has a window') },
  'opening-overlap': { name: msg('Doors and windows do not overlap') },
  'opening-host': { name: msg('Doors and windows lie on their wall') },
  'opening-clearance': { name: msg('Doors and windows have wall beside them') },
  'wall-joint': { name: msg('Corners pulled apart meet again') },
  'room-overlap': { name: msg('Rooms do not lie over each other') },
  constraint: { name: msg('What a rule holds in place stays there'), note: msg('These rules are in House settings, under Rules and limits.') },
  'door-form': { name: msg('Sliding, pocket and double doors have the room they need') },
  'floor-overlap': { name: msg('Floors do not overlap in height') },
  'part-member': { name: msg('Parts of the house name only what is there') },
  'home-in-building': { name: msg('The home stands right in its building'), limit: msg('Farthest out of the building') },
  gaps: { name: msg('No gaps: walls all round and a roof above'), note: msg('For a house that is drawn to the end.') },
  ground: { name: msg('The ground stays below the floors') },
  'window-well': { name: msg('Window wells are safe and have room'), limit: msg('Deepest without a grating') },
  setback: { name: msg('Distance to the property line'), note: msg('The distances are set on the property line, under Whole plot.') },
  'building-limits': { name: msg('Limits on what may be built'), note: msg('The limits are set under Whole plot.') },
  'path-slope': { name: msg('Paths and driveways are not too steep'), note: msg('The steepest slope is set on each path.') },
  'far-off': { name: msg('Nothing lies far away from the house') },
  'robot-place': { name: msg('Robots that are followed can be shown') },
};

/** One finding of the inspection tour in one line. */
function headline(f: Finding, name: (id: string) => string): string {
  const [a, b] = [name(f.ids[0] ?? f.ref), f.ids[1] ? name(f.ids[1]) : ''], what = f.key.slice(f.detector.length + f.ref.length + 2);
  switch (f.detector) {
    case 'doors': return what.startsWith('gate:') ? t('The gate in {name} is blocked: {thing} stands in the way', { name: a, thing: b })
      : what.startsWith('swing:') ? t('{a} and {b} hit each other when both are open', { a, b })
      : what === 'wall' ? t('{name} hits a wall when it opens', { name: a }) : t('{name} is blocked: {thing} stands in the way', { name: a, thing: b });
    case 'walkway': return t('{name}: no {width} wide way through', { name: a, width: cm(f.floor === 'site' ? walkway : f.size) });
    case 'placement': return what === 'plot' ? t('{name} stands outside the property outline', { name: a }) : what === 'outside' ? t('{name} stands outside every room', { name: a }) : t('{name} goes through a wall', { name: a });
    case 'clipping': return what === 'building' ? t('{name} stands inside a building', { name: a }) : what.startsWith('wall:') || /\.walls\[|^wall/.test(f.ids[1] ?? '') ? t('{name} stands partly inside a wall', { name: a }) : t('{a} and {b} take up the same space', { a, b });
    case 'stairs': return what === 'turn-depth' ? t('{name}: the wedge steps are too shallow on the walking line', { name: a })
      : what === 'turn-uneven' ? t('{name}: the wedge steps are not as deep as the straight ones', { name: a })
      : what === 'turn-narrow' ? t('{name}: the wedge steps are too small at their narrow end', { name: a })
      : what === 'turn-headroom' ? t('{name}: too low to walk under the turn above', { name: a })
      : t('{name}: top or bottom does not meet the floor', { name: a });
    case 'floating': return t('{name} floats above the floor', { name: a });
    case 'windows': return t('{thing} stands in front of a window', { thing: b });
    case 'surfaces': return what === 'ceiling' ? t('{name} has nothing above it', { name: a }) : what === 'floor' ? t('{name} has no floor', { name: a })
      : what === 'near-miss' ? t('Two walls almost meet: {a} and {b}', { a, b }) : t('{name} has an edge without a wall, {length} long', { name: a, length: metres(f.size) });
    default: return what === 'floating' ? t('{name} stands above the ground', { name: a }) : what.startsWith('pad:') ? t('{name} crosses a flat area at another height', { name: a }) : t('The ground comes up through {name}', { name: a });
  }
}
let walkway = 0.6;

/** What the things of a finding are called, by id or place. */
function namer(ed: Editor): (id: string) => string {
  const known = elements(ed), byId = new Map((known?.els ?? []).flatMap((e) => (e.src ? [[e.id, e], [e.src, e]] : [[e.id, e]]) as [string, typeof e][]));
  return (id) => {
    const e = byId.get(id), text = e ? elementName(ed, e) : byRef(ed, id)?.label ?? id.split('/').pop()!;
    return text.charAt(0).toUpperCase() + text.slice(1);
  };
}
/** One finding in words, for a message elsewhere (#724). */
export const layoutWords = (ed: Editor, f: Finding): string => headline(f, namer(ed));

/** What says each result of one check in a line. */
export function resultWords(ed: Editor, house: House): (v: Violation) => string {
  const name = namer(ed), floors = new Map<string, Map<string, Thing>>();
  const on = (floor: string) => floors.get(floor) ?? floors.set(floor, things(house, floor)).get(floor)!;
  walkway = house.rules?.walkway?.limit ?? 0.6;
  return (v) => {
    const a = v.about, m = on(v.floor);
    switch (a.kind) {
      case 'finding': return headline(a.finding, name);
      case 'chair': return t('{seat} at {table}: {free} of the {need} needed to pull it out. In the way: {what}.', { seat: nameOf(m, a.seat.seat), table: nameOf(m, a.seat.at), free: cm(a.seat.free), need: cm(a.seat.need), what: names(m, a.seat.by.map((h) => h.id)) });
      case 'appliance': return t('{item}: {free} of the {need} its door needs is free. In the way: {what}.', { item: nameOf(m, a.appliance.item), free: cm(a.appliance.free), need: cm(a.appliance.need), what: names(m, a.appliance.by.map((h) => h.id)) });
      case 'dark': return t('{room} has no window.', { room: a.room });
      case 'openings': return t('Two doors or windows overlap in {wall}', { wall: name(v.ref) });
      case 'door-form': return a.issue.code === 'double-narrow' ? t('{name}: a double door this narrow has leaves too narrow to walk through', { name: a.issue.name }) : t('{name}: there is not enough wall beside it for the door to slide into', { name: a.issue.name });
      case 'stairwell': return t('{name}: the stair and its opening on {floor} are out of line', { name: name(a.problem.stair), floor: floorName(ed, a.problem.upper) });
      case 'setback': return a.outside ? t('{name} crosses the property line, or stands outside it', { name: otherName(a.building) }) : t('{name} is {distance} from the property line, at least {min} is set', { name: otherName(a.building), distance: metres(a.distance), min: metres(a.setback) });
      case 'well': {
        const w = a.issue, at = name(w.src);
        return w.code === 'deep' ? t('{name}: the window well is {depth} deep. Put a grating on it or a railing round it.', { name: at, depth: metres(w.size) })
          : w.code === 'dry' ? t('{name}: the ground does not reach up to the window well, so nothing is dug out.', { name: at })
          : t('{name}: the window well is where {thing} stands.', { name: at, thing: w.building !== undefined ? otherName(w.building) : name(w.thing!) });
      }
      case 'within': return a.issue.code === 'out' ? t('The home stands {distance} out of the building it is in. Move the building, or check its outline.', { distance: metres(a.issue.by) })
        : t('{name} looks into the building instead of out', { name: name(a.issue.src) });
      case 'limit': {
        const l = house.site.limits?.find((x) => x.name === a.limit.name);
        return `${a.limit.name}: ${(l ? findingWords(house, l, { ...a.limit, missing: [] }, new Set()) : []).join(' ') || t('Cannot be checked')}`;
      }
      case 'part': return a.both ? t('The part {name} both holds {member} and says that it replaces it. It counts as in the part.', { name: a.name, member: a.member })
        : a.in === 'replaces' ? t('The part {name} replaces something that is no longer in the house ({member}).', { name: a.name, member: a.member })
        : t('The part {name} names something that is no longer in the house ({member}).', { name: a.name, member: a.member });
      case 'host': return a.issue.code === 'blocked' ? t('{name} is inside another wall', { name: name(a.issue.opening) }) : t('{name} runs off the end of its wall', { name: name(a.issue.opening) });
      case 'clearance': return a.issue.other ? t('{a} and {b} have too little wall between them', { a: name(a.issue.other), b: name(a.issue.opening) })
        : t('{name} has too little wall beside it', { name: name(a.issue.opening) });
      case 'joint': return t('{a} and {b} no longer meet: the corner between them is open', { a: name(a.joint.a), b: name(a.joint.b) });
      case 'rooms': return t('{a} and {b} are in the same place', { a: a.rooms.names[0], b: a.rooms.names[1] });
      case 'constraint': return t('The rule {id} no longer holds: {what}', { id: a.constraint.id, what: a.constraint.text });
      case 'slope': return t('{name} slopes {slope} %, the most set on it is {limit} %', { name: a.name, slope: String(a.slope), limit: String(a.limit) });
      case 'house': {
        const c = a.check;
        if (c.code === 'robot-place' && c.why === 'map') return t('{name} has a map of its own that is not lined up with the drawing yet, so it is not shown.', { name: c.name });
        if (c.code === 'robot-place' && c.doubt) return doubtWords(c.doubt, c.name);
        if (c.code === 'robot-place') return t('{name} tells its place by GPS, but the house has no place on the map yet. Set it under House settings, Place on map.', { name: c.name });
        if (c.code === 'floor-overlap') return t('{upper} and {lower} overlap in height: {upper} is at {z}, below the top of {lower} at {top}.', { upper: floorName(ed, c.upper), lower: floorName(ed, c.lower), z: showLength(c.upperZ), top: showLength(c.lowerTop) });
        const p = { id: name(c.id), x: showLength(c.at[0]), y: showLength(c.at[1]), margin: showLength(c.margin) };
        return c.of === 'plot' ? t('{id} at {x}, {y} is far off the plot, more than {margin} outside it.', p) : t('{id} at {x}, {y} is far off the house, more than {margin} outside it.', p);
      }
    }
  };
}

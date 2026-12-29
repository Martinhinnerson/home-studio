// Spatial audio planning (Q3, #325), first slice: speakers and listening positions on a plan.
// A speaker is a device or furniture item with `kind: speaker` (at, optional height, facing, pair, role, entity); a
// listening position is one with `kind: listening` (at, optional height, facing, room). Everything here is an
// ESTIMATE from plan geometry (straight lines, inverse-distance level, no room acoustics). What Home Assistant says
// (playing, volume, group) is a separate thing: `reportedStates` reads a states file and is never mixed in.
// Angles are degrees counter-clockwise from +x (east); relative angles are positive to the listener's left.
import type { Floor, House, Item, P2 } from './spec.ts';
import { crosses, inQuad, inRoom, wallPieces, type Piece } from './coverage.ts';
import { passesOver } from './wall-top.ts';

export const SPEED_OF_SOUND = 343;        // m/s
export const IDEAL_INCLUDED_ANGLE = 60;   // degrees at the listener between a stereo pair
export const TALL_ITEM = 1.2;             // an item taller than this (m) blocks the straight line
export const DEFAULT_SPEAKER_HEIGHT = 1.0, DEFAULT_LISTENING_HEIGHT = 1.1;
export const ROLES = ['left', 'right', 'center', 'sub', 'surround'] as const;
/** A pair counts as even from a seat within these differences: distance (m) and angle either side of the facing (degrees). */
export const EVEN_DISTANCE = 0.1, EVEN_ANGLE = 5;

const D2R = Math.PI / 180;
const r1 = (v: number) => Math.round(v * 10) / 10, r2 = (v: number) => Math.round(v * 100) / 100;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const wrap = (a: number) => ((a % 360) + 540) % 360 - 180;   // -180..180

export interface Blocker { kind: 'wall' | 'item'; id: string; name?: string }
export interface SpeakerPlace {
  id: string; name?: string; src: string; at: P2; height: number; facing: number | null; facingAssumed: boolean;
  pair?: string; role?: string; entity?: string; room: string | null; assumed: string[];
}
export interface ListeningPlace {
  id: string; name?: string; src: string; at: P2; height: number; facing: number | null; facingAssumed: boolean; room: string | null; assumed: string[];
}
export interface SpeakerEstimate {
  speaker: string; role?: string; pair?: string;
  distance: number;          // m, 3-D (heights included)
  angle: number;             // degrees from the listener's facing, positive to the left; null facing -> from east
  offAxis: number | null;    // degrees between the speaker's facing and the line to the listener
  blocked: boolean; blockedBy?: Blocker;
}
export interface PairEstimate {
  pair: string; left: string; right: string;
  includedAngle: number;     // degrees at the listener between the two speakers (ideal ~60)
  distanceDiff: number;      // m, |left - right|
  timeOffsetMs: number;      // |difference| / 343 m/s
  levelDiffDb: number;       // 20 log10(far / near): inverse-distance, free field
  nearer: 'left' | 'right' | 'equal';
  blocked: boolean;
  swapped: boolean;          // the `left` role speaker is on the listener's right (roles given, seen from this seat)
}
export interface ListeningEstimate extends ListeningPlace { speakers: SpeakerEstimate[]; pairs: PairEstimate[] }
export interface FloorAudio { floor: string; speakers: SpeakerPlace[]; listening: ListeningEstimate[]; skipped: string[] }
export interface AudioReport {
  version: 1;
  estimates: { note: string; floors: FloorAudio[]; assumptions: string[] };
  reported?: ReportedStates;     // only with a states file; never mixed into the estimates
}
export const AUDIO_ASSUMPTIONS = [
  'all figures are estimates from the plan, not measurements: straight lines, free field, no reflections or room modes',
  `distance is 3-D from the speaker's and listener's heights (defaults ${DEFAULT_SPEAKER_HEIGHT} m and ${DEFAULT_LISTENING_HEIGHT} m); angles are on the plan`,
  `time offset = distance difference / ${SPEED_OF_SOUND} m/s; level difference = 20·log10(far/near), inverse distance only`,
  `ideal stereo included angle is about ${IDEAL_INCLUDED_ANGLE}°; angles are relative to the listener's facing, positive to the left`,
  `a path is blocked by a wall (a door or open passage in it is clear; a window is not) or by an item taller than ${TALL_ITEM} m that the line crosses`,
  'only speakers in the same room as the listening position are counted; with no facing given, a listener faces its speakers and a speaker faces its listeners (marked assumed)',
];

// ---- reading the plan --------------------------------------------------------------------------------------------

const centreOf = (it: Item): P2 | null => Array.isArray(it.at) && it.at.length >= 2 && it.at.every(Number.isFinite) ? [Number(it.at[0]), Number(it.at[1])]
  : Array.isArray(it.rect) ? [(it.rect[0] + it.rect[2]) / 2, (it.rect[1] + it.rect[3]) / 2] : null;
const kindOf = (it: Item) => String(it.kind ?? '');

/** The plan polygon of an item (rect, cylinder or rotated box), or null when it cannot be placed. */
function footprint(it: Item): P2[] | null {
  if (Array.isArray(it.rect) && it.rect.length >= 4) { const [a, b, c, d] = it.rect.map(Number); return [[a, b], [c, b], [c, d], [a, d]]; }
  const at = centreOf(it);
  if (!at) return null;
  const r = it.type === 'cylinder' ? Number(it.r ?? 0.3) : null;
  const w = r ? r * 2 : Number(it.size?.[0] ?? 1), d = r ? r * 2 : Number(it.size?.[1] ?? 1);
  const a = Number(it.rot ?? 0) * D2R, c = Math.cos(a), s = Math.sin(a);
  return ([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]] as P2[]).map(([x, y]) => [at[0] + x * c - y * s, at[1] + x * s + y * c] as P2);
}
/** Top of an item (m above the floor): z (default 0) plus its height; null when the height is not known. */
const topOf = (it: Item): number | null => {
  // on a speaker or a listening position `height` is where the sound is, not how tall the thing is
  const h = num(it.size?.[2]) ?? num((it as any).h) ?? (it.kind === 'speaker' || it.kind === 'listening' ? null : num((it as any).height));
  return h == null ? null : (num(it.z) ?? 0) + h;
};

/** Where the line p..c crosses the line through a and b. */
function meet(p: P2, c: P2, a: P2, b: P2): P2 {
  const dx = c[0] - p[0], dy = c[1] - p[1], ex = b[0] - a[0], ey = b[1] - a[1], den = dx * ey - dy * ex;
  const t = den ? ((a[0] - p[0]) * ey - (a[1] - p[1]) * ex) / den : 0;
  return [p[0] + dx * t, p[1] + dy * t];
}

function blockerOf(floor: Floor, from: P2, to: P2, ignore: Set<Item>, heights: [number, number]): Blocker | undefined {
  const hits: { t: number; b: Blocker }[] = [];
  const along = (p: P2) => Math.hypot(p[0] - from[0], p[1] - from[1]);
  const far = along(to) || 1, zAt = (p: P2) => heights[0] + (heights[1] - heights[0]) * Math.min(1, along(p) / far);
  for (const w of floor.walls) {
    const id = (w as any).id ?? w.src;
    const pieces: Piece[] = wallPieces(w).filter(p => !inQuad(from, p.quad) && !inQuad(to, p.quad));
    for (const pc of pieces) for (let i = 0; i < 4; i++) {
      const a = pc.quad[i], b = pc.quad[(i + 1) % 4];
      if (crosses(from, to, a, b) && !passesOver(w, zAt(meet(from, to, a, b)))) { hits.push({ t: along([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]), b: { kind: 'wall', id: String(id) } }); break; }
    }
  }
  for (const it of [...floor.furniture, ...floor.devices]) {
    if (ignore.has(it)) continue;
    const top = topOf(it), fp = footprint(it);
    if (top == null || top <= TALL_ITEM || !fp || inQuad(from, fp, 0) || inQuad(to, fp, 0)) continue;
    for (let i = 0; i < fp.length; i++) if (crosses(from, to, fp[i], fp[(i + 1) % fp.length])) {
      hits.push({ t: along(centreOf(it) ?? from), b: { kind: 'item', id: it.uid, ...(it.name ? { name: String(it.name) } : {}) } });
      break;
    }
  }
  hits.sort((a, b) => a.t - b.t);
  return hits[0]?.b;
}

const angleTo = (a: P2, b: P2) => Math.atan2(b[1] - a[1], b[0] - a[0]) / D2R;
const roomKey = (floor: Floor, p: P2, explicit: unknown): string | null =>
  typeof explicit === 'string' && explicit ? explicit : floor.rooms.find(r => inRoom(p, r))?.key ?? null;

/** The speakers of a floor (items of kind speaker, devices and furniture). */
export function floorSpeakers(floor: Floor, skipped: string[] = []): SpeakerPlace[] {
  const out: SpeakerPlace[] = [];
  for (const it of [...floor.devices, ...floor.furniture]) {
    if (kindOf(it) !== 'speaker') continue;
    const at = centreOf(it);
    if (!at) { skipped.push(`${it.src}: speaker without at, cannot place it`); continue; }
    const assumed: string[] = [];
    const height = num((it as any).height) ?? (assumed.push('height'), DEFAULT_SPEAKER_HEIGHT);
    // no `facing`: the item's front, as everywhere else (rot 0 faces north, degrees counter-clockwise); facing is from east
    const rot = num(it.rot);
    const facing = num((it as any).facing) ?? (rot == null ? null : wrap(90 + rot));
    const entity = (it as any).entity ?? (it as any).entity_id;
    out.push({
      id: it.uid, ...(it.name ? { name: String(it.name) } : {}), src: it.src, at, height, facing, facingAssumed: false,
      ...(typeof (it as any).pair === 'string' ? { pair: (it as any).pair } : {}),
      ...(typeof (it as any).role === 'string' ? { role: (it as any).role } : {}),
      ...(typeof entity === 'string' ? { entity } : {}), room: roomKey(floor, at, (it as any).room), assumed,
    });
  }
  return out;
}

/** The listening positions of a floor (items of kind listening). */
export function floorListening(floor: Floor, skipped: string[] = []): ListeningPlace[] {
  const out: ListeningPlace[] = [];
  for (const it of [...floor.devices, ...floor.furniture]) {
    if (kindOf(it) !== 'listening') continue;
    const at = centreOf(it);
    if (!at) { skipped.push(`${it.src}: listening position without at, cannot place it`); continue; }
    const assumed: string[] = [];
    const height = num((it as any).height) ?? (assumed.push('height'), DEFAULT_LISTENING_HEIGHT);
    out.push({ id: it.uid, ...(it.name ? { name: String(it.name) } : {}), src: it.src, at, height, facing: num((it as any).facing), facingAssumed: false, room: roomKey(floor, at, (it as any).room), assumed });
  }
  return out;
}

/** How even a stereo pair is from one seat: the difference between the two angles off the facing, and the verdict. */
export function pairBalance(l: ListeningEstimate, p: PairEstimate): { angleDiff: number; even: boolean } {
  const angle = (id: string) => Math.abs(l.speakers.find(e => e.speaker === id)?.angle ?? 0);
  const angleDiff = r1(Math.abs(angle(p.left) - angle(p.right)));
  return { angleDiff, even: !p.blocked && !p.swapped && p.distanceDiff <= EVEN_DISTANCE && angleDiff <= EVEN_ANGLE };
}

export interface AudioOptions { floor?: string; room?: string }

export function floorAudio(floor: Floor, opts: AudioOptions = {}): FloorAudio {
  const skipped: string[] = [];
  const speakers = floorSpeakers(floor, skipped), listeners = floorListening(floor, skipped);
  const raw = new Map<string, Item>();
  for (const it of [...floor.devices, ...floor.furniture]) raw.set(it.uid, it);
  const mid = (ps: P2[]): P2 => [ps.reduce((a, p) => a + p[0], 0) / ps.length, ps.reduce((a, p) => a + p[1], 0) / ps.length];

  // a speaker with no facing looks at the listening positions in its room
  for (const s of speakers) if (s.facing == null) {
    const ls = listeners.filter(l => l.room === s.room);
    if (ls.length) { s.facing = angleTo(s.at, mid(ls.map(l => l.at))); s.facingAssumed = true; s.assumed.push('facing'); }
  }

  const listening: ListeningEstimate[] = [];
  for (const l of listeners) {
    if (opts.room && l.room !== opts.room) continue;
    const mine = speakers.filter(s => s.room === l.room);
    let facing = l.facing, facingAssumed = false;
    const assumed = [...l.assumed];
    if (facing == null && mine.length) { facing = angleTo(l.at, mid(mine.map(s => s.at))); facingAssumed = true; assumed.push('facing'); }
    const ests: SpeakerEstimate[] = mine.map(s => {
      const d2 = Math.hypot(s.at[0] - l.at[0], s.at[1] - l.at[1]), dz = s.height - l.height;
      const az = angleTo(l.at, s.at);
      const block = blockerOf(floor, s.at, l.at, new Set([raw.get(s.id)!, raw.get(l.id)!]), [s.height, l.height]);
      return {
        speaker: s.id, ...(s.role ? { role: s.role } : {}), ...(s.pair ? { pair: s.pair } : {}),
        distance: r2(Math.hypot(d2, dz)), angle: r1(wrap(az - (facing ?? 0))),
        offAxis: s.facing == null ? null : r1(Math.abs(wrap(angleTo(s.at, l.at) - s.facing))),
        blocked: !!block, ...(block ? { blockedBy: block } : {}),
      };
    });
    // a stereo pair: two speakers sharing a `pair` id; left is the `left` role, else the one on the listener's left
    const pairs: PairEstimate[] = [];
    for (const id of new Set(ests.map(e => e.pair).filter((p): p is string => !!p))) {
      const two = ests.filter(e => e.pair === id);
      if (two.length !== 2) continue;
      let left = two.find(e => e.role === 'left') ?? null, right = two.find(e => e.role === 'right') ?? null;
      const hasRoles = !!left && !!right;
      if (!left || !right) [left, right] = two[0].angle >= two[1].angle ? [two[0], two[1]] : [two[1], two[0]];
      const ps = mine.filter(s => s.pair === id), a = angleTo(l.at, ps[0].at), b = angleTo(l.at, ps[1].at);
      const dd = left.distance - right.distance;
      pairs.push({
        pair: id, left: left.speaker, right: right.speaker, includedAngle: r1(Math.abs(wrap(a - b))),
        distanceDiff: r2(Math.abs(dd)), timeOffsetMs: r2(Math.abs(dd) / SPEED_OF_SOUND * 1000),
        levelDiffDb: r2(Math.abs(20 * Math.log10(Math.max(left.distance, 1e-6) / Math.max(right.distance, 1e-6)))),
        nearer: Math.abs(dd) < 0.005 ? 'equal' : dd < 0 ? 'left' : 'right', blocked: left.blocked || right.blocked,
        swapped: hasRoles && left.angle < -0.5 && right.angle > 0.5,
      });
    }
    listening.push({ ...l, facing: facing == null ? null : r1(facing), facingAssumed, assumed, speakers: ests, pairs });
  }
  return { floor: floor.id, speakers, listening, skipped };
}

export function houseAudio(house: House, opts: AudioOptions = {}): AudioReport {
  const floors = (opts.floor ? house.floors.filter(f => f.id === opts.floor) : house.floors).map(f => floorAudio(f, opts))
    .filter(f => f.speakers.length || f.listening.length || f.skipped.length);
  return { version: 1, estimates: { note: 'ESTIMATES from the plan geometry, not measurements', floors, assumptions: AUDIO_ASSUMPTIONS } };
}

// ---- what Home Assistant reports ---------------------------------------------------------------------------------

export interface ReportedPlayer {
  entity: string; speaker: string; found: boolean;
  state?: string; volume?: number; muted?: boolean; groupMembers?: string[]; source?: string;
}
export interface ReportedStates { source: 'states file'; players: ReportedPlayer[] }

/** entity id -> its state object from a states file: a map, a list of `{entity_id, state, attributes}`, or `{states: [...]}`. */
export function parseStatesFile(json: unknown): Map<string, { state?: string; attributes: Record<string, any> }> {
  const out = new Map<string, { state?: string; attributes: Record<string, any> }>();
  const put = (id: string, v: any) => {
    if (typeof v === 'string') out.set(id, { state: v, attributes: {} });
    else if (v && typeof v === 'object') out.set(id, { state: typeof v.state === 'string' ? v.state : undefined, attributes: { ...(v.attributes ?? {}), ...Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'attributes' && k !== 'state' && k !== 'entity_id')) } });
  };
  const list = Array.isArray(json) ? json : Array.isArray((json as any)?.states) ? (json as any).states : null;
  if (list) for (const e of list) { if (e && typeof e.entity_id === 'string') put(e.entity_id, e); }
  else if (json && typeof json === 'object') for (const [k, v] of Object.entries(json as object)) if (k !== 'states') put(k, v);
  return out;
}

/** The supported player states of the speakers' media_player entities, as HA reported them. */
export function reportedStates(house: House, json: unknown): ReportedStates {
  const states = parseStatesFile(json);
  const players: ReportedPlayer[] = [];
  for (const f of house.floors) for (const s of floorSpeakers(f)) {
    if (!s.entity) continue;
    const st = states.get(s.entity);
    if (!st) { players.push({ entity: s.entity, speaker: s.id, found: false }); continue; }
    const a = st.attributes;
    players.push({
      entity: s.entity, speaker: s.id, found: true, ...(st.state ? { state: st.state } : {}),
      ...(num(a.volume_level) != null ? { volume: num(a.volume_level)! } : {}), ...(typeof a.is_volume_muted === 'boolean' ? { muted: a.is_volume_muted } : {}),
      ...(Array.isArray(a.group_members) ? { groupMembers: a.group_members.map(String) } : {}), ...(typeof a.source === 'string' ? { source: a.source } : {}),
    });
  }
  return { source: 'states file', players };
}

/** The lines of the "Reported by Home Assistant" section. */
export function reportedLines(r: ReportedStates): string[] {
  const lines = ['Reported by Home Assistant (from the states file; not an estimate):'];
  if (!r.players.length) lines.push('  no speaker has a media_player entity');
  for (const p of r.players) {
    if (!p.found) { lines.push(`  ${p.speaker}  ${p.entity}: not in the states file`); continue; }
    const bits = [p.state ?? 'no state', p.volume != null ? `volume ${Math.round(p.volume * 100)}%` : '', p.muted ? 'muted' : '', p.source ? `source ${p.source}` : '',
      p.groupMembers?.length ? `group ${p.groupMembers.join(', ')}` : ''].filter(Boolean);
    lines.push(`  ${p.speaker}  ${p.entity}: ${bits.join(', ')}`);
  }
  return lines;
}

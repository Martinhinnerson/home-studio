// Furnish a room (#419): words and photos for style, with the room's geometry and the types that may be placed, in;
// placements that fit out. What does not fit goes back to be corrected; after the last try it is left out and named.
import modelIndex from '../../../library/models/index.json';
import { ITEM_TYPES } from '../../core/ops/item.ts';
import { fitAll } from '../../geom/furnish-fit.ts';
import type { TaskImage } from '../provider.ts';
import type { FurnishInput, LeftOutReason, Placement, RoomContext } from '../task-protocol.ts';
import type { Task } from './index.ts';
import { again, bad, extra, extractJson, fields, isObj, readPhotos, readText } from './common.ts';

export const MAX_PLACED = 30;
/** The range each side of a piece may take, as a share of its usual size; library models keep their shape. */
export const SIZE_RANGE = { catalogue: [0.6, 1.6], library: [0.85, 1.15] } as const;
type P2 = [number, number];
const LIB = new Map((modelIndex as { models: { model: string; name: string }[] }).models.map((m) => [m.model, m.name]));
const knownType = (id: string) => (id.startsWith('lib:') ? LIB.has(id) : ITEM_TYPES.includes(id));

export const SYSTEM = `You furnish one room of a person's home in Home Studio, a 3D editor. You answer with one JSON object and
nothing else: no prose, no code fence. You have no tools.

THE ANSWER
{"items": [{"type": one of the ids listed, "at": [x, y], "rot": degrees, "size"?: [width, depth, height], "color"?: "#rrggbb"}, ...]}
At most ${MAX_PLACED} items. No other fields.

COORDINATES
Metres on the floor plan: x to the right, y up. "at" is the middle of the piece. "rot" turns counter-clockwise; at rot 0
the piece's width runs along x, its front faces +y and its back (a bed's headboard, a sofa's back) is towards -y. So a
piece with its back to the wall with the lowest y has rot 0, to the highest y rot 180, to the lowest x rot 270, to the
highest x rot 90.
"size" may differ from the usual size from ${SIZE_RANGE.catalogue[0]} to ${SIZE_RANGE.catalogue[1]} times on each side (ids starting "lib:" from ${SIZE_RANGE.library[0]} to ${SIZE_RANGE.library[1]}).

RULES, checked by the editor
- Every piece is wholly inside the room's outline and does not enter a wall (the walls are given as solid areas).
- No piece overlaps another or anything already there; a chair may stand a little under a table or desk. A rug may lie under others.
- Keep every door's swing and way through free, and do not put anything taller than a window's sill in front of it.
- Leave ways to walk, at least 0.6 m, from each door to the rest of the room and round beds.
Put a piece flush against a wall by leaving 1 to 3 cm between it and the wall's inner face. What stands there already stays
where it is: do not list it. Choose only what the person asks for and what such a room usually needs.`;

const n = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const pt = (v: unknown): v is P2 => Array.isArray(v) && v.length === 2 && n(v[0], -100, 100) && n(v[1], -100, 100);
const poly = (v: unknown, min = 3): v is P2[] => Array.isArray(v) && v.length >= min && v.length <= 64 && v.every(pt);
const list = (v: unknown, max: number, what: string): any[] => (Array.isArray(v) && v.length <= max ? v : bad(`${what} is a list of at most ${max}`));
const size = (v: unknown): v is [number, number, number] => Array.isArray(v) && v.length === 3 && v.every((x) => n(x, 0.005, 20));

/** The room as the page sent it: numbers and catalogue ids only, so no text of the house can travel in it. */
export function readRoom(v: unknown): RoomContext {
  const r = fields(v, 'room', ['outline', 'height', 'walls', 'doors', 'windows', 'things', 'types']);
  const outline = list(r.outline, 20, 'room.outline').map((o) => (poly(o) ? o : bad('a part of the outline is 3 to 64 points')));
  if (!outline.length) bad('room.outline is empty');
  if (r.height !== undefined && !n(r.height, 0.5, 20)) bad('room.height is metres');
  const walls = list(r.walls, 80, 'room.walls').map((w) => (poly(w) ? w : bad('a wall is a list of points')));
  const doors = list(r.doors, 20, 'room.doors').map((d) => {
    const x = fields(d, 'a door', ['swing', 'passage', 'height']);
    return (poly(x.swing, 0) && poly(x.passage) && n(x.height, 0, 20) ? { swing: x.swing, passage: x.passage, height: x.height } : bad('a door is {swing, passage, height}'));
  });
  const windows = list(r.windows, 30, 'room.windows').map((d) => {
    const x = fields(d, 'a window', ['zone', 'a', 'b', 'sill', 'head']);
    return (poly(x.zone) && pt(x.a) && pt(x.b) && n(x.sill, -1, 20) && n(x.head, 0, 20) ? { zone: x.zone, a: x.a, b: x.b, sill: x.sill, head: x.head } : bad('a window is {zone, a, b, sill, head}'));
  });
  const things = list(r.things, 150, 'room.things').map((d) => {
    const x = fields(d, 'a thing', ['type', 'shape', 'z0', 'z1', 'flat']);
    if (typeof x.type !== 'string' || !(x.type === 'other' || x.type === 'stairs' || x.type === 'block' || knownType(x.type))) bad('a thing\'s type is a catalogue type or other');
    const shape = list(x.shape, 40, 'a thing\'s shape').map((s) => (poly(s) ? s : bad('a shape is a list of points')));
    return (n(x.z0, -5, 20) && n(x.z1, -5, 25) ? { type: x.type as string, shape, z0: x.z0, z1: x.z1, ...(x.flat === true ? { flat: true } : {}) } : bad('a thing is {type, shape, z0, z1}'));
  });
  const types = list(r.types, 200, 'room.types').map((d) => {
    const x = fields(d, 'a type', ['id', 'size']);
    return typeof x.id === 'string' && knownType(x.id) && size(x.size) ? { id: x.id, size: x.size } : bad('a type is {id, size} of the catalogue or library');
  });
  if (!types.length) bad('room.types is empty');
  return { outline, ...(r.height !== undefined ? { height: r.height as number } : {}), walls, doors, windows, things, types };
}

function parse(input: unknown): FurnishInput {
  const v = fields(input, 'input', ['text', 'photos', 'room']);
  const out: FurnishInput = { text: readText(v.text), room: readRoom(v.room) };
  const photos = readPhotos(v.photos);
  if (photos) out.photos = photos;
  if (!out.text.trim() && !out.photos) bad('say what the room is for, or add a photo');
  return out;
}

function build(input: FurnishInput): { prompt: string; images: TaskImage[] } {
  const images: TaskImage[] = [...(input.photos ?? [])], { types, ...room } = input.room;
  const rows = ['Furnish this room.', input.text.trim() ? `THE PERSON'S WORDS:\n${input.text.trim()}` : 'The person gave no words: furnish it in the manner of the photos.'];
  if (images.length) rows.push(`${images.length} photo${images.length === 1 ? '' : 's'} attached, for the style only: the room's shape is given below.`);
  rows.push('THE ROOM (outline on the wall centre lines; walls: solid areas; doors: the leaf\'s swing and the way through; windows: ends a and b, sill and head heights, and the floor in front; things: what stands there already):', JSON.stringify(room));
  rows.push('WHAT MAY BE PLACED (id, usual size [width, depth, height]):', types.map((x) => `${x.id} ${JSON.stringify(x.size)}${LIB.has(x.id) ? ` (${LIB.get(x.id)})` : ''}`).join('\n'));
  rows.push('Answer with the JSON object only.');
  return { prompt: rows.join('\n\n'), images };
}

const WHY: Record<LeftOutReason, string> = {
  type: 'is not one of the listed ids', size: 'has a size outside the allowed range', outside: 'is not wholly inside the room',
  wall: 'goes into a wall', overlap: 'overlaps another piece or something already there', door: 'stands in a door\'s swing or way through', window: 'is tall and stands in front of a window',
};

export const furnish: Task<FurnishInput> = {
  parse,
  system: SYSTEM,
  build,
  check(answer, input, _check, last) {
    const got = extractJson(answer);
    if (!got.ok) return { ok: false, problems: [got.problem] };
    const v = got.value;
    if (!isObj(v) || !Array.isArray(v.items) || !v.items.length || v.items.length > MAX_PLACED) return { ok: false, problems: [`the answer is {"items": [...]} with 1 to ${MAX_PLACED} items`] };
    const problems = extra(v, 'the answer', ['items']);
    const usual = new Map(input.room.types.map((x) => [x.id, x.size]));
    const sound: Placement[] = [], at: number[] = [], leftOut: { type: string; why: LeftOutReason }[] = [];
    v.items.forEach((it: unknown, i: number) => {
      if (!isObj(it) || !pt(it.at) || !n(it.rot ?? 0, -360, 360) || (it.size !== undefined && !size(it.size)) || (it.color !== undefined && !(typeof it.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(it.color)))) {
        problems.push(`item ${i + 1} is {type, at: [x, y], rot, size?: [w, d, h], color?: "#rrggbb"}`);
        return;
      }
      problems.push(...extra(it, `item ${i + 1}`, ['type', 'at', 'rot', 'size', 'color']));
      const base = typeof it.type === 'string' ? usual.get(it.type) : undefined;
      // only a listed id is ever named back to the person: an unknown one is text of the answer's own
      if (!base) { leftOut.push({ type: 'other', why: 'type' }); problems.push(`item ${i + 1}: the type ${WHY.type}`); return; }
      const type = it.type as string, s = (it.size as [number, number, number] | undefined) ?? base;
      const [lo, hi] = type.startsWith('lib:') ? SIZE_RANGE.library : SIZE_RANGE.catalogue;
      if (s.some((x, k) => x < base[k]! * lo - 0.005 || x > base[k]! * hi + 0.005)) { leftOut.push({ type, why: 'size' }); problems.push(`item ${i + 1} (${type}) ${WHY.size}`); return; }
      sound.push({ type, at: it.at as P2, rot: (((it.rot as number | undefined) ?? 0) + 360) % 360, size: s, ...(it.color ? { color: (it.color as string).toLowerCase() } : {}) });
      at.push(i);
    });
    const fit = fitAll(input.room, sound);
    for (const f of fit.failed) { leftOut.push({ type: f.item.type, why: f.why }); problems.push(`item ${at[f.index]! + 1} (${f.item.type} at ${JSON.stringify(f.item.at)}) ${WHY[f.why]}`); }
    if (problems.length && !(last && fit.ok.length)) return { ok: false, problems };
    return { ok: true, result: { type: 'result', kind: 'furnish', items: fit.ok, leftOut } };
  },
  again,
};

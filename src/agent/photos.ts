// Planning from room photos (#403). The page re-encodes each photo (so no camera, time or location data) and sends it
// with the message; the provider passes it to the model as part of the message, never as a file the agent can open.
// What the agent may propose from photos is narrower than a normal proposal ("the rules" below): library furniture,
// doors and windows, and finishes, with every new thing's size and place marked guessed. The MCP server applies the
// rules when the agent creates a proposal (so it hears why one is refused), and the chat server checks each proposal
// again before showing it. Pure: no files here.
import modelIndex from '../../library/models/index.json';
import { ITEM_TYPES } from '../core/ops/item.ts';
import { LIMITS, type KnownSizes, type Photo, type PhotoSet } from './protocol.ts';
import { AgentFailure } from './provider.ts';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const bad = (message: string): never => { throw new AgentFailure('invalid_input', message); };

// ---- what the page sends -----------------------------------------------------------------------------

/** Why these JPEG bytes are not a clean re-encoded photo, or null. Camera and location data live in APP1 (Exif, XMP)
 *  and the other application blocks; a browser's canvas writes APP0 (JFIF), perhaps a colour profile, and the image. */
export function jpegProblem(b: Uint8Array): string | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return 'is not a JPEG';
  for (let i = 2; i + 4 <= b.length;) {
    if (b[i] !== 0xff) return 'is not a well-formed JPEG';
    const m = b[i + 1]!;
    if (m === 0xff) { i++; continue; }
    if (m === 0xda) return null;                                   // start of the image data: no more metadata
    if (m === 0xd8 || m === 0xd9 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { i += 2; continue; }
    const len = (b[i + 2]! << 8) | b[i + 3]!, tag = Buffer.from(b.subarray(i + 4, i + 16)).toString('latin1');
    // a colour profile (APP2 ICC_PROFILE, which Chrome writes) and Adobe's colour flag (APP14) say nothing of the camera
    const colour = (m === 0xe2 && tag === 'ICC_PROFILE\0') || (m === 0xee && tag.startsWith('Adobe'));
    if (((m >= 0xe1 && m <= 0xef) || m === 0xfe) && !colour) return 'still carries camera or other metadata: re-encode it first';
    i += 2 + len;
  }
  return 'is not a complete JPEG';
}

function size(v: unknown, field: string): number | undefined {
  if (v === undefined) return undefined;
  return typeof v === 'number' && Number.isFinite(v) && v > 0.2 && v <= 50 ? v : bad(`${field} is a length in metres, 0.2 to 50`);
}

/** Checks ChatRequest.photos. Unknown fields are refused, as everywhere in the request. */
export function parsePhotos(v: unknown): PhotoSet {
  if (!isObj(v)) return bad('photos is {images, room?, known?}');
  for (const k of Object.keys(v)) if (!['images', 'room', 'known'].includes(k)) bad(`photos has no field '${k}'`);
  if (!Array.isArray(v.images) || !v.images.length || v.images.length > LIMITS.photos) bad(`photos.images is a list of 1 to ${LIMITS.photos} photos`);
  let total = 0;
  const images = (v.images as unknown[]).map((p, i): Photo => {
    if (!isObj(p) || Object.keys(p).some((k) => k !== 'type' && k !== 'data')) return bad('a photo is {type, data}');
    if (p.type !== 'image/jpeg') bad('a photo is image/jpeg');
    if (typeof p.data !== 'string' || p.data.length > Math.ceil(LIMITS.photoBytes / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(p.data)) bad(`photo ${i + 1} is base64 of at most ${LIMITS.photoBytes} bytes`);
    const bytes = Buffer.from(p.data, 'base64');
    total += bytes.length;
    const problem = jpegProblem(bytes);
    if (problem) bad(`photo ${i + 1} ${problem}`);
    return { type: 'image/jpeg', data: p.data };
  });
  if (total > LIMITS.photosBytes) bad(`the photos are ${total} bytes; at most ${LIMITS.photosBytes} in all`);
  const out: PhotoSet = { images };
  if (v.room !== undefined) out.room = typeof v.room === 'string' && v.room.length <= 100 ? v.room : bad('photos.room is a room key');
  if (v.known !== undefined) {
    if (!isObj(v.known) || Object.keys(v.known).some((k) => !['width', 'depth', 'height'].includes(k))) bad('photos.known is {width?, depth?, height?}');
    const known: KnownSizes = {};
    for (const k of ['width', 'depth', 'height'] as const) { const n = size(v.known[k], `known.${k}`); if (n !== undefined) known[k] = n; }
    if (Object.keys(known).length) out.known = known;
  }
  return out;
}

export const photoBytes = (s: PhotoSet) => s.images.reduce((n, p) => n + Buffer.from(p.data, 'base64').length, 0);

/** The block before the message that says what the photos are and what may be proposed from them. */
export function photoContext(s: PhotoSet, roomLabel?: string): string {
  const one = (x: string) => x.replace(/\s+/g, ' ').trim();
  const m = (n: number) => `${n.toFixed(2)} m`;
  const known = s.known ? Object.entries({ width: s.known.width, depth: s.known.depth, 'ceiling height': s.known.height })
    .filter(([, v]) => v !== undefined).map(([k, v]) => `${k} ${m(v!)}`) : [];
  return ['[Photos]',
    `${s.images.length} photo${s.images.length === 1 ? '' : 's'} of a room, attached to this message, for you to plan from.`,
    ...(s.room ? [`room: ${one(s.room)}${roomLabel ? ` "${one(roomLabel)}"` : ''}`] : []),
    ...(known.length ? [`known (measured by the person): ${known.join(', ')}`] : []),
    PHOTO_RULES(),
    '[/Photos]', '', ''].join('\n');
}

export const PHOTO_RULES = () => `From photos, propose only: furniture (item.add, type one of ${PHOTO_TYPES.join(', ')}),
doors and windows (opening.add) and finishes (wall.paint, room.set material: a material id the house already uses, or
#rrggbb). No entity bindings, URLs or files. Group by kind (furniture, openings, finishes); do not add what the draft
already has. Every new item and opening is marked guessed for you. Use the known sizes; otherwise scale from things of
standard size (doors about 0.9 x 2.1 m, worktops 0.9 m high). Say in your answer what you could not see or were unsure of.`;

// ---- the rules for proposals made from photos ------------------------------------------------------------

const OUTDOOR = new Set(['car', 'tree', 'bush', 'hedge', 'paving', 'pergola', 'fence', 'water', 'flowerbed', 'planter', 'shed', 'parasol', 'trampoline', 'mailbox', 'lamppost', 'stones', 'parts', 'sport_boat', 'small_motorboat']);
export const PHOTO_TYPES = ITEM_TYPES.filter((t) => !OUTDOOR.has(t));
const LIB_MODELS = new Set((modelIndex as { models: { model: string }[] }).models.map((m) => m.model));
const OPS: Record<string, readonly string[]> = {
  'item.add': ['op', 'floor', 'type', 'model', 'at', 'rect', 'rot', 'z', 'size', 'material', 'name', 'as', 'id', 'frame', 'fabric', 'r', 'shape', 'units', 'handle', 'sink', 'hob', 'upper', 'doors', 'door_style', 'unit', 'front_style', 'drawers', 'hinge', 'worktop'],
  'opening.add': ['op', 'wall', 'kind', 'width', 'centre', 'from_start', 'from_end', 'sill', 'head', 'frame', 'door', 'shape', 'rise', 'style', 'as'],
  'wall.paint': ['op', 'wall', 'side', 'material', 'at'],
  'room.set': ['op', 'room', 'floor', 'material'],
  guess: ['op', 'id', 'quantities'],
};
const DOOR = ['name', 'hinge', 'opens', 'swing', 'height', 'style', 'leaves'];
export const MAX_PHOTO_ITEMS = 40;
// a link, a file or an address: none belongs in a proposal made from photos
const LINKISH = /[a-z][a-z0-9+.-]*:\/\/|^www\.|^\/|\\|\.\.\/|\.(glb|gltf|obj|fbx|png|jpe?g|webp|svg|html?|js)$/i;

function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (isObj(v)) Object.values(v).forEach((x) => strings(x, out));
  return out;
}

/** What breaks the rules in a proposal's groups (as given to `proposal create` or stored), as sentences. With
 *  `needGuesses` every new item and opening must already be marked guessed (as withPhotoRules leaves it). */
export function photoProblems(groups: unknown, opt: { needGuesses?: boolean } = {}): string[] {
  const problems: string[] = [];
  if (!Array.isArray(groups)) return ['groups is a list'];
  let items = 0;
  for (const g of groups) {
    const ops: unknown[] = isObj(g) && Array.isArray(g.ops) ? g.ops : [];
    const where = isObj(g) && typeof g.id === 'string' ? `group ${g.id}` : 'a group';
    const guessed = new Set(ops.filter((o) => isObj(o) && o.op === 'guess' && o.quantities === 'all').map((o: any) => String(o.id)));
    for (const o of ops) {
      if (!isObj(o)) { problems.push(`${where}: an operation is an object`); continue; }
      const op = String(o.op), allowed = OPS[op];
      if (!allowed) { problems.push(`${where}: ${op} is not allowed from photos (only ${Object.keys(OPS).join(', ')})`); continue; }
      const extra = Object.keys(o).filter((k) => !allowed.includes(k));
      if (extra.length) problems.push(`${where}: ${op} may not set ${extra.join(', ')} from photos`);
      const link = strings(o).find((s) => LINKISH.test(s));
      if (link !== undefined) problems.push(`${where}: ${op} names a link or file (${JSON.stringify(link.slice(0, 60))}); use library items only`);
      if (op === 'item.add') {
        items++;
        if (o.model !== undefined && !(typeof o.model === 'string' && LIB_MODELS.has(o.model))) problems.push(`${where}: model ${JSON.stringify(String(o.model).slice(0, 60))} is not in the library`);
        if (o.model === undefined && !PHOTO_TYPES.includes(String(o.type))) problems.push(`${where}: type ${JSON.stringify(String(o.type ?? ''))} is not an indoor catalogue type (${PHOTO_TYPES.join(', ')})`);
      }
      if (op === 'opening.add' && o.door !== undefined) {
        const bad = isObj(o.door) ? Object.keys(o.door).filter((k) => !DOOR.includes(k)) : ['door'];
        if (bad.length) problems.push(`${where}: a door may not set ${bad.join(', ')} from photos`);
      }
      if ((op === 'item.add' || op === 'opening.add') && opt.needGuesses && !(typeof o.as === 'string' && guessed.has('@' + o.as))) {
        problems.push(`${where}: a new ${op === 'item.add' ? 'item' : 'opening'} is not marked guessed`);
      }
    }
  }
  if (items > MAX_PHOTO_ITEMS) problems.push(`at most ${MAX_PHOTO_ITEMS} new items from photos`);
  return [...new Set(problems)];
}

/** A proposal input made to follow the rules: each new item and opening gets a batch name and is marked guessed in its
 *  group. Throws AgentFailure('invalid_input') with every problem when it breaks them. */
export function withPhotoRules(input: unknown): Record<string, any> {
  if (!isObj(input)) return bad('proposal is {title, reason, groups}');
  // the short form (ops without groups) is one group
  const groups: any[] = Array.isArray(input.groups) ? structuredClone(input.groups)
    : Array.isArray(input.ops) ? [{ id: 'photos', title: String(input.title ?? 'From photos'), ops: structuredClone(input.ops) }] : [];
  const problems = photoProblems(groups);
  if (problems.length) bad(`this conversation plans from photos, so: ${problems.slice(0, 8).join('; ')}`);
  const names = new Set<string>(groups.flatMap((g) => (Array.isArray(g?.ops) ? g.ops : []).map((o: any) => o?.as).filter((a: unknown) => typeof a === 'string')));
  let n = 0;
  const fresh = () => { let a; do a = `photo${++n}`; while (names.has(a)); names.add(a); return a; };
  for (const g of groups) {
    if (!isObj(g) || !Array.isArray(g.ops)) continue;
    const ops: any[] = [];
    // the agent's own marks on new things are replaced by one guess of everything, right after each
    for (const o of g.ops.filter((x: any) => !(x?.op === 'guess' && String(x.id).startsWith('@')))) {
      ops.push(o);
      if (o.op !== 'item.add' && o.op !== 'opening.add') continue;
      if (typeof o.as !== 'string') o.as = fresh();
      ops.push({ op: 'guess', id: '@' + o.as, quantities: 'all' });
    }
    g.ops = ops;
  }
  const { ops: _ops, ...rest } = input;
  return { ...rest, groups };
}

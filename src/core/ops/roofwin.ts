// Roof windows as commands (#123, #202): roof_window.add, roof_window.set and roof_window.remove (the older
// names roofwin.add/set/delete do the same) on the roofs' windows (the roof level's, #368).
// A window lies in a roof's slope: `side` (the slope, by the way it faces), `at` (its middle along the
// ridge), `up` (metres up the slope from the wall line to its lower edge), `width`, `height` (along the
// slope), optional `frame` (the sash's material) and `entity` (the twin lists it). The roof builder cuts
// the slope (and the sloping ceiling under it) and draws flashing, frame and glass. Each op is checked by the
// normalizer and the roof builder (a window past the ridge or the walls is refused with its message).
// Identity: "roof.roofs[0].windows[1]" ("site.roofs[0].windows[1]" too), "<roof name>.windows[1]" or an alias.
import { gambrelOf } from '../../geom/gambrel.ts';
import type { HouseDocument } from '../document.ts';
import { parseLength } from '../units.ts';
import { OpError } from '../edit-ops.ts';
import { checkRoofs, migrateRoofs, roofAt, roofIndex, roofInfo, roofNameAt, roofsOf, roofSrc, type RoofTarget } from './roof.ts';

export const ROOFWIN_FIELDS = ['side', 'at', 'up', 'width', 'height', 'frame', 'entity'];
const ORDER = ['side', 'at', 'up', 'width', 'height', 'frame', 'entity'];
const SIDES = ['n', 's', 'e', 'w'];
export type RoofWinCommand = { op: string; [k: string]: unknown };
type Aliases = Map<string, { kind: string } & Record<string, any>>;

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const fail = (message: string, field?: string): never => { throw new OpError(message, field); };

function len(v: unknown, field: string, signed = false): number {
  if (typeof v === 'number') { if (!Number.isFinite(v) || (!signed && v < 0)) fail(`${field} must be a ${signed ? '' : 'non-negative '}length in metres`, field); return v; }
  if (typeof v === 'string') { const r = parseLength(v, { signed }); if (!r.ok) fail(`${field}: ${r.message}`, field); return (r as { metres: number }).metres; }
  return fail(`${field} must be a length: metres or text like "90 cm"`, field);
}

function keysOf(c: RoofWinCommand): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const put = (k: string, f: (v: unknown) => unknown) => { if (c[k] !== undefined) out[k] = c[k] === null ? null : f(c[k]); };
  put('side', (v) => { if (!SIDES.includes(v as string)) fail('side is the slope it sits on: n, s, e or w', 'side'); return v; });
  put('at', (v) => r3(len(v, 'at', true)));
  put('up', (v) => r3(len(v, 'up')));
  put('width', (v) => r3(len(v, 'width')));
  put('height', (v) => r3(len(v, 'height')));
  put('frame', (v) => { if (typeof v !== 'string' || !v) fail('frame is the name of a material', 'frame'); return v; });
  put('entity', (v) => { if (typeof v !== 'string' || !v.includes('.')) fail('entity is a Home Assistant entity id like binary_sensor.roof_window', 'entity'); return v; });
  return out;
}

function windowIndex(doc: HouseDocument, v: unknown, aliases: Aliases): { i: number; k: number } {
  if (typeof v !== 'string' || !v) return fail('window is "roof.roofs[0].windows[0]", "<roof name>.windows[0]" or an alias', 'window');
  let i: number, k: number;
  if (v.startsWith('@')) {
    const t = aliases.get(v);
    if (!t || t.kind !== 'roofwin') fail(`${v} is not a roof window alias from this batch`, 'window');
    ({ i, k } = t as unknown as { i: number; k: number });
  } else {
    const m = /^(.+)\.windows\[(\d+)\]$/.exec(v);
    if (!m) return fail(`expected a roof window like "roof.roofs[0].windows[0]" or "Main.windows[0]", not '${v}'`, 'window');
    i = roofIndex(doc, m[1], aliases, 'window');
    k = Number(m[2]);
  }
  if (!isObj(roofsOf(doc.raw())[i]?.windows?.[k])) fail(`there is no roof window ${v}`, 'window');
  return { i, k };
}

export type RoofWinTarget = { kind: 'roofwin'; i: number; k: number };
const idOf = (doc: HouseDocument, i: number, k: number) => `${roofSrc(doc, i)}.windows[${k}]`;

export function addRoofWindow(doc: HouseDocument, c: RoofWinCommand, aliases: Aliases = new Map()): { change: Record<string, unknown>; target: RoofWinTarget } {
  migrateRoofs(doc);
  const i = roofIndex(doc, c.roof, aliases);
  const keys = keysOf(c);
  const house0 = doc.house();
  const roof = house0.site.roofs[i];
  const info = roofInfo(house0, i);
  if (roof.type === 'flat') fail(`'${roof.name}' is a flat roof: it has no slope for a roof window`, 'roof');
  const axis = info?.axis ?? 'x';
  const side = (keys.side ?? (roof.type === 'shed' ? roof.low ?? 's' : axis === 'x' ? 's' : 'e')) as string;
  const q = info?.rect;
  const width = (keys.width as number) ?? 0.78, height = (keys.height as number) ?? 1.18;
  const at = (keys.at as number) ?? (q ? r3(axis === 'x' ? (q[0] + q[2]) / 2 : (q[1] + q[3]) / 2) : 0);
  let up = keys.up as number | undefined;
  if (up === undefined) {
    // centred on the slope
    const across = q ? (axis === 'x' ? q[3] - q[1] : q[2] - q[0]) : 4;
    const span = (roof.type === 'shed' ? across : across / 2) / Math.cos((roof.pitch * Math.PI) / 180);
    up = r3(Math.max(0.2, (span - height) / 2));
    // a gambrel's: centred on its upper slope where it fits there, else on the steep lower one (not across the break, #877)
    const gam = roof.type === 'gambrel' ? gambrelOf(roof, across / 2) : null;
    if (gam) {
      const lower = gam.run * Math.hypot(1, gam.s1), upper = (across / 2 - gam.run) * Math.hypot(1, gam.s2);
      up = r3(upper >= height + 0.3 ? lower + (upper - height) / 2 : Math.max(0.1, (lower - height) / 2));
    }
  }
  const entry: Record<string, unknown> = { side, at, up, width, height };
  for (const k of ORDER) if (entry[k] === undefined && keys[k] !== undefined && keys[k] !== null) entry[k] = keys[k];
  const ordered: Record<string, unknown> = {};
  for (const k of ORDER) if (entry[k] !== undefined) ordered[k] = entry[k];
  const ws = roofsOf(doc.raw())[i].windows;
  const k = Array.isArray(ws) ? ws.length : 0;
  if (Array.isArray(ws)) doc.insert(roofAt(doc, i, 'windows'), k, ordered);
  else { if (ws !== undefined) doc.remove(roofAt(doc, i, 'windows')); doc.insert(roofAt(doc, i, 'windows'), 0, ordered); }
  checkRoofs(doc, 'side');
  return { change: { id: idOf(doc, i, k), roof: roofNameAt(roofsOf(doc.raw()), i), side, at, up, width, height }, target: { kind: 'roofwin', i, k } };
}

export function setRoofWindow(doc: HouseDocument, c: RoofWinCommand, aliases: Aliases = new Map()): { change: Record<string, unknown>; target: RoofWinTarget } {
  migrateRoofs(doc);
  const { i, k } = windowIndex(doc, c.window, aliases);
  const keys = keysOf(c);
  if (!Object.keys(keys).length) fail(`give a field to set: ${ROOFWIN_FIELDS.join(', ')}`, 'window');
  for (const f of ['side', 'at', 'up', 'width', 'height']) if (keys[f] === null) fail(`a roof window keeps its ${f}`, f);
  const path = roofAt(doc, i, 'windows', k);
  const cur = roofsOf(doc.raw())[i].windows[k];
  for (const [f, v] of Object.entries(keys)) {
    if (v === null) { if (cur[f] !== undefined) doc.remove([...path, f]); } else doc.set([...path, f], v);
  }
  checkRoofs(doc, Object.keys(keys)[0]);
  return { change: { id: idOf(doc, i, k), fields: Object.keys(keys) }, target: { kind: 'roofwin', i, k } };
}

export function deleteRoofWindow(doc: HouseDocument, c: RoofWinCommand, aliases: Aliases = new Map()): Record<string, unknown> {
  migrateRoofs(doc);
  const { i, k } = windowIndex(doc, c.window, aliases);
  const ws = roofsOf(doc.raw())[i].windows;
  if (ws.length === 1) doc.remove(roofAt(doc, i, 'windows'));
  else doc.remove(roofAt(doc, i, 'windows', k));
  checkRoofs(doc);
  for (const [a, t] of aliases) {
    if (t.kind !== 'roofwin' || t.i !== i) continue;
    if (t.k === k) aliases.delete(a); else if (t.k > k) aliases.set(a, { ...t, k: t.k - 1 });
  }
  return { id: idOf(doc, i, k) };
}

export function roofWinCommand(doc: HouseDocument, c: RoofWinCommand, aliases: Aliases): { change: Record<string, unknown>; target?: RoofWinTarget } {
  switch (c.op) {
    case 'roof_window.add': case 'roofwin.add': return addRoofWindow(doc, c, aliases);
    case 'roof_window.set': case 'roofwin.set': return setRoofWindow(doc, c, aliases);
    case 'roof_window.remove': case 'roofwin.delete': return { change: deleteRoofWindow(doc, c, aliases) };
  }
  return fail(`unknown roof window op ${c.op}`, 'op');
}

export const ROOFWIN_OPS = ['roof_window.add', 'roof_window.set', 'roof_window.remove', 'roofwin.add', 'roofwin.set', 'roofwin.delete'];
export type { RoofTarget };

export const ROOFWIN_COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'roof_window.add', fields: ['roof', ...ROOFWIN_FIELDS], summary: 'add a roof window in a roof\'s slope: side (the way the slope faces; default s, e on a ridge along y, a shed roof\'s low side), at (its middle along the ridge; default the middle), up (metres up the slope from the wall line to its lower edge; default centred), width (0.78), height (1.18, along the slope), frame (the sash\'s material, default frame), entity (a contact sensor: the twin lists it). The slope and the sloping ceiling under it are cut, and flashing, frame and glass drawn. Refused where it would stick out past the ridge, the walls or a hip. Alias names it', example: '{"op":"roof_window.add","roof":"Roof","side":"n","at":5.5,"up":1.6,"width":0.78,"height":1.18,"as":"rw1"}' },
  { op: 'roof_window.set', fields: ['window', ...ROOFWIN_FIELDS], summary: 'change a roof window ("roof.roofs[0].windows[0]", "<roof>.windows[0]" or alias); null removes an optional key', example: '{"op":"roof_window.set","window":"Roof.windows[0]","at":6.1}' },
  { op: 'roof_window.remove', fields: ['window'], summary: 'remove a roof window', example: '{"op":"roof_window.remove","window":"Roof.windows[0]"}' },
  { op: 'roofwin.add', fields: ['roof', ...ROOFWIN_FIELDS], summary: 'the older name of roof_window.add', example: '{"op":"roofwin.add","roof":"Roof","side":"n","at":5.5}' },
  { op: 'roofwin.set', fields: ['window', ...ROOFWIN_FIELDS], summary: 'the older name of roof_window.set', example: '{"op":"roofwin.set","window":"Roof.windows[0]","at":6.1}' },
  { op: 'roofwin.delete', fields: ['window'], summary: 'the older name of roof_window.remove', example: '{"op":"roofwin.delete","window":"Roof.windows[0]"}' },
];

// building.import (#602): a detached building from a template or from another house file. It brings the source's main
// house (its floors without `building:`), or with `building` one of the source's detached buildings, with the roofs on
// them and the materials, components, door and window styles and models they use. Ids are renamed only where they
// clash with this house's (src/core/ops/building-rename.ts, shared with building.copy); with `id_prefix` every new id
// gets the prefix. The source's site, map position, other buildings and (unless keep_entities) Home Assistant
// entities stay behind, and the result's `dropped` names them.
//
// `at` is the middle of the footprint on the site; without it the building goes beside the house on free ground.
// `rot` goes into the building's `buildings:` entry (#603), never into its walls. Its floors sit on the highest
// ground under it, as high above it as the source's were above theirs. The core reads no files: the command line
// and the editor turn a file into `text`, and copy the model files listed in `needs`.
import type { HouseDocument } from '../document.ts';
import { HouseDocument as Doc } from '../document.ts';
import { normalize } from '../normalize.ts';
import { OpError } from '../edit-ops.ts';
import { floorBox, groundFloorOf, highestGround, stackFloors } from '../../geom/settle.ts';
import { boxOnSite, toSite, type SiteFrame } from '../frame.ts';
import { hasOldRoofs, rawRoofs, roofLevelIndex, roofsPath } from '../roof-level.ts';
import { moveRoofsToLevel, migrateRoofLevel } from '../../migrate/roof-level.ts';
import { makeHouse, TemplateError, type Say } from '../templates.ts';
import { LIBRARY } from '../../geom/materials.ts';
import { shiftFloor, shiftRoof } from '../building-shift.ts';
import { insertFloor, setFrame } from './building-move.ts';
import { renameBuilding, strip, stripped } from './building-rename.ts';
import { foundationOfBuilding, hasPlace, shiftedFoundation, writeEntryKey, writeFoundation } from '../building-foundation.ts';
import type { Frame } from '../rigid.ts';
import type { House, P2, Rect } from '../spec.ts';
import { copyHash, textHash } from './building-link.ts';
import { belongingTo, HOUSE, type SiteMove } from '../belongs.ts';
import { carried, writeCarried, type Carried } from './belongs-copy.ts';

type Command = { op: string; [k: string]: unknown };
type Len = (v: unknown, field: string, signed?: boolean) => number;

export const IMPORT_COMMAND = {
  op: 'building.import', fields: ['template', 'params', 'file', 'text', 'name', 'at', 'rot', 'keep_entities', 'id_prefix', 'building'],
  summary: 'add a detached building `name` from a template (template, params: see `home-studio templates`) or from another house file (text: the whole file; the command line reads a file for you). It brings that house\'s floors and roofs and the materials, components and models they use (building: one of its detached buildings instead). at: the middle of its footprint on the site (default: beside the house on free ground); rot: its angle (a buildings: entry). Its floors sit on the ground under it. Ids are renamed only where they clash (id_prefix: every new id gets it). The other file\'s site, map position and Home Assistant entities (keep_entities: true keeps those) stay behind: the result\'s `dropped` names them, `needs` the model files it refers to',
  example: '{"op":"building.import","template":"cottage","params":{"width":6,"depth":5},"name":"Guest cottage","at":[20,4]}',
};

const fail = (message: string, field?: string): never => { throw new OpError(message, field); };
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const r2 = (v: number) => (((Math.round(v * 100) / 100) % 360) + 360) % 360;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const clone = <T,>(v: T): T => structuredClone(v);
const plainLen: Len = (v, field) => (typeof v === 'number' && Number.isFinite(v) ? v : fail(`${field} is metres`, field));
const STAY: Frame = { q: 0, k: [0, 0] };
const DEFS = ['materials', 'components', 'opening_styles', 'models'] as const;

/** What an import would add, worked out without writing anything. */
export interface ImportPlan {
  name: string;
  /** the footprint (outer walls of its base floor) on the site, as an upright box */
  rect: Rect;
  /** the middle of the footprint on the site */
  at: P2;
  rot: number;
  frame?: SiteFrame;
  /** its own foundation, moved along (#640) */
  foundation?: Record<string, any>;
  floors: any[];
  roofs: any[];
  things: Carried[];
  /** definitions to add: [kind, id, value] */
  defs: [string, string, any][];
  ids: Record<string, string>;
  dropped: Record<string, unknown>;
  needs: string[];
  raised: number;
  stays: string[];
  /** where it came from, for building.refresh (#641): only a building from a file */
  source?: BuildingSource;
}

/** A placed building's link to the house file it came from (#641): `buildings: [{name, source}]`. */
export interface BuildingSource { file: string; building?: string; hash: string; keep_entities?: true; ids: Record<string, string>; copy_hash?: string }

/** A link's `file`: a path relative to the house file, written with `/` (#641). Absolute and home paths are refused:
 *  the house must not name places outside its own folders, and a link must keep working when the folders move together. */
export function sourcePath(v: unknown, field = 'file'): string {
  if (typeof v !== 'string' || !v.trim()) return fail('file is the other house file\'s path, relative to this house file (cottage/house.yaml)', field);
  const p = v.trim().replace(/\\/g, '/');
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.startsWith('//')) fail(`file ${v} is an absolute path: give it relative to this house file`, field);
  if (p.startsWith('~')) fail(`file ${v} starts at a home folder: give it relative to this house file`, field);
  if (/[\u0000-\u001f]/.test(p) || /^[a-z][a-z0-9+.-]*:/i.test(p)) fail(`file ${v} is not a file path`, field);
  const parts = p.split('/').filter((x) => x && x !== '.');
  if (!parts.length || parts[parts.length - 1] === '..') fail(`file ${v} names a folder, not a house file`, field);
  return parts.join('/');
}

export { textHash } from './building-link.ts';

export interface Source { raw: any; house: House; what: string; text?: string; file?: string }

/** The source house's raw data, from a template or a file's text. `say` gives a template's names in the caller's
 *  language (the editor's own Add building; never part of the command). */
export function sourceOf(c: Command, say?: Say): Source {
  const given = (['template', 'text'] as const).filter((k) => c[k] !== undefined && c[k] !== null);
  if (c.file !== undefined && c.file !== null && c.text === undefined) fail('building.import reads no files: give the file\'s contents as text, and file as where it came from (home-studio building import and the editor do this for you)', 'file');
  if (given.length !== 1) fail('give one of template (a template\'s id, e.g. cottage) or text (a whole house file)', given[1] ?? 'template');
  if (c.params !== undefined && given[0] !== 'template') fail('params go with a template', 'params');
  if (c.params !== undefined && !isObj(c.params)) fail('params is a mapping of the template\'s parameters ({"width": 6})', 'params');
  let text: string, what: string, file: string | undefined;
  if (given[0] === 'template') {
    if (typeof c.template !== 'string' || !c.template) return fail('template is a template\'s id (cottage)', 'template');
    try { text = makeHouse(c.template, (c.params ?? {}) as Record<string, unknown>, { name: typeof c.name === 'string' ? c.name : undefined, say }); }
    catch (e) { return fail(e instanceof TemplateError ? e.message : String((e as Error).message), 'template'); }
    what = `the template ${c.template}`;
  } else {
    if (c.file !== undefined && c.file !== null) file = sourcePath(c.file);
    if (typeof c.text !== 'string' || !c.text.trim()) return fail('text is a whole house file (YAML), and this one is empty', 'text');
    text = c.text;
    what = file ? `the house file ${file}` : 'the house to import';
  }
  let raw: any;
  try { raw = Doc.parse(migrateRoofLevel(text).text).raw(); } catch (e) { return fail(`${what} is not a house file: ${(e as Error).message}`, given[0]); }
  if (!isObj(raw) || !Array.isArray(raw.floors)) fail(`${what} has no floors: there is nothing to import`, given[0]);
  let house: House;
  try { house = normalize(raw); } catch (e) { return fail(`${what} does not load: ${(e as Error).message}`, given[0]); }
  return { raw, house, what, ...(given[0] === 'text' ? { text } : {}), ...(file ? { file } : {}) };
}

/** Every string anywhere in a value. */
function strings(v: unknown, out = new Set<string>()): Set<string> {
  if (typeof v === 'string') out.add(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (isObj(v)) Object.values(v).forEach((x) => strings(x, out));
  return out;
}

/** The boxes that are built on: every floor's walls on the site. */
function builtOn(house: House): { main: Rect | null; all: Rect[] } {
  const all: Rect[] = [];
  let main: Rect | null = null;
  for (const f of house.floors) {
    const b = floorBox(f);
    if (!b) continue;
    const s = boxOnSite(f.frame, b);
    all.push(s);
    if (!f.building) main = main ? [Math.min(main[0], s[0]), Math.min(main[1], s[1]), Math.max(main[2], s[2]), Math.max(main[3], s[3])] : s;
  }
  return { main, all };
}

/** The middle of free ground for a footprint w × d: beside the house, on the plot if it has one, clear of every building. */
function freeSpot(house: House, raw: any, w: number, d: number): P2 {
  const { main, all } = builtOn(house);
  const H = main ?? all[0] ?? [0, 0, 0, 0];
  const gap = 2;
  const plot: Rect | null = Array.isArray(raw?.site?.plot) && raw.site.plot.length === 4 ? house.site.plot : null;
  const fits = ([x, y]: P2) => {
    const b: Rect = [x - w / 2, y - d / 2, x + w / 2, y + d / 2];
    if (plot && (b[0] < plot[0] || b[1] < plot[1] || b[2] > plot[2] || b[3] > plot[3])) return false;
    return all.every((o) => b[2] + gap <= o[0] || b[0] - gap >= o[2] || b[3] + gap <= o[1] || b[1] - gap >= o[3]);
  };
  const mid: P2 = [(H[0] + H[2]) / 2, (H[1] + H[3]) / 2];
  const beside: P2[] = [[H[2] + gap + w / 2, mid[1]], [H[0] - gap - w / 2, mid[1]], [mid[0], H[3] + gap + d / 2], [mid[0], H[1] - gap - d / 2]];
  for (const p of beside) if (fits(p)) return [r3(p[0]), r3(p[1])];
  const area: Rect = plot ?? [H[0] - 40, H[1] - 40, H[2] + 40, H[3] + 40];
  const step = 0.5, spots: P2[] = [];
  for (let x = area[0] + w / 2; x <= area[2] - w / 2 + 1e-9; x += step) for (let y = area[1] + d / 2; y <= area[3] - d / 2 + 1e-9; y += step) spots.push([x, y]);
  spots.sort((a, b) => Math.hypot(a[0] - mid[0], a[1] - mid[1]) - Math.hypot(b[0] - mid[0], b[1] - mid[1]));
  const p = spots.find(fits);
  if (!p) return fail(`there is no free ground for a ${r3(w)} × ${r3(d)} m building${plot ? ' on the plot' : ''}: give at`, 'at');
  return [r3(p[0]), r3(p[1])];
}

/** The part of a source that comes: its main house, or with `b` one of its detached buildings. */
export interface Chosen { b: string | null; others: string[]; fis: number[]; fids: string[]; base: House['floors'][number]; box: Rect; top: string }

export function chooseIn(src: Source, b: string | null, field = 'building', emptyField?: string): Chosen {
  const floors = list(src.raw.floors);
  const others = [...new Set(floors.map((f) => f?.building).filter((x) => typeof x === 'string' && x))] as string[];
  if (b !== null && !others.includes(b)) fail(`${src.what} has no detached building '${b}'${others.length ? `; its buildings are ${others.join(', ')}` : ''}`, field);
  const fis = floors.flatMap((f, i) => (isObj(f) && f.kind !== 'roof' && (b ? f.building === b : !f.building) ? [i] : []));
  const fids = fis.map((i) => String(floors[i].id));
  const stack = stackFloors(src.house.floors, b);
  if (!fis.length || !stack.some((f) => f.walls.length)) fail(`${src.what} is empty: ${b ? `building ${b}` : 'its house'} has no floors with walls, so there is nothing to import`, b ? field : emptyField ?? 'text');
  const base = groundFloorOf(src.house.floors, b, src.house.site)!;
  const box = floorBox(base) ?? fail(`${src.what}: its base floor ${base.id} has no walls`, 'text')!;
  return { b, others, fis, fids, base, box, top: stack[stack.length - 1]!.id };
}

export interface Brought {
  floors: any[]; roofs: any[]; defs: [string, string, any][]; ids: Record<string, string>; all: Record<string, string>;
  /** the garden things that belong to it (#857), when asked for with `move` */
  things: Carried[];
  dropped: Record<string, unknown>; needs: string[]; stays: string[];
}

/** The chosen floors and the roofs on them, moved by `f` and raised by `raised`, with ids of their own in the house
 *  `raw` (`pin`: the ids they had before, used again where free), and the definitions they use. Writes nothing. */
export function bring(raw: any, src: Source, ch: Chosen, o: { name: string; f: Frame; raised: number; keep: boolean; prefix: string; pin?: Record<string, string>; move?: SiteMove }): Brought {
  const { name, f, raised, keep, prefix } = o, { b, fis, fids, top, others } = ch;
  const sraw = src.raw, floors = list(sraw.floors);
  const gone = stripped();
  const stays: string[] = [];
  const height = sraw.defaults?.height;
  const fl = fis.map((i) => {
    const e = strip(clone(floors[i]), gone, { marks: false, entities: !keep });
    delete e.building;
    if (e.height === undefined && height !== undefined) e.height = height;
    // its house's corner boards come along on the floors that have them (#885)
    if (e.corner_boards == null && sraw.corner_boards && src.house.floors.find((x) => x.id === String(floors[i].id))?.walls.some((w) => w.corners)) e.corner_boards = clone(sraw.corner_boards);
    for (const s of shiftFloor(e, f, raised)) stays.push(`${e.id}.${s} (a model drawn at its file's own coordinates)`);
    return e;
  });
  const wallOf = (w: unknown) => typeof w === 'string' && fids.some((id) => w.startsWith(id + '.'));
  const coversOf = (id: string) => { const x = src.house.floors.find((y) => y.id === id); return x ? floorBox(x) : null; };
  const rf = rawRoofs(sraw).filter((r) => isObj(r) && (fids.includes(String(r.floor)) || wallOf(r.wall) || (!b && (r.floor === undefined || r.floor === null) && r.wall === undefined)))
    .map((r) => {
      const e = strip(clone(r), gone, { marks: false, entities: !keep });
      shiftRoof(e, f, coversOf(r.floor === undefined || r.floor === null ? top : String(r.floor)));
      return e;
    });
  const named = renameBuilding({
    raw, floors: fl, roofs: rf, to: name, prefix, roofFloor: b ? undefined : top, ...(o.pin ? { pin: o.pin } : {}),
    ...(b ? { from: b } : { floorName: (old: unknown, id: string, n: number) => (n === 1 ? name : `${name} ${typeof old === 'string' ? old.toLowerCase() : id}`) }),
  });

  // the garden things that belong to it, moved as the building stands now (#857)
  const things = o.move ? carried({ raw: sraw, house: src.house, own: belongingTo(sraw, b ?? HOUSE, src.house), to: name, move: o.move,
    floorId: named.floorId, ref: named.ref, dropped: gone, into: raw, ...(prefix ? { prefix } : {}), keep }) : [];

  // the definitions they use; one this house has with other values stays this house's
  const dropped: Record<string, unknown> = {};
  const add = (k: string, v: string) => { const a = (dropped[k] ??= []) as string[]; if (!a.includes(v)) a.push(v); };
  const defs: [string, string, any][] = [];
  const mentioned = strings(raw);
  const used = strings([named.floors, named.roofs, things.map((x) => x.value)]);
  const done = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const kind of DEFS) {
      const mine = isObj(sraw[kind]) ? sraw[kind] : {};
      for (const id of Object.keys(mine)) {
        if (done.has(`${kind}/${id}`) || !(used.has(id) || (kind === 'models' && used.has(`house:${id}`)))) continue;
        done.add(`${kind}/${id}`); grew = true;
        const there = isObj(raw[kind]) ? raw[kind][id] : undefined;
        if (there !== undefined) { if (JSON.stringify(there) !== JSON.stringify(mine[id])) add(kind, id); continue; }
        // a library material given its own colour would change this house's things of it too
        if (kind === 'materials' && id in LIBRARY && mentioned.has(id)) { add(kind, id); continue; }
        defs.push([kind, id, clone(mine[id])]);
        strings(mine[id], used);
      }
    }
  }

  // what stays behind
  if (isObj(sraw.site) && Object.keys(sraw.site).length) dropped.site = Object.keys(sraw.site);
  if (isObj(sraw.site?.geo) || (b && hasPlace(sraw, b))) dropped.map_position = true;
  if (gone.entities.length) dropped.entities = [...new Set(gone.entities)];
  if (gone.areas.length) dropped.areas = [...new Set(gone.areas)];
  const rest = b ? [...others.filter((x) => x !== b), ...(floors.some((x) => isObj(x) && !x.building && x.kind !== 'roof') ? ['the house'] : [])] : others;
  if (rest.length) dropped.buildings = rest;
  const defaults = isObj(sraw.defaults) ? sraw.defaults : {}, ours = isObj(raw.defaults) ? raw.defaults : {};
  const differ = Object.keys(defaults).filter((k) => k !== 'height' && JSON.stringify(defaults[k]) !== JSON.stringify(ours[k]));
  if (differ.length) dropped.defaults = differ;
  const besides = ['constraints', 'circuits', 'collections', 'views', 'paths', 'sheets', 'sections', 'ha_sensors', 'ha_entities', 'grid', 'energy'].filter((k) => (Array.isArray(sraw[k]) ? sraw[k].length : isObj(sraw[k])));
  if (besides.length) dropped.other = besides;

  // model files and pictures it names by a path, as written
  const needs = new Set<string>();
  const walk = (v: unknown, k = '') => {
    if (typeof v === 'string') { if ((k === 'model' && /\.(glb|gltf)$/i.test(v) && !/^(lib|house):/.test(v)) || ((k === 'image' || k === 'source') && /\.(png|jpe?g|webp|pdf)(#.*)?$/i.test(v) && !/^[a-z]+:\/\//i.test(v))) needs.add(v.replace(/#.*$/, '')); }
    else if (Array.isArray(v)) v.forEach((x) => walk(x, k));
    else if (isObj(v)) for (const [kk, x] of Object.entries(v)) walk(x, kk);
  };
  walk([named.floors, named.roofs, things.map((x) => x.value), defs.map((d) => d[2])]);

  const ids: Record<string, string> = {};
  for (const [a, z] of named.floorId) if (a !== z) ids[a] = z;
  for (const [a, z] of named.ids) ids[a] = z;
  return { floors: named.floors, roofs: named.roofs, things, defs, ids, all: Object.fromEntries(named.all), dropped, needs: [...needs], stays };
}

/** Works out the whole import against the house `raw`, writing nothing. Throws OpError on a refusal. */
export function planImport(raw: any, c: Command, len: Len = plainLen, say?: Say): ImportPlan {
  if (typeof c.name !== 'string' || !c.name.trim()) fail('name is the new building\'s name (Guest cottage)', 'name');
  const name = (c.name as string).trim();
  if (list(raw?.floors).some((f) => f?.building === name)) fail(`there is already a building '${name}'`, 'name');
  if (!list(raw?.floors).some((f) => isObj(f) && f.kind !== 'roof')) fail('draw the house first: a detached building stands beside it', 'name');
  if (hasOldRoofs(raw)) fail('this house\'s roofs are written the old way (site.roofs): run home-studio migrate first', 'name');
  for (const k of ['keep_entities'] as const) if (c[k] !== undefined && typeof c[k] !== 'boolean') fail(`${k} is true or false`, k);
  const prefix = c.id_prefix === undefined ? '' : String(c.id_prefix);
  if (prefix && !/^[A-Za-z][\w-]{0,23}$/.test(prefix)) fail('id_prefix starts with a letter, then letters, digits, _ or - (cottage1-)', 'id_prefix');
  if (c.rot !== undefined && !(typeof c.rot === 'number' && Number.isFinite(c.rot))) fail('rot is degrees, counter-clockwise', 'rot');
  const rot = r2((c.rot as number | undefined) ?? 0);
  let at: P2 | undefined;
  if (c.at !== undefined) {
    if (!Array.isArray(c.at) || c.at.length !== 2) fail('at is [x, y]: the middle of its footprint on the site', 'at');
    at = (c.at as unknown[]).map((n) => r3(len(n, 'at', true))) as P2;
  }
  let here: House;
  try { here = normalize(raw); } catch (e) { return fail(`this house does not load: ${(e as Error).message}`, 'name'); }

  const src = sourceOf(c, say);
  const ch = chooseIn(src, c.building === undefined || c.building === null ? null : String(c.building).trim(), 'building', c.template !== undefined ? 'template' : 'text');
  const { box, base, b } = ch;

  // where it goes
  const mid: P2 = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const turned = boxOnSite({ at: [0, 0], rot }, box);
  const A = at ?? freeSpot(here, raw, turned[2] - turned[0], turned[3] - turned[1]);
  let f: Frame = STAY, frame: SiteFrame | undefined, own: Rect;
  if (rot) {
    const [u, v] = toSite({ at: [0, 0], rot }, mid);
    frame = { at: [r3(A[0] - u), r3(A[1] - v)], rot };
    own = box;
  } else {
    f = { q: 0, k: [r3(A[0] - mid[0]), r3(A[1] - mid[1])] };
    own = [box[0] + f.k[0], box[1] + f.k[1], box[2] + f.k[0], box[3] + f.k[1]];
  }
  const rect = boxOnSite(frame, own).map(r3) as Rect;
  const raised = r3(highestGround(here.site, own, frame) - highestGround(src.house.site, box, base.frame));

  // the site is turned and shifted as the building is: round the middle of its footprint
  const was = toSite(base.frame, mid);
  const move: SiteMove = { c: [r3(was[0]), r3(was[1])], deg: rot - (base.frame?.rot ?? 0), by: [r3(A[0] - was[0]), r3(A[1] - was[1])] };
  const got = bring(raw, src, ch, { name, f, raised, keep: c.keep_entities === true, prefix, move });
  const sraw = src.raw;
  const ownFoundation = b ? foundationOfBuilding(sraw, b) : isObj(sraw.foundation) ? sraw.foundation : undefined;
  // a building from a file keeps a link to it (#641): building.refresh brings that file's later changes in
  const link: BuildingSource | undefined = src.file && src.text !== undefined
    ? { file: src.file, ...(b ? { building: b } : {}), hash: textHash(src.text), ...(keepsEntities(c) ? { keep_entities: true as const } : {}), ids: got.all,
        copy_hash: copyHash(got.floors, got.roofs, f, raised) }
    : undefined;
  return {
    name, rect, at: A, rot, ...(frame ? { frame } : {}), floors: got.floors, roofs: got.roofs, things: got.things, defs: got.defs, ids: got.ids, dropped: got.dropped,
    needs: got.needs, raised, stays: got.stays,
    // its foundation comes with it (#640): the building's own, or for a whole house the house's
    ...(ownFoundation ? { foundation: shiftedFoundation(ownFoundation, f, raised) } : {}),
    ...(link ? { source: link } : {}),
  };
}

const keepsEntities = (c: Command) => c.keep_entities === true;

/** What building.import would bring and where, for the editor's outline under the pointer: nothing is written. */
export function previewImport(raw: unknown, command: Command, len?: Len): { rect: Rect; at: P2; floors: string[]; dropped: Record<string, unknown>; needs: string[] } {
  const p = planImport(raw, command, len);
  return { rect: p.rect, at: p.at, floors: p.floors.map((x) => String(x.id)), dropped: p.dropped, needs: p.needs };
}

/** building.import into the document. A refusal throws before anything is written. */
export function importBuilding(doc: HouseDocument, c: Command, len?: Len, say?: Say): { change: Record<string, unknown>; building: string } {
  const p = planImport(doc.raw(), c, len, say);
  for (const e of p.floors) insertFloor(doc, e);
  if (p.frame) setFrame(doc, p.name, p.frame);
  if (p.foundation) writeFoundation(doc, p.name, p.foundation);
  if (p.source) writeEntryKey(doc, p.name, 'source', p.source);
  if (p.roofs.length) {
    if (roofLevelIndex(doc.raw()) < 0) moveRoofsToLevel(doc, { create: true });
    for (const e of p.roofs) doc.insert(roofsPath(doc.raw()), rawRoofs(doc.raw()).length, e);
  }
  for (const [kind, id, v] of p.defs) {
    if (isObj(doc.raw()[kind])) doc.set([kind, id], v);
    else doc.set([kind], { [id]: v });
  }
  writeCarried(doc, p.things);                                // after the materials they use
  try { doc.house(); } catch (e) { fail((e as Error).message, 'name'); }
  return {
    change: {
      building: p.name, floors: p.floors.map((x) => String(x.id)), ...(p.things.length ? { belonging: p.things.length } : {}), roofs: p.roofs.length, ids: p.ids, dropped: p.dropped,
      at: p.at, ...(p.rot ? { rot: p.rot } : {}), rect: p.rect, ...(p.raised ? { raised: p.raised } : {}),
      ...(p.needs.length ? { needs: p.needs } : {}), ...(p.stays.length ? { stays: p.stays } : {}),
      ...(p.source ? { source: { file: p.source.file, hash: p.source.hash } } : {}),
    },
    building: p.name,
  };
}

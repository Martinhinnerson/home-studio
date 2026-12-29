// view.add, view.set, view.move and view.delete (#387): the house file's saved views (`views:`, src/core/views.ts).
// A view is a camera; adding, renaming or reordering one changes no part of the house.
import type { HouseDocument } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { viewOf } from '../views.ts';

export const VIEW_FIELDS = ['name', 'camera', 'floor', 'cutaway', 'layers', 'building', 'travel', 'hold'] as const;
/** With the reference photo (#934), a picture in the house's folder. */
const FIELDS = [...VIEW_FIELDS, 'photo'] as const;
export type ViewCommand = { op: 'view.add' | 'view.set' | 'view.move' | 'view.delete'; view?: string; [field: string]: unknown };

/** For COMMANDS in src/app/commands.ts (edit --help). */
export const VIEW_COMMANDS = [
  { op: 'view.add', fields: ['id', ...FIELDS], summary: 'save a camera view: camera {position: [x,y,z], target: [x,y,z], fov?, ortho?} in metres; name; id (from the name when not given); floor (a floor id, or all: the whole house and garden); cutaway (false: whole walls); layers (lighting, temperature, availability, problems); building (how the building round the home is shown: whole, through, cut or off); travel (seconds the tour flies here, 0 cuts) and hold (seconds it pauses); photo (a picture in the house\'s folder taken from there, to compare with: never shared, published or sent)', example: '{"op":"view.add","name":"From the south","camera":{"position":[4,-12,9],"target":[4,3,0]},"floor":"ground"}' },
  { op: 'view.set', fields: ['view', ...FIELDS], summary: 'rename a saved view or give it a new camera, floor, cutaway, layers, building, travel, hold or photo; null removes all but the camera. The id stays', example: '{"op":"view.set","view":"from-the-south","name":"Garden side"}' },
  { op: 'view.move', fields: ['view', 'to'], summary: 'put a saved view at place `to` in the list (0 is first)', example: '{"op":"view.move","view":"from-the-south","to":0}' },
  { op: 'view.delete', fields: ['view', 'drop_refs'], summary: 'delete a saved view (drop_refs to take it out of the walkthrough paths that use it; a path left empty goes too)', example: '{"op":"view.delete","view":"from-the-south"}' },
];

const slug = (name: string) => name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

function listOf(raw: any): any[] { return Array.isArray(raw.views) ? raw.views : []; }

function indexOf(raw: any, id: unknown): number {
  if (typeof id !== 'string' || !id) throw new OpError('view is a saved view id', 'view');
  const list = listOf(raw), i = list.findIndex((v) => String(v?.id).trim() === id);
  if (i < 0) throw new OpError(`no saved view '${id}' (views: ${list.map((v) => v?.id).join(', ') || 'none'})`, 'view');
  return i;
}

/** Checks the whole entry with the format's own reader; its message names the field. */
function check(raw: any, v: Record<string, unknown>) {
  try { viewOf(v, 'view'); } catch (e) { throw new OpError((e as Error).message, /view\.(\w+)/.exec((e as Error).message)?.[1] ?? 'camera'); }
  const floor = v.floor;
  if (floor !== undefined && floor !== 'all' && floor !== 'outdoor' && !(raw.floors ?? []).some((f: any) => String(f?.id) === floor)) throw new OpError(`there is no floor '${floor}'`, 'floor');
}

export function viewCommand(doc: HouseDocument, c: ViewCommand) {
  const raw = doc.raw();
  if (c.op === 'view.add') {
    const list = listOf(raw), used = new Set(list.map((v) => String(v?.id)));
    let id = c.id;
    if (id === undefined) {
      const base = slug(String(c.name ?? '')) || 'view';
      id = base;
      for (let n = 2; used.has(id as string); n++) id = `${base}-${n}`;
    } else if (typeof id !== 'string' || !/^[A-Za-z][\w-]{0,59}$/.test(id)) throw new OpError('id starts with a letter and holds letters, digits, _ and -', 'id');
    else if (used.has(id)) throw new OpError(`there is already a view '${id}'`, 'id');
    const view: Record<string, unknown> = { id };
    for (const k of FIELDS) if (c[k] !== undefined && c[k] !== null) view[k] = c[k];
    check(raw, view);
    if (Array.isArray(raw.views)) doc.insert(['views'], list.length, view);
    else doc.set(['views'], [view]);
    return { view: id, added: true };
  }
  const i = indexOf(raw, c.view), view = listOf(raw)[i];
  if (c.op === 'view.set') {
    const given = FIELDS.filter((k) => c[k] !== undefined);
    if (!given.length) throw new OpError(`give ${FIELDS.join(', ')}`, 'view');
    const next: Record<string, unknown> = { ...view };
    for (const k of given) {
      if (c[k] !== null) next[k] = c[k];
      else if (k === 'camera') throw new OpError('a view needs a camera', k);
      else delete next[k];
    }
    check(raw, next);
    for (const k of given) {
      if (c[k] === null) { if (k in view) doc.remove(['views', i, k]); }
      else doc.set(['views', i, k], c[k]);
    }
    return { view: c.view, fields: given };
  }
  if (c.op === 'view.move') {
    const to = c.to;
    if (!Number.isInteger(to) || (to as number) < 0 || (to as number) >= raw.views.length) throw new OpError(`to is a place from 0 to ${raw.views.length - 1}`, 'to');
    doc.move(['views'], i, to as number);
    return { view: c.view, to };
  }
  if (c.drop_refs !== undefined && typeof c.drop_refs !== 'boolean') throw new OpError('drop_refs is true or false', 'drop_refs');
  const using = (Array.isArray(raw.paths) ? raw.paths : []).map((p: any, k: number) => ({ p, k })).filter(({ p }: any) => p?.views?.map(String).includes(c.view));
  if (using.length && !c.drop_refs) throw new OpError(`path ${using.map(({ p }: any) => `'${p.id}'`).join(', ')} uses this view (drop_refs takes it out)`, 'view');
  let paths = raw.paths?.length ?? 0;
  for (const { p, k } of using.reverse()) {
    const left = p.views.filter((v: unknown) => String(v) !== c.view);
    if (left.length) doc.set(['paths', k, 'views'], left);
    else if (--paths) doc.remove(['paths', k]);
    else doc.remove(['paths']);
  }
  if (raw.views.length > 1) doc.remove(['views', i]); else doc.remove(['views']);
  return { view: c.view, removed: true, ...(using.length ? { paths: using.map(({ p }: any) => p.id) } : {}) };
}

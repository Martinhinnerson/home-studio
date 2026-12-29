// sheet.add/set/delete and sheet.view.add/set/delete (#230, #444): the house file's drawing sheets
// (`sheets:`, src/core/sheets.ts). A sheet changes no part of the house; a view has no id, so it is named by
// its place in the sheet's list (`index`, 0 is first).
import type { HouseDocument } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { sheetsOf } from '../sheets.ts';

export const SHEET_FIELDS = ['number', 'title', 'size', 'orientation'] as const;
export const SHEET_VIEW_FIELDS = ['view', 'floor', 'section', 'wall', 'face', 'side', 'building', 'loose', 'preset', 'layers', 'scale', 'at', 'title'] as const;
export type SheetCommand = { op: 'sheet.add' | 'sheet.set' | 'sheet.delete' | 'sheet.view.add' | 'sheet.view.set' | 'sheet.view.delete'; id?: string; sheet?: string; index?: number; [field: string]: unknown };

/** For COMMANDS in src/app/commands.ts (edit --help). */
export const SHEET_COMMANDS = [
  { op: 'sheet.add', fields: ['id', ...SHEET_FIELDS, 'views'], summary: 'add a drawing sheet: number, title, size A4|A3|A2|A1 (default A3), orientation landscape|portrait, views (as sheet.view.add takes them; default none)', example: '{"op":"sheet.add","id":"s1","number":"A101","title":"Plans","size":"A2"}' },
  { op: 'sheet.set', fields: ['id', ...SHEET_FIELDS], summary: 'change a sheet\'s number, title, size or orientation; null removes the title', example: '{"op":"sheet.set","id":"s1","size":"A1"}' },
  { op: 'sheet.delete', fields: ['id'], summary: 'delete a sheet', example: '{"op":"sheet.delete","id":"s1"}' },
  { op: 'sheet.view.add', fields: ['sheet', ...SHEET_VIEW_FIELDS], summary: 'put a view on a sheet: view plan|section|elevation|facade, scale 50|100|200|500; floor (a floor id or site), section (a cut id), wall (a wall id or place) and face; side north|east|south|west and building (the name of a detached one) for a facade, and loose true to draw garden furniture and other loose things outside too; preset and layers for a plan; at [x, y] mm from the sheet\'s top-left (default: the next free place); title', example: '{"op":"sheet.view.add","sheet":"s1","view":"plan","floor":"ground","scale":100}' },
  { op: 'sheet.view.set', fields: ['sheet', 'index', ...SHEET_VIEW_FIELDS], summary: 'change the view at place `index` (0 is first): the keys of sheet.view.add; null removes one', example: '{"op":"sheet.view.set","sheet":"s1","index":0,"scale":50,"at":[15,15]}' },
  { op: 'sheet.view.delete', fields: ['sheet', 'index'], summary: 'take the view at place `index` off its sheet', example: '{"op":"sheet.view.delete","sheet":"s1","index":0}' },
];

const listOf = (raw: any): any[] => (Array.isArray(raw.sheets) ? raw.sheets : []);
/** The id a sheet goes by (as sheetsOf reads it). */
const idOf = (s: any, i: number): string => String(s?.id ?? s?.number ?? i + 1);

/** Checks the whole entry with the format's own reader, and that what its views name is in the house. */
function check(raw: any, sheet: Record<string, unknown>) {
  let parsed;
  try { [parsed] = sheetsOf([sheet]); }
  catch (e) { const m = (e as Error).message; throw new OpError(m, /sheets\[0\](?:\.views\[\d+\])?\.(\w+)/.exec(m)?.[1] ?? 'views'); }
  for (const v of parsed!.views) {
    if (v.view === 'plan' && v.floor !== undefined && v.floor !== 'site' && !(raw.floors ?? []).some((f: any) => String(f?.id) === v.floor)) throw new OpError(`there is no floor '${v.floor}'`, 'floor');
    if (v.view === 'section' && !(Array.isArray(raw.sections) ? raw.sections : []).some((s: any) => String(s?.id) === v.section)) throw new OpError(`there is no section '${v.section}'`, 'section');
    if (v.view === 'facade' && v.building !== undefined && !(raw.floors ?? []).some((f: any) => f?.building === v.building)) throw new OpError(`there is no building '${v.building}'`, 'building');
  }
}

const picked = (c: Record<string, unknown>, fields: readonly string[]) => Object.fromEntries(fields.filter((k) => c[k] !== undefined && c[k] !== null).map((k) => [k, c[k]]));

/** Sets and removes the keys given (null removes) at `path`, after checking the result. */
function change(doc: HouseDocument, path: (string | number)[], old: Record<string, unknown>, c: Record<string, unknown>, fields: readonly string[], checkNext: (next: Record<string, unknown>) => void): string[] {
  const given = fields.filter((k) => c[k] !== undefined);
  if (!given.length) throw new OpError(`give ${fields.join(', ')}`, path.length > 2 ? 'index' : 'id');
  const next = { ...old };
  for (const k of given) if (c[k] === null) delete next[k]; else next[k] = c[k];
  checkNext(next);
  for (const k of given) {
    if (c[k] === null) { if (k in old) doc.remove([...path, k]); }
    else doc.set([...path, k], c[k]);
  }
  return given;
}

export function sheetCommand(doc: HouseDocument, c: SheetCommand) {
  const raw = doc.raw(), list = listOf(raw);
  if (c.op === 'sheet.add') {
    const used = new Set(list.map(idOf)), numbers = new Set(list.map((s, i) => String(s?.number ?? i + 1)));
    let id = c.id;
    if (id === undefined) { let n = list.length + 1; while (used.has(`sheet-${n}`)) n++; id = `sheet-${n}`; }
    else if (typeof id !== 'string' || !/^[A-Za-z0-9][\w-]{0,59}$/.test(id)) throw new OpError('id holds letters, digits, _ and -', 'id');
    else if (used.has(id)) throw new OpError(`there is already a sheet '${id}'`, 'id');
    let n = 1;
    while (numbers.has(String(n))) n++;
    const views = c.views ?? [];
    if (!Array.isArray(views)) throw new OpError('views is a list', 'views');
    const sheet = { id, ...picked(c, SHEET_FIELDS), number: String(c.number ?? n), views };
    check(raw, sheet);
    if (Array.isArray(raw.sheets)) doc.insert(['sheets'], list.length, sheet);
    else doc.set(['sheets'], [sheet]);
    return { sheet: id, added: true };
  }
  const field = c.op.startsWith('sheet.view.') ? 'sheet' : 'id', want = c[field];
  if (typeof want !== 'string' || !want) throw new OpError(`${field} is a sheet id`, field);
  const i = list.findIndex((s, k) => idOf(s, k) === want);
  if (i < 0) throw new OpError(`no sheet '${want}' (sheets: ${list.map(idOf).join(', ') || 'none'})`, field);
  const sheet = list[i];
  if (c.op === 'sheet.set') {
    // a sheet written without an id goes by its number: keep that name when the number changes
    if (sheet.id === undefined && c.number !== undefined) doc.set(['sheets', i, 'id'], want);
    const fields = change(doc, ['sheets', i], { ...sheet, id: want }, c, SHEET_FIELDS, (next) => check(raw, next));
    return { sheet: want, fields };
  }
  if (c.op === 'sheet.delete') {
    if (list.length > 1) doc.remove(['sheets', i]); else doc.remove(['sheets']);
    return { sheet: want, removed: true };
  }
  const views: any[] = Array.isArray(sheet.views) ? sheet.views : [];
  if (c.op === 'sheet.view.add') {
    const view = picked(c, SHEET_VIEW_FIELDS);
    check(raw, { ...sheet, views: [view] });
    if (views.length) doc.insert(['sheets', i, 'views'], views.length, view);
    else doc.set(['sheets', i, 'views'], [view]);
    return { sheet: want, index: views.length, added: true };
  }
  const j = c.index;
  if (!Number.isInteger(j) || (j as number) < 0 || (j as number) >= views.length) throw new OpError(views.length ? `index is a place from 0 to ${views.length - 1}` : 'this sheet has no views', 'index');
  if (c.op === 'sheet.view.delete') {
    if (views.length > 1) doc.remove(['sheets', i, 'views', j as number]); else doc.set(['sheets', i, 'views'], []);
    return { sheet: want, index: j, removed: true };
  }
  const fields = change(doc, ['sheets', i, 'views', j as number], views[j as number], c, SHEET_VIEW_FIELDS, (next) => check(raw, { ...sheet, views: [next] }));
  return { sheet: want, index: j, fields };
}

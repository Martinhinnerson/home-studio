// section.add, section.set and section.delete (A8, #221): the house file's section cuts (`sections:`,
// src/core/sections.ts). A cut changes no part of the house; `home-studio section` draws it.
import type { HouseDocument } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { sectionOf } from '../sections.ts';

export const SECTION_FIELDS = ['name', 'from', 'to', 'look', 'depth'] as const;
export type SectionCommand = { op: 'section.add' | 'section.set' | 'section.delete'; id?: string; [field: string]: unknown };

/** For COMMANDS in src/app/commands.ts (edit --help). */
export const SECTION_COMMANDS = [
  { op: 'section.add', fields: ['id', ...SECTION_FIELDS], summary: 'add a section cut', example: '{"op":"section.add","from":[3,-9],"to":[3,13]}' },
  { op: 'section.set', fields: ['id', ...SECTION_FIELDS], summary: 'change a section cut', example: '{"op":"section.set","id":"a","look":"right"}' },
  { op: 'section.delete', fields: ['id'], summary: 'delete a section cut', example: '{"op":"section.delete","id":"a"}' },
];

const slug = (name: string) => name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const listOf = (raw: any): any[] => (Array.isArray(raw.sections) ? raw.sections : []);

function check(v: Record<string, unknown>) {
  try { sectionOf(v, 'section'); } catch (e) { throw new OpError((e as Error).message, /section\.(\w+)/.exec((e as Error).message)?.[1] ?? 'from'); }
}

export function sectionCommand(doc: HouseDocument, c: SectionCommand) {
  const raw = doc.raw(), list = listOf(raw);
  if (c.op === 'section.add') {
    const used = new Set(list.map((v) => String(v?.id)));
    let id = c.id;
    if (id === undefined) {
      const base = slug(String(c.name ?? '')) || 's';
      id = base;
      for (let n = 2; used.has(id as string); n++) id = `${base}-${n}`;
    } else if (typeof id !== 'string' || !/^[A-Za-z0-9][\w-]{0,59}$/.test(id)) throw new OpError('id holds letters, digits, _ and -', 'id');
    else if (used.has(id)) throw new OpError(`there is already a section '${id}'`, 'id');
    const cut: Record<string, unknown> = { id };
    for (const k of SECTION_FIELDS) if (c[k] !== undefined && c[k] !== null) cut[k] = c[k];
    check(cut);
    if (Array.isArray(raw.sections)) doc.insert(['sections'], list.length, cut);
    else doc.set(['sections'], [cut]);
    return { section: id, added: true };
  }
  if (typeof c.id !== 'string' || !c.id) throw new OpError('id is a section id', 'id');
  const i = list.findIndex((v) => String(v?.id) === c.id);
  if (i < 0) throw new OpError(`no section '${c.id}' (sections: ${list.map((v) => v?.id).join(', ') || 'none'})`, 'id');
  if (c.op === 'section.set') {
    const given = SECTION_FIELDS.filter((k) => c[k] !== undefined);
    if (!given.length) throw new OpError(`give ${SECTION_FIELDS.join(', ')}`, 'id');
    const next: Record<string, unknown> = { ...list[i] };
    for (const k of given) {
      if (c[k] !== null) next[k] = c[k];
      else if (k === 'from' || k === 'to') throw new OpError(`a section needs ${k}`, k);
      else delete next[k];
    }
    check(next);
    for (const k of given) {
      if (c[k] === null) { if (k in list[i]) doc.remove(['sections', i, k]); }
      else doc.set(['sections', i, k], c[k]);
    }
    return { section: c.id, fields: given };
  }
  if (list.length > 1) doc.remove(['sections', i]); else doc.remove(['sections']);
  return { section: c.id, removed: true };
}

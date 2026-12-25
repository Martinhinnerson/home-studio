// confirm, guess, unmark and unlock (#362): marking how sure the file is of a measurement, through the normal
// edit path (so the editor can undo them). See src/core/certainty.ts for what the marks mean and the guard.
//   {"op":"confirm","id":"w1","quantities":["length","height"]}   a person measured these: the truth
//   {"op":"guess","id":"w1","quantities":"all"}                    rough estimates: to be corrected
//   {"op":"unmark","id":"w1","quantities":["length"]}               neither
//   {"op":"unlock","quantities":["w1:length"],"reconfirm":true}    for the whole batch: allow changing confirmed ones
// Confirming a wall or opening without an id gives it one (a short-form wall becomes a mapping), so its marks
// follow it through later edits. Taking `confirmed` off a quantity (guess, unmark) needs an unlock in the batch.
import type { HouseDocument } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { findMarked, writeMarks, type MarkedElement } from '../certainty.ts';
import { MarkError, parseMarkList, parseProvenance, provenanceValue, PROVENANCE_KINDS, QUANTITIES } from '../certainty-format.ts';
import { ensureStableId } from '../stable-ids.ts';
import { HIDDEN_QUANTITIES, hiddenIds } from '../hidden.ts';

export type CertaintyCommand =
  | { op: 'confirm' | 'guess' | 'unmark'; id: string; quantities: string[] | string; provenance?: string | null; source?: string; date?: string; as?: string }
  | { op: 'unlock'; quantities: string[] | string; reconfirm?: boolean; as?: string };

const TABLE = Object.entries(QUANTITIES).map(([k, qs]) => `${k}: ${qs.join(', ')}`).join('; ');

/** For COMMANDS in src/app/commands.ts (edit --help). */
export const CERTAINTY_COMMANDS = [
  { op: 'confirm', fields: ['id', 'quantities', 'provenance', 'source', 'date'], summary: `mark quantities a person measured or confirmed (the truth; later edits that change them are refused without unlock): quantities is a list or "all" (${TABLE}). Gives a wall or opening without an id one`, example: '{"op":"confirm","id":"w1","quantities":["length","height"]}' },
  { op: 'guess', fields: ['id', 'quantities', 'provenance', 'source', 'date'], summary: 'mark quantities as rough estimates, to be corrected when better information appears (a confirmed one needs unlock)', example: '{"op":"guess","id":"main.walls[2]","quantities":"all"}' },
  { op: 'unmark', fields: ['id', 'quantities', 'provenance', 'source', 'date'], summary: `take the confirmed/guessed mark off quantities (a confirmed one needs unlock). confirm, guess and unmark can also record where the value comes from (#317): provenance (${PROVENANCE_KINDS.join(', ')}; null removes it), source (text) and date (YYYY-MM-DD)`, example: '{"op":"unmark","id":"cabinet","quantities":["size"]}' },
  { op: 'unlock', fields: ['quantities', 'reconfirm'], summary: 'for the whole batch, allow changing confirmed quantities, ["<id>:<quantity>" or "<id>:all", ...] (CLI: edit --unlock). Only with the owner\'s say-so. A changed one becomes unmarked, or stays confirmed with its new value with reconfirm:true', example: '{"op":"unlock","quantities":["w1:length"],"reconfirm":true}' },
];

const isObjV = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): string[] => (Array.isArray(v) ? v : [v]) as string[];

/** Runs confirm, guess or unmark (unlock is read by the batch, see applyCommands). */
export function certaintyCommand(doc: HouseDocument, c: CertaintyCommand) {
  if (c.op === 'unlock') {
    const qs = list(c.quantities);
    if (!qs.length || qs.some((q) => typeof q !== 'string')) throw new OpError('quantities is a list of "<id>:<quantity>"', 'quantities');
    if (c.reconfirm !== undefined && typeof c.reconfirm !== 'boolean') throw new OpError('reconfirm is true or false', 'reconfirm');
    for (const s of qs) {
      const k = s.lastIndexOf(':'), id = s.slice(0, k), q = s.slice(k + 1);
      if (k <= 0 || !q) throw new OpError(`'${s}' is not "<id>:<quantity>" (e.g. "w1:length" or "w1:all")`, 'quantities');
      const el = findMarked(doc.raw(), id);
      // a hidden run (#268) keeps its own marks: src/core/ops/hidden.ts reads the unlock
      if (!el && hiddenIds(doc.raw()).includes(id)) {
        if (q !== 'all' && !(HIDDEN_QUANTITIES as readonly string[]).includes(q)) throw new OpError(`unlock: ${q} is not a hidden-run quantity; use ${HIDDEN_QUANTITIES.join(', ')} or all`, 'quantities');
        continue;
      }
      if (!el) throw new OpError(`unlock: '${id}' is no wall, opening, floor, room, item or garden feature`, 'quantities');
      if (q !== 'all' && !QUANTITIES[el.kind].includes(q)) throw new OpError(`unlock: ${q} is not a ${el.kind} quantity; use ${QUANTITIES[el.kind].join(', ')} or all`, 'quantities');
    }
    return { change: { unlock: qs, ...(c.reconfirm ? { reconfirm: true } : {}) } };
  }
  if (typeof c.id !== 'string' || !c.id) throw new OpError('id names a wall, opening, floor, room, item or garden feature', 'id');
  let el = findMarked(doc.raw(), c.id);
  if (!el) el = expandShortWall(doc, c.id);
  if (!el) throw new OpError(`'${c.id}' is no wall, opening, floor, room, item or garden feature`, 'id');
  let qs: string[];
  try { qs = parseMarkList(c.quantities, el.kind, 'quantities'); } catch (e) { if (e instanceof MarkError) throw new OpError(e.message, 'quantities'); throw e; }
  if (!qs.length) throw new OpError('give at least one quantity', 'quantities');
  if (c.op === 'confirm' && el.positional && (el.kind === 'wall' || el.kind === 'opening')) {
    ensureStableId(doc, el.kind, el.path, true);
    el = refind(doc, el);
  }
  const confirmed = new Set(el.confirmed), guessed = new Set(el.guessed);
  for (const q of qs) {
    if (c.op === 'confirm') { confirmed.add(q); guessed.delete(q); }
    else if (c.op === 'guess') { guessed.add(q); confirmed.delete(q); }
    else { confirmed.delete(q); guessed.delete(q); }
  }
  writeMarks(doc, el, confirmed, guessed);
  let provenance: string | undefined;
  if (c.provenance !== undefined) {
    const cur: Record<string, any> = { ...(isObjV(el.value.provenance) ? el.value.provenance : {}) };
    for (const q of qs) {
      if (c.provenance === null) { delete cur[q]; continue; }
      const parsed = parseProvenance({ [q]: { kind: c.provenance, ...(c.source !== undefined ? { source: c.source } : {}), ...(c.date !== undefined ? { date: c.date } : {}) } }, el.kind, 'provenance');
      cur[q] = provenanceValue(parsed[q]);
    }
    try { parseProvenance(cur, el.kind, 'provenance'); } catch (e) { if (e instanceof MarkError) throw new OpError(e.message, 'provenance'); throw e; }
    const now = refind(doc, el);
    if (Object.keys(cur).length) doc.set([...el.path, 'provenance'], cur); else if (now.value.provenance !== undefined) doc.remove([...el.path, 'provenance']);
    provenance = c.provenance ?? 'removed';
  }
  return { change: { id: refind(doc, el).id, kind: el.kind, [c.op === 'confirm' ? 'confirmed' : c.op === 'guess' ? 'guessed' : 'unmarked']: qs, ...(provenance ? { provenance } : {}) } };
}

function refind(doc: HouseDocument, el: MarkedElement): MarkedElement {
  const raw = doc.raw();
  const v = el.path.reduce<any>((o, k) => o?.[k], raw);
  const ref = typeof v?.id === 'string' && v.id ? v.id : el.refs[el.refs.length - 1];
  return findMarked(raw, ref) ?? el;
}

/** A short-form wall ("main.walls[2]" that is [x0, y0, x1, y1]) carries no marks: make it a mapping with an id. */
function expandShortWall(doc: HouseDocument, ref: string): MarkedElement | null {
  const m = /^([^.\s]+)\.walls\[(\d+)\]$/.exec(ref);
  if (!m) return null;
  const raw = doc.raw();
  const fi = (raw.floors ?? []).findIndex((f: any) => String(f?.id) === m[1]);
  if (fi < 0 || !Array.isArray(raw.floors[fi].walls?.[Number(m[2])])) return null;
  const id = ensureStableId(doc, 'wall', ['floors', fi, 'walls', Number(m[2])], true);
  return id ? findMarked(doc.raw(), id) : null;
}

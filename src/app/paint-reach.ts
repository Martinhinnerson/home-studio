// How far a click with Paint goes (#1006), and the second colour on what was just painted (#1007). Fetched with the tool.
// A click is one `paint` command (core/ops/paint.ts: what counts as alike) and one step of undo. The message says how many
// were painted and offers one step wider; that, and X, make the same step anew (`EditOptions.from`), so one Undo is enough.
//   this   the part clicked     line   a wall's whole face, through every room     room   all of it in the room
//   house  everything like it in the house
import { paint } from '#paint';
import type { PaintResult } from '../core/ops/paint.ts';
import { HouseDocument } from '../core/document.ts';
import { OpError } from '../core/edit-ops.ts';
import type { Editor } from './editor.ts';
import { t, tn } from './i18n.ts';
import { materialName } from './inherited-field.ts';
import { undoStep, wallWords } from './paint-shown.ts';
import type { PaintAt } from './paint-target.ts';

export type Reach = 'this' | 'line' | 'room' | 'house';

/** What was clicked. */
export interface Clicked {
  at: PaintAt;
  /** a wall's face: said by its side and the room it looks into */
  wall?: { side: string; room: string | null; outer: boolean };
  /** what to say of the thing alone, with the material's name */
  done?: () => string;
  /** it is in no room, or it is all of one: a room is no step of its own */
  noRoom?: boolean;
}
/** A click that painted something: enough to make its step again, further or in another colour. */
export interface Painted { clicked: Clicked; material: string; reach: Reach; before: string; after: string; result: PaintResult }

/** '' is the original: the colour is taken away. */
export const command = (c: Clicked, material: string, reach: Reach, fixed: string[]) => {
  const { at, ...rest } = c.at, far = reach === 'line' ? 'this' : reach;
  return { op: 'paint', ...rest, ...(at === undefined || reach === 'line' ? {} : { at }), material: material || null, reach: far, ...(far === 'this' ? {} : { fixed }) };
};

/** The command, as far as the thing allows: what is in no room is painted alone. */
function run(doc: HouseDocument, c: Clicked, material: string, reach: Reach, fixed: string[]): { result: PaintResult; reach: Reach } {
  if (reach === 'room' && c.noRoom) reach = 'this';
  try { return { result: paint(doc, command(c, material, reach, fixed)), reach }; }
  catch (e) {
    // nothing is written before the room is known
    if (reach !== 'room' || !(e instanceof OpError) || e.field !== 'reach' && e.field !== 'room') throw e;
    return { result: paint(doc, command(c, material, 'this', fixed)), reach: 'this' };
  }
}

/** How many things: a wall's face in two stretches is one. */
export const countOf = (r: PaintResult): number => new Set(r.changes.map((x) => `${x.ref} ${x.side ?? ''}`)).size;

/** What is locked is left when more than one thing is painted. Only what a colour can be on. */
export const lockedOf = (ed: Editor): string[] => [...ed.states.lockedRefs(ed.raw)].filter((r) => /\.(walls|openings|rooms|stairs|furniture|devices|outdoor|features|balconies|blocks|ramps|chimneys|roofs|dormers)\[\d+\]$/.test(r));

/** One line with its two buttons, in both languages: neither the room nor the colour, both are seen. */
export function paintedWords(c: Clicked, r: PaintResult, reach: Reach): string {
  const own = new Set([c.at.target].flat()), n = countOf(r), more = new Set(r.changes.map((x) => x.ref).filter((x) => !own.has(x))).size, back = r.material === null;
  const left = r.skipped.filter((x) => x.why === 'fixed').length, locked = left ? `. ${tn(left, '{n} locked', '{n} locked|several')}` : '', wide = reach === 'room' || reach === 'house';
  if (back && !n) return t('It has no colour of its own here: this is the original.');
  if (back) return (wide && n > 1 ? t('Original colour back on {n}', { n }) : t('The original colour is back')) + locked;
  if (c.wall && wide) return tn(n, 'Painted {n} wall face', 'Painted {n} wall faces') + locked;
  const one = c.wall ? wallWords(reach === 'line', c.wall.outer && !c.wall.room) : c.done!();
  return !wide ? one : more ? t('{what} and {n} more', { what: one, n: more }) + locked : locked ? one + locked : t('{what}. No other like it.', { what: one });
}

/** Paint what was clicked and say so. `anew`: that click's step is made again instead of a new one. */
export function paintIt(ed: Editor, c: Clicked, material: string, reach: Reach, onDone: (p: Painted) => void, anew?: Painted): Painted | null {
  const before = anew?.before ?? ed.doc!.toString(), fixed = lockedOf(ed);
  let did: ReturnType<typeof run> | null = null;
  if (!ed.edit((d) => { did = run(d, c, material, reach, fixed); }, anew && anew.after !== before ? { from: before } : {})) return null;
  const { result, reach: went } = did!, after = ed.doc!.toString();
  const p: Painted = { clicked: c, material, reach: went, before, after, result };
  const words = paintedWords(c, result, went);
  if (after === before) { ed.toast(words); return p; }
  const next: Reach | null = went === 'house' ? null : went === 'room' || c.noRoom || c.wall && !c.wall.room ? 'house' : 'room';
  if (!next) { ed.toast(words, undoStep(ed)); return p; }
  const offer = { to: next as Reach, label: next === 'house' ? t('All like it') : c.wall ? t('Whole room') : t('All in the room'), run: () => {
    if (!isLast(ed, p)) return void ed.toast(t('Something else has changed since. Use Undo at the top.'));
    const q = paintIt(ed, c, material, offer.to, onDone, p);
    if (q) onDone(q);
  } };
  ed.toast(words, undoStep(ed), offer);
  if (typeof document !== 'undefined') setTimeout(() => {
    // the number, once the click is drawn: "All 12 like it"
    const button = [...document.querySelectorAll('#toast:not(.hidden) button')].find((b) => b.textContent === offer.label);
    if (!button || !isLast(ed, p)) return;
    const more = moreOf(p, offer.to, fixed);
    if (!more) return button.remove();
    offer.to = more.to;
    if (more.to === 'house') button.textContent = t('All {n} like it', { n: more.n });
    else if (!c.wall) button.textContent = t('All {n} in the room', { n: more.n });
  }, 250);
  return p;
}

/** The next step that paints more than this click did, and how many: a piece alone in its room goes on to the house. */
export function moreOf(p: Painted, to: Reach, fixed: string[] = []): { to: Reach; n: number } | null {
  const doc = HouseDocument.parse(p.before), now = countOf(p.result);
  for (const next of to === 'room' ? ['room', 'house'] as const : ['house'] as const) {
    let n = 0;
    try { n = countOf(paint(doc, { ...command(p.clicked, p.material, next, fixed), preview: true })); } catch { /* it is in no room */ }
    if (n > now) return { to: next, n };
  }
  return null;
}

/** Is the house as this click left it? One that changed nothing (the thing had that colour) counts: X paints it then. */
export const isLast = (ed: Editor, p: Painted): boolean => ed.doc?.toString() === p.after && (p.after === p.before || ed.history.top === p.before);

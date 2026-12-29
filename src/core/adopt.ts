// Taking a design alternative onto the house (#260, #388): the one place that decides what would change and whether it
// may, for the command line (cli/alt.ts), the local server and the editor. Pure: texts in, texts out, nothing written.
import { parse } from 'yaml';
import { AltError, ALT_NAME, diffElements, mergeAlt, type Alternative, type Change, type MergeResult } from './alternatives.ts';
import { designOf, designText, mergeDesign, outsideShown, staysIn } from './designs.ts';
import { applyLook, editedLook, lookDiff, lookStep, outsideLookText, withIds, type LookLeft } from './look.ts';
import { stemOf } from './ops/building-rename.ts';
import { applyUnlocks, certaintyCheck, parseUnlock, refusalText, type CertaintyResult } from './certainty.ts';
import { HouseDocument } from './document.ts';
import { revisionOf } from './sha256.ts';

/** The house with the alternative taken onto it. `text` is the alternative's own house text. A change set is merged
 *  with what was edited since its base; a whole copy (`copy: true`) replaces the house, so it never conflicts. */
export function takeOnto(a: Pick<Alternative, 'base' | 'copy'> & Partial<Alternative>, text: string, current: string, opts: { only?: string[] } = {}): MergeResult {
  if (a.building) {   // a design of one building (#607): only that building is ever taken
    if (opts.only?.length) throw new AltError(`'${a.name}' is a design of ${a.building}: it is taken whole, without --only`, 'invalid_input');
    return mergeDesign(a as Alternative, text, current);
  }
  if (a.look) {       // only a look (#855): put on the house as it is; there is never a conflict
    if (opts.only?.length) throw new AltError(`'${a.name}' is a look: it is taken whole, without --only`, 'invalid_input');
    const r = applyLook(a as Alternative, current);
    return { mode: 'rebased', changes: diffElements(parse(current), parse(r.text)), conflicts: [], text: r.text, ...(r.left.length ? { left: r.left } : {}) };
  }
  if (!a.copy) return mergeAlt(a.base.text, text, current, opts);
  if (opts.only?.length) return mergeAlt(current, text, current, opts);
  return { mode: 'direct', changes: diffElements(parse(current), parse(text)), conflicts: [], text };
}

/** Why this alternative may not be adopted onto the house at `revision` whatever it changes; nothing when it may. */
export function assertAdoptable(a: Alternative, revision: string, write = true): void {
  // a capture alternative (#261) is adopted only once its uncertain dimensions are confirmed
  const capture = (a as { capture?: { suggestions?: { dims?: { id: string; status: string; confirmed?: unknown }[] }[] } }).capture;
  const open = (capture?.suggestions ?? []).flatMap((s) => s.dims ?? []).filter((d) => d.status === 'needs_confirmation' && !d.confirmed);
  if (write && open.length) throw new AltError(`alternative '${a.name}' has ${open.length} unconfirmed capture dimension(s): ${open.map((d) => d.id).join(', ')} (capture confirm)`, 'conflict');
  // a trial layout (#312) was compared on its base only: it is never rebased onto a house that changed since
  if (a.trial && a.base.revision !== revision) throw new AltError(`trial ${a.trial.set}/${a.trial.layout} was made from revision ${a.base.revision} and the house is now ${revision}; nothing was written. Run the trials again from the current revision`, 'stale');
}

export interface AdoptOptions { only?: string[]; unlock?: string[]; reconfirm?: boolean }
export interface AdoptionPlan {
  /** ready: `text` is the house that comes out; same: the house already has it; refused: it changes confirmed
   *  measurements that `unlock` does not name; conflict: both changed the same things. */
  outcome: 'ready' | 'same' | 'conflict' | 'refused';
  merge: MergeResult;
  /** what is taken (all of it, or what `only` names) */
  changes: Change[];
  text?: string;
  certainty?: CertaintyResult;
}
export function planAdoption(a: Alternative, text: string, current: string, o: AdoptOptions = {}): AdoptionPlan {
  const merge = takeOnto(a, text, current, { only: o.only });
  const changes = o.only?.length ? merge.changes.filter((c) => !merge.skipped?.some((s) => s.key === c.key)) : merge.changes;
  if (merge.mode === 'conflict' || merge.text === undefined) return { outcome: 'conflict', merge, changes };
  if (merge.text === current) return { outcome: 'same', merge, changes };
  // confirmed measurements (#362): the alternative may not change one unless it is unlocked (the same guard as an edit)
  const certainty = certaintyCheck(parse(current), parse(merge.text), (o.unlock ?? []).map((u) => parseUnlock(u, !!o.reconfirm)));
  if (certainty.violations.length) return { outcome: 'refused', merge, changes, certainty };
  let out = merge.text;
  if (certainty.unlocked.length) { const d = HouseDocument.parse(out); applyUnlocks(d, certainty); out = d.toString(); }
  return { outcome: 'ready', merge, changes, text: out, certainty };
}

/** The refusal of a `refused` plan, as the command line says it. */
export const adoptionRefusal = (p: AdoptionPlan): string => refusalText(p.certainty!).replace('edit --unlock', 'alt adopt --unlock');

/** The confirmed measurements an adoption takes away with what it removes (walls, rooms, items): allowed, like any
 *  deletion, but said. `count` is of measurements, `list` of the things that had them. */
export interface Removed { count: number; list: { id: string; kind: string; quantities: string[] }[] }
export function removedConfirmed(p: Pick<AdoptionPlan, 'certainty'>): Removed {
  const list = (p.certainty?.deleted ?? []).filter((d) => d.confirmed.length).map((d) => ({ id: d.id, kind: d.kind as string, quantities: d.confirmed }));
  return { count: list.reduce((n, d) => n + d.quantities.length, 0), list };
}
/** As the command line says it. `keptIn`: the alternative that holds the house or building as it was. */
export function removedWords(r: Removed, keptIn: string): string {
  const things = r.list.map((d) => `${d.kind} ${d.id} ${d.quantities.join(' and ')}`).join(', ');
  return `Removes ${r.count} confirmed measurement${r.count === 1 ? '' : 's'}: ${things}. ${r.count === 1 ? 'It stays' : 'They stay'} in ${keptIn}`;
}

/** `stem`, or `stem-2`, `stem-3` ... : the first name nobody has. */
export function freeName(stem: string, taken: (name: string) => boolean): string {
  let name = stem;
  for (let n = 2; taken(name); n++) name = `${stem}-${n}`;
  return name;
}

/** The house as it was before an alternative was taken: itself an alternative, against the house that came out. */
export function originalAlt(current: string, text: string, taken: (name: string) => boolean, now = new Date()): Alternative {
  return { name: freeName(`original-${now.toISOString().slice(0, 10)}`, taken), created: now.toISOString(), base: { revision: revisionOf(text), text }, text: current };
}

/** What is kept when `a` is taken and the house goes from `current` to `text`. For a building's design (#607) it is
 *  that building's present state, as a design `<building>-before-<date>`; else the whole house, original-<date>. */
export function keptAlt(a: Pick<Alternative, 'building'>, current: string, text: string, taken: (name: string) => boolean, now = new Date()): Alternative {
  if (!a.building) return originalAlt(current, text, taken, now);
  const name = freeName(`${stemOf(a.building)}-before-${now.toISOString().slice(0, 10)}`, taken);
  return { name, created: now.toISOString(), building: a.building, restore: true, base: { revision: revisionOf(text), text }, text: current };
}

/** A person's title as an alternative's name, which is also its file's: "Större kök" is storre-kok. */
export function altNameFor(title: string): string {
  const s = title.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/, '');
  return ALT_NAME.test(s) ? s : 'alternative';
}

/** A whole copy of the house as it is, under the name the person gave. */
export function copyAlt(title: string, house: string, taken: (name: string) => boolean, now = new Date()): Alternative {
  const name = freeName(altNameFor(title), taken);
  return { name, ...(name === title ? {} : { title }), created: now.toISOString(), copy: true, base: { revision: revisionOf(house), text: house } };
}

// ---- made and changed by a person (#842) ----------------------------------------------------------------------
// Style versions of one house: made from the house as it is, edited in the editor, copied for a variant, renamed.

/** A new alternative of the house as it is: a change set against it with no change yet. Unlike a whole copy
 *  (copyAlt) it keeps only what is changed in it, so choosing it later leaves what was edited in the house since. */
export function newAlt(title: string, house: string, taken: (name: string) => boolean, now = new Date()): Alternative {
  const name = freeName(altNameFor(title), taken);
  return { name, ...(name === title ? {} : { title }), created: now.toISOString(), base: { revision: revisionOf(house), text: house } };
}

/** The alternative after it was edited: `text` is its own house as edited. Its base is kept, so choosing it still takes
 *  only what differs from that base (a whole copy stays a whole copy). Ops give way to the edited text; it is not
 *  chosen any more, whatever it was before. */
export function editedAlt(a: Alternative, text: string): Alternative {
  const { ops: _o, text: _t, adopted: _a, ...rest } = a;
  return text === a.base.text ? rest : { ...rest, text };
}

/** Another name for it to be shown by; its file keeps its name. */
export function renamedAlt(a: Alternative, title: string): Alternative {
  const t = title.trim().slice(0, 80);
  if (!t) throw new AltError('a name is needed', 'invalid_input');
  const { title: _t, ...rest } = a;
  return t === a.name ? rest : { ...rest, title: t };
}

/** A copy of an alternative under another name, for a variant of it: the same base and changes, not chosen. */
export function duplicateAlt(a: Alternative, title: string, taken: (name: string) => boolean, now = new Date()): Alternative {
  const t = title.trim().slice(0, 80);
  if (!t) throw new AltError('a name is needed', 'invalid_input');
  const { adopted: _a, partial: _p, title: _t, ...rest } = a;
  const name = freeName(ALT_NAME.test(t) ? t : altNameFor(a.building ? `${a.building} ${t}` : t), taken);
  return { ...rest, name, ...(name === t ? {} : { title: t }), created: now.toISOString() };
}

// ---- one list, one behaviour (#855) ----------------------------------------------------------------------------
// An alternative of the whole house, of one building and of the look only are made, shown, edited, compared, chosen and
// copied the same way, here, in the editor and on the command line. What differs is what an edit of it may change.

export type AltKind = 'house' | 'building' | 'look';
export const kindOf = (a: Pick<Alternative, 'building' | 'look'>): AltKind => (a.look ? 'look' : a.building ? 'building' : 'house');

/** A new look-only alternative of the house as it is. `edited`: the house as it should look; throws when it changes more. */
export function newLook(title: string, house: string, taken: (name: string) => boolean, edited = house, now = new Date()): Alternative {
  const base = withIds(house), { changes, outside } = edited === house ? { changes: [], outside: [] } : lookDiff(base, base === house ? edited : withIds(edited));
  if (outside.length) throw new AltError(outsideLookText(outside), 'invalid_input');
  return { ...newAlt(title, base, taken, now), look: changes };
}

/** The house to edit an alternative in: a whole one's own; of one building or a look, the house as it is with it on.
 *  `own` is its own house text. Throws when it cannot be put on the house. */
export function openToEdit(a: Alternative, own: string, house: string): { text: string; left: LookLeft[] } {
  if (kindOf(a) === 'house') return { text: own, left: [] };
  const m = takeOnto(a, own, a.look ? withIds(house) : house);
  if (m.mode === 'conflict' || m.text === undefined) throw new AltError(`the house has changed in the same places: ${m.conflicts.map((c) => c.key).join(', ')}`, 'conflict');
  return { text: m.text, left: m.left ?? [] };
}

/** Says what a change of the shown alternative (`before` became `after`; `shown` is what it was opened as) did that it
 *  cannot keep. Empty for one of the whole house. Made once for a session of editing, as the house and `shown` stay the
 *  same: they are read once. `raw`: `after` as already read (HouseDocument.raw), only looked at. */
export function editCheck(a: Alternative, house: string, shown: string): (before: string, after: string, raw?: unknown) => string[] {
  if (a.look) { const step = lookStep(withIds(house)); return (before, after, raw) => step(before, after, raw).map((o) => `${o.key}: ${o.what}`); }
  const b = a.building;
  if (!b) return () => [];
  const stays = staysIn(shown, b);
  return (_before, after, raw) => (stays(raw ?? parse(after)) ? [] : outsideShown(shown, designText(shown, after, b), [b]));
}
/** The same for one change. */
export const outsideKind = (a: Alternative, house: string, shown: string, before: string, after: string): string[] => editCheck(a, house, shown)(before, after);

/** The alternative after it was edited: `shown` (openToEdit) became `edited`. Throws when it cannot be kept in it. */
export function keepEdited(a: Alternative, own: string, house: string, shown: string, edited: string, left: LookLeft[] = []): Alternative {
  if (a.look) return editedLook(a, withIds(house), edited, left);
  if (!a.building) return editedAlt(a, edited);
  if (edited === shown) return a;
  const text = designText(shown, edited, a.building), { design, outside } = designOf(a, house, text, shown, { own });
  if (outside.length) throw new AltError(`only ${a.building} can be changed in this alternative: ${outside.join(', ')}`, 'invalid_input');
  return design;
}

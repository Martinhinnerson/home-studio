// "Alternatives" in the House tab (#388): other designs of the open house, kept beside it (alternatives-store.ts). Make
// one of the house as it is, look at one in the plan and in 3D, compare it with the house, choose it, delete it. While
// one is shown the house is read only (Editor.showAlternative) and a line over the drawing says so. Choosing is one
// undo step in the open house, which the person then saves; what the house was is kept as an alternative first.
// #842: make a new one, edit one (Editor.editAlternative: the drawing is the alternative, Save writes its file),
// duplicate and rename them. Owners call them styles: a style version of the house is an alternative.
// #855: those of the whole house, of one building and of the look only are in one list and do the same: what differs is
// what an edit may change (core/adopt.ts openToEdit, editCheck, keepEdited).
import { altNameFor, assertAdoptable, duplicateAlt, editCheck, keepEdited, keptAlt, newAlt, newLook, openToEdit, planAdoption, removedConfirmed, renamedAlt } from '../core/adopt.ts';
import { buildingNames } from '../core/designs.ts';
import type { LookLeft } from '../core/look.ts';
import { revisionOf } from '../core/sha256.ts';
import type { House } from '../core/spec.ts';
import { altTitle, allWords, changesInWords, compareWith, givenBy, kindWords, leftWords, type Comparison, type Given } from './alternatives-logic.ts';
import { alternativesOf, type AltEntry, type Alternatives } from './alternatives-store.ts';
import { askChoice, askConfirm, askText } from './ask-dialog.ts';
import { newDesign } from './designs-logic.ts';
import { designsKept, listRead, readDesigns } from './designs-view.ts';
import { HouseDocument } from './document.ts';
import type { Editor } from './editor.ts';
import type { Altered } from './history-diff.ts';
import { lang, t, tn } from './i18n.ts';
import { collapsible } from './panel-layout.ts';
import { QUANTITY } from './panel-history.ts';
import { h } from './panel.ts';
import { altHouseText } from './renovation-logic.ts';
import { refuseShownText } from './shown-mark.ts';

interface Side { raw: any; house: House }
export interface AlternativesHost {
  /** an alternative is about to be drawn: put to rest what is half done */
  ready(): void;
  /** show the House tab */
  house(): void;
  /** go to one difference and mark it; false: it has no place in the drawing */
  point(c: Altered, was: Side, is: Side): boolean;
  redraw(): void;
  /** show the Designs of a building (#688) */
  designs?(building: string): void;
}
let host: AlternativesHost | null = null;

/** The list as last read, and what is open in it. For one opened house (`session`). */
interface State {
  session: number; list: Alternatives | null; reading: boolean; error: string;
  shown: (Given & { file: string }) | null;
  /** the file of the alternative being edited (#842) */
  editing: string | null;
  /** what it was opened as: its own house, the house then, what was drawn, and what could not be (#855) */
  opened: { own: string; house: string; shown: string; left: LookLeft[] } | null;
  compared: { file: string; from: string; result: Comparison | null; error: string } | null;
}
let state: State | null = null;
/** Chosen but not saved yet: its file is marked once the saved house holds it. */
let chosen: { session: number; entry: AltEntry; from: string; write: NonNullable<Alternatives['write']> } | null = null;

const stateOf = (ed: Editor): State => (state?.session === ed.session ? state
  : (state = { session: ed.session, list: null, reading: false, error: '', shown: null, compared: null, editing: null, opened: null }));
const said = (e: unknown) => (e as Error).message || String(e);
const day = (iso: string) => { const d = new Date(iso); return Number.isNaN(+d) ? '' : d.toLocaleString(lang === 'sv' ? 'sv' : [], { dateStyle: 'medium', timeStyle: 'short' }); };

const reads = new WeakMap<State, number>();
async function read(ed: Editor): Promise<void> {
  const s = stateOf(ed), source = ed.source;
  if (!source) return;
  const turn = (reads.get(s) ?? 0) + 1;
  reads.set(s, turn);
  s.reading = true;
  let list: Alternatives | null = null, error = '';
  try { list = await alternativesOf(source); } catch (e) { error = t('Could not read the alternatives: {n}', { n: said(e) }); }
  if (reads.get(s) !== turn || state !== s) return;
  s.reading = false;
  const same = !error && !s.error && !!s.list && JSON.stringify(s.list.entries.map((e) => [e.file, e.raw])) === JSON.stringify(list!.entries.map((e) => [e.file, e.raw]));
  const designs = (l: Alternatives | null) => JSON.stringify(l?.entries.filter((e) => e.alt.building).map((e) => [e.file, e.raw]) ?? []);
  const others = !!s.list && !!list && designs(s.list) !== designs(list);
  if (list) s.list = list;
  s.error = error;
  if (!same) host?.redraw();
  if (others) void readDesigns(ed);      // the Designs of a building show the same files
}

const button = (text: string, act: string, fn: () => unknown, cls = '') => {
  const b = h('button', { type: 'button', 'data-act': act, ...(cls ? { class: cls } : {}) }, text) as HTMLButtonElement;
  b.onclick = () => void fn();
  return b;
};
/** Greyed, saying why, when the alternatives cannot be written here (#830, #842). */
const writes = (b: HTMLButtonElement, why: string | null): HTMLButtonElement => {
  if (why === null) return b;
  b.disabled = true;
  b.title = why;
  return b;
};
const whyNot = (s: State): string | null => (s.list?.write ? null : s.list?.why || t('Open the house’s folder to choose an alternative.'));

// ---- the section ---------------------------------------------------------------------------------------------

/** The House tab's fold; `whole`: all the panel shows, while an alternative is on screen. `designs`: the buildings' own, last in the fold,
 *  which is open from the start while one of them is shown. */
export function alternativesSection(ed: Editor, whole = false, designs: HTMLElement | null = null): HTMLElement {
  const s = stateOf(ed);
  if (whole) {
    if (!s.list && !s.reading) void read(ed);
    return h('section', { class: 'alts', 'data-alternatives': 'shown' }, h('h3', { id: 'alts-heading', tabindex: '-1' }, t('Alternatives')), ...body(ed, s));
  }
  const fold = collapsible(h('details', { class: 'house-more alts', 'data-house-more': 'alternatives' }) as HTMLDetailsElement, 'house:alternatives', !!designs?.querySelector('details[open]'));
  fold.append(h('summary', { id: 'alts-heading' }, t('Alternatives and designs')));      // the id keeps the focus over a redraw
  if (designs) fold.append(designs);
  let filled = false;
  const fill = () => {
    if (filled) return;
    filled = true;
    fold.firstElementChild!.after(...body(ed, stateOf(ed)));
    if (!stateOf(ed).list && !stateOf(ed).reading) void read(ed);
  };
  if (fold.open) fill();
  fold.addEventListener('toggle', () => { if (fold.open) fill(); });
  return fold;
}

/** The command, and what offers an alternative: the section in the House tab, open and in view. */
export function openAlternatives(ed: Editor): void {
  if (!ed.alternative) host?.house();
  const section = document.querySelector<HTMLElement>('#properties .alts');
  const summary = section?.querySelector<HTMLElement>(':scope > summary');
  if (summary && !(section as HTMLDetailsElement).open) summary.click();
  void read(ed);
  (summary ?? section?.querySelector<HTMLElement>(':scope > h3'))?.focus({ preventScroll: true });      // #735
  section?.scrollIntoView({ block: 'start' });
}

function body(ed: Editor, s: State): HTMLElement[] {
  const out: HTMLElement[] = [h('p', { class: 'sub' }, t('Other versions of this house, of one building or of its look only, kept beside it. Looking at one or comparing it changes nothing.'))];
  if (s.error) out.push(h('p', { class: 'err', role: 'alert' }, s.error));
  if (!s.list) return s.error ? out : [...out, h('p', { class: 'sub' }, t('Reading…'))];
  const { entries, broken, write, why } = s.list;
  if (!write) out.push(h('p', { class: 'alt-why' }, why));
  if (!ed.alternative) out.push(h('div', { class: 'actions' }, writes(button(t('New alternative…'), 'new', () => start(ed), 'primary'), whyNot(s)),
    ...(write ? [button(t('Keep the house as an alternative…'), 'create', () => create(ed))] : [])));
  if (broken.length) out.push(h('p', { class: 'err', role: 'alert' }, t('Could not read: {n}', { n: broken.join(', ') })));
  if (!entries.length && write) out.push(h('p', { class: 'sub' }, t('No alternatives yet.')));
  if (entries.length) {
    const list = h('ul', { class: 'alt-list' });
    for (const e of entries) list.append(row(ed, s, e, !!write));
    out.push(list);
  }
  return out;
}

function row(ed: Editor, s: State, e: AltEntry, writable: boolean): HTMLElement {
  const title = altTitle(e.alt), on = !!ed.alternative && s.shown?.file === e.file, compared = s.compared?.file === e.file ? s.compared : null;
  const editing = !!ed.editing && s.editing === e.file, why = whyNot(s);
  const adopted = e.alt.adopted?.at ? t('Chosen {date}', { date: day(e.alt.adopted.at) }) : '';
  const show = button(on ? t('Back to the house') : t('Show'), on ? 'back' : 'show', () => (on ? ed.leaveAlternative() : look(ed, e)), on ? 'on' : '');
  const compare = button(t('Compare'), 'compare', () => toggleCompare(ed, e));
  compare.setAttribute('aria-expanded', String(!!compared));
  const edit = editing ? button(t('Done'), 'done', () => done(ed), 'on') : writes(button(t('Edit'), 'edit', () => editAlt(ed, e)), why);
  const acts = [show, edit, compare, ...(writable ? [button(t('Choose…'), 'choose', () => chooseRow(ed, e))] : [])], b = e.alt.building;
  // what is used now and then waits under More
  const rest = [writes(button(t('Duplicate…'), 'duplicate', () => duplicate(ed, e)), why), writes(button(t('Rename…'), 'rename', () => rename(ed, e)), why),
    ...(b ? [button(t('Open designs'), 'designs', () => host?.designs?.(b))] : []), ...(writable ? [button(t('Delete…'), 'delete', () => remove(ed, e), 'danger')] : [])];
  // each says which one it is for
  for (const x of [...acts, ...rest]) x.setAttribute('aria-label', `${x.textContent} · ${title}`);
  const more = h('details', { class: 'alt-more' }, h('summary', { 'data-act': 'more-acts', 'aria-label': `${t('More')} · ${title}` }, t('More')), h('div', { class: 'actions' }, ...rest));
  const li = h('li', { 'data-alt': e.file, ...(on || editing ? { class: on ? 'shown' : 'editing', 'aria-current': 'true' } : {}) },
    h('strong', {}, title), h('small', {}, [kindWords(e.alt), day(e.alt.created), adopted].filter(Boolean).join(' · ')), h('div', { class: 'actions' }, ...acts, more));
  if (compared) li.append(comparison(ed, e, compared));
  return li;
}

// ---- making and deleting --------------------------------------------------------------------------------------

async function create(ed: Editor): Promise<void> {
  ed.leaveDesigns();      // the house itself is what is kept
  const s = stateOf(ed), write = s.list?.write;
  if (!write || !ed.fileDoc) return;
  const title = await askText(t('Keep the house as an alternative'), t('Name'), '', t('Keep it'));
  if (title === null || state !== s || !ed.fileDoc) return;
  try {
    await write.create(title.slice(0, 80), ed.fileDoc.toString());
    ed.toast(ed.dirty ? t('Kept “{name}”, your unsaved changes included. Go on editing the house as before.', { name: title }) : t('Kept “{name}”. Go on editing the house as before.', { name: title }));
  } catch (e) { ed.toast(t('Could not keep the alternative: {n}', { n: said(e) })); }
  await read(ed);
}

/** Another design of the open house kept as an alternative (#394): asks for its name. False when it was not kept. */
export async function keepDesign(ed: Editor, text: string, suggested: string): Promise<boolean> {
  if (ed.designs) { ed.toast(t('Go back to the present to keep an alternative.'), { label: t('Back to present'), run: () => ed.leaveDesigns() }); return false; }
  const session = ed.session, source = ed.source;
  if (!source) return false;
  try {
    const { write, why } = await alternativesOf(source);
    if (!write) { ed.toast(why); return false; }
    const title = await askText(t('Keep as an alternative'), t('Name'), suggested, t('Keep it'));
    if (title === null || ed.session !== session) return false;
    await write.create(title.slice(0, 80), text);
    ed.toast(t('Kept “{name}” under Alternatives in the House tab. The house is not changed.', { name: title }));
  } catch (e) { ed.toast(t('Could not keep the alternative: {n}', { n: said(e) })); return false; }
  await read(ed);
  return true;
}

/** The house with a look on it (a home style, #978) kept as an alternative of the look only: `edited` is the house text
 *  as the look leaves it. Asks for its name; false when it was not kept. */
export async function keepLook(ed: Editor, edited: string, suggested: string): Promise<boolean> {
  if (ed.designs || ed.editingAlternative || ed.alternative || !ed.fileDoc || !ed.source) return false;
  const session = ed.session, source = ed.source, house = ed.fileDoc.toString();
  try {
    const { write, why } = await alternativesOf(source);
    if (!write) { ed.toast(why); return false; }
    const title = await askText(t('Keep as an alternative'), t('Name'), suggested, t('Keep it'));
    if (title === null || ed.session !== session || ed.fileDoc?.toString() !== house) return false;
    refuseShownText(edited);
    await write.add(newLook(title.slice(0, 80), house, () => false, edited));
    ed.toast(t('Kept “{name}” under Alternatives in the House tab. The house is not changed.', { name: title }));
  } catch (e) { ed.toast(t('Could not keep the alternative: {n}', { n: said(e) })); return false; }
  await read(ed);
  return true;
}

/** Show the House tab (a place in it is to be opened). */
export const showHouseTab = (): void => host?.house();

async function remove(ed: Editor, e: AltEntry): Promise<void> {
  const s = stateOf(ed), write = s.list?.write;
  if (!write) return;
  if (!await askConfirm(t('Delete “{name}”?', { name: altTitle(e.alt) }), t('The alternative is removed for good. The house is not changed.'), t('Delete'), true) || state !== s) return;
  try {
    await write.remove(await fresh(ed, e));
    if (s.shown?.file === e.file && ed.alternative) ed.leaveAlternative();
    if (s.editing === e.file && ed.editing) { ed.leaveEditing(); s.editing = null; }
    if (s.compared?.file === e.file) s.compared = null;
    ed.toast(t('Deleted “{name}”.', { name: altTitle(e.alt) }));
  } catch (x) { ed.toast(t('Could not delete the alternative: {n}', { n: said(x) })); }
  await read(ed);
}

// ---- making your own: new, edit, duplicate, rename (#842) --------------------------------------------------------

/** Back to the house before something that needs it; false, and said, when the alternative being edited has changes
 *  that are not saved. */
function backFirst(ed: Editor): boolean {
  if (!ed.editing) return true;
  if (ed.altDirty) { ed.toast(ed.unsavedWords(), { label: t('Done'), run: () => void done(ed) }); return false; }
  ed.leaveEditing();
  return true;
}

/** What the new one is of (#855): the whole house, the look only, or one building. */
function kindChoice(buildings: string[]): { el: HTMLElement; value: () => { kind: 'house' | 'look' | 'building'; building?: string } } {
  const rows: { kind: 'house' | 'look' | 'building'; building?: string; label: string; note?: string }[] = [
    { kind: 'house', label: t('The whole house') },
    { kind: 'look', label: t('Look only'), note: t('Colours, materials and furniture pieces. It follows the house when walls and ground change.') },
    ...buildings.map((building) => ({ kind: 'building' as const, building, label: t('Only {building}', { building }) }))];
  const radios = rows.map((r, i) => {
    const b = h('input', { type: 'radio', name: 'alt-kind', value: String(i), 'data-alt-kind': r.building ?? r.kind }) as HTMLInputElement;
    b.checked = i === 0;
    return h('label', { class: 'ask-choice' }, b, ' ', r.label, ...(r.note ? [h('small', { class: 'muted' }, r.note)] : []));
  });
  const el = h('fieldset', { class: 'ask-choices' }, h('legend', {}, t('What it may change')), ...radios);
  return { el, value: () => rows[Number(el.querySelector<HTMLInputElement>('input:checked')?.value ?? 0)]! };
}

/** The row's alternative as its file is now: a building's design may just have been changed on the plot (#688). */
async function fresh(ed: Editor, e: AltEntry): Promise<AltEntry> {
  if (!e.alt.building) return e;
  ed.leaveDesigns();
  await designsKept();
  await read(ed);
  return stateOf(ed).list?.entries.find((x) => x.file === e.file) ?? e;
}

/** A new alternative of the house as it is, under the name asked for, and straight on to editing it. */
async function start(ed: Editor): Promise<void> {
  const s = stateOf(ed), write = s.list?.write;
  if (!write || !ed.fileDoc) return void ed.toast(whyNot(s) ?? '');
  const what = kindChoice(buildingNames(ed.fileDoc.raw()));
  const title = await askText(t('New alternative'), t('Name'), '', t('Make it'), undefined, [what.el]);
  if (title === null || state !== s || !ed.fileDoc || !backFirst(ed)) return;
  let made: AltEntry;
  try {
    const house = ed.fileDoc.toString();
    refuseShownText(house);
    const name = title.slice(0, 80), { kind, building } = what.value();
    made = await write.add(kind === 'look' ? newLook(name, house, () => false) : building ? newDesign(house, building, { name: altNameFor(`${building} ${name}`), title: name, kind: 'copy' }) : newAlt(name, house, () => false));
  } catch (e) { return void ed.toast(t('Could not keep the alternative: {n}', { n: said(e) })); }
  await read(ed);
  await editAlt(ed, s.list?.entries.find((x) => x.file === made.file) ?? made);
}

/** Edit the alternative in the drawing: everything works on it, and Save writes its file. */
async function editAlt(ed: Editor, e: AltEntry): Promise<boolean> {
  const s = stateOf(ed);
  if (!s.list?.write) { ed.toast(whyNot(s) ?? ''); return false; }
  if (ed.editing && s.editing === e.file) return true;
  if (ed.altDirty) { ed.toast(ed.unsavedWords(), { label: t('Done'), run: () => void done(ed) }); return false; }
  e = await fresh(ed, e);
  ed.leaveDesigns();
  if (state !== s || !ed.fileDoc) return false;
  let opened: NonNullable<State['opened']>;
  try {
    const { alt } = e, own = altHouseText(alt), house = ed.fileDoc.toString(), { text, left } = openToEdit(alt, own, house);
    opened = { own, house, shown: text, left };
    const outside = alt.look || alt.building ? editCheck(alt, house, text) : null;      // reads the house once
    host?.ready();
    const before = { editing: s.editing, opened: s.opened };
    Object.assign(s, { editing: e.file, opened });      // before the drawing changes: the line over it says what this one takes
    try { ed.editAlternative(altTitle(alt), text, outside ? (before, after, raw) => (outside(before, after, raw).length ? onlyWords(alt) : null) : undefined); } catch (x) { Object.assign(s, before); throw x; }
  } catch (x) { ed.toast(t('This alternative cannot be edited: {n}', { n: said(x) })); return false; }
  host?.redraw();
  ed.toast(t('Editing “{name}”. What you change goes into it, and Save keeps it there. The house is not changed.', { name: altTitle(e.alt) }) + leftNote(opened.left));
  return true;
}
const onlyWords = (a: AltEntry['alt']): string => (a.look ? t('Only colours, materials and furniture pieces can be changed in this alternative. Walls, places and measurements stay the house’s.')
  : t('Only {building} can be changed in this alternative.', { building: a.building! }));
/** What of a look is not on the house, said after something else; '' when all of it is. */
const leftNote = (left: LookLeft[]): string => (left.length ? ` ${t('Could not be shown: {what}.', { what: leftWords(left).join('; ') })}` : '');
const leftList = (left: LookLeft[]): HTMLElement[] => (left.length ? [h('div', { class: 'alt-left' }, h('p', { role: 'status' }, t('These parts of the look could not be applied to the house as it is now. They stay in the alternative:')), h('ul', {}, ...leftWords(left).map((x) => h('li', {}, x))))] : []);

/** Save for the alternative being edited: its file gets the edited house, against the base it had, so choosing it
 *  still takes only what differs. The house file is never written. True when it was saved. */
export async function saveEditing(ed: Editor): Promise<boolean> {
  const s = stateOf(ed), file = s.editing, text = ed.altText, marked = ed.doc?.toString();
  if (!ed.editing || !file || text === null || marked === undefined) return false;
  const name = ed.editing.title;
  if (!s.list) await read(ed);
  const write = s.list?.write, e = s.list?.entries.find((x) => x.file === file);
  if (!write) { ed.toast(whyNot(s) ?? ''); return false; }
  if (!e) { ed.toast(t('“{name}” is no longer among the alternatives, so it was not saved.', { name })); return false; }
  try {
    refuseShownText(text);
    const o = s.opened!, alt = keepEdited(e.alt, o.own, o.house, o.shown, text, o.left);
    const next = await write.put(e, alt);
    if (alt.look) o.left = openToEdit(alt, o.own, o.house).left;
    const i = s.list!.entries.indexOf(e);
    if (i >= 0) s.list!.entries[i] = next;
    ed.altSaved(marked);
    if (alt.building) void readDesigns(ed);
    ed.toast(t('Saved “{name}”. The house is not changed.', { name }));
    host?.redraw();
    return true;
  } catch (x) { ed.toast(t('Could not save “{name}”: {n}', { name, n: said(x) })); return false; }
}

/** Back to the house from editing; unsaved changes are saved or dropped as the person says. */
async function done(ed: Editor): Promise<void> {
  if (!ed.editing) return;
  if (ed.altDirty) {
    const how = await askChoice(t('“{name}” has changes that are not saved', { name: ed.editing.title }), t('Save them in the alternative, or leave them out?'),
      [{ value: 'save', label: t('Save the changes') }, { value: 'drop', label: t('Discard the changes') }], t('Back to the house'));
    if (how === null || !ed.editing) return;
    if (how === 'save' && !await saveEditing(ed)) return;
  }
  ed.leaveEditing();
  stateOf(ed).editing = stateOf(ed).opened = null;
  host?.redraw();
}

/** Run a change of one alternative's file as it is now, say what went wrong, read the list again. */
async function change(ed: Editor, e: AltEntry, run: (write: NonNullable<Alternatives['write']>, now: AltEntry, list: Alternatives) => Promise<void>): Promise<void> {
  const s = stateOf(ed);
  await fresh(ed, e);
  if (!e.alt.building) await read(ed);
  const list = s.list, now = list?.entries.find((x) => x.file === e.file);
  if (!list?.write) return void ed.toast(whyNot(s) ?? '');
  if (!now) return void ed.toast(t('This alternative was changed by something else. Look at it again.'));
  try { await run(list.write, now, list); } catch (x) { ed.toast(t('Could not change the alternative: {n}', { n: said(x) })); }
  await read(ed);
}

async function rename(ed: Editor, e: AltEntry): Promise<void> {
  const title = await askText(t('Rename the alternative'), t('Name'), altTitle(e.alt), t('Rename'));
  if (!title) return;
  await change(ed, e, async (write, now) => {
    const next = await write.put(now, renamedAlt(now.alt, title));
    if (ed.editing && stateOf(ed).editing === e.file) ed.altSaved(ed.editing.saved, altTitle(next.alt));
  });
}

async function duplicate(ed: Editor, e: AltEntry): Promise<void> {
  const title = await askText(t('Duplicate the alternative'), t('Name'), t('{name}, copy', { name: altTitle(e.alt) }).slice(0, 80), t('Duplicate'));
  if (!title) return;
  await change(ed, e, async (write, now, list) => {
    const names = new Set(list.entries.map((x) => x.file.toLowerCase()));
    const made = await write.add(duplicateAlt(now.alt, title, (n) => names.has(n.toLowerCase())));
    ed.toast(t('Made “{name}”.', { name: altTitle(made.alt) }));
  });
}

// ---- the choice in Render (#820) -----------------------------------------------------------------------------

/** The alternatives as last read in the House tab, to choose which one is shown elsewhere (Render); none
 *  while they were not read. `on`: the one on show. */
export function alternativeChoices(ed: Editor): { file: string; title: string; on: boolean }[] {
  const s = stateOf(ed);
  return (s.list?.entries ?? [])
    .map((e) => ({ file: e.file, title: e.alt.building ? `${altTitle(e.alt)} (${e.alt.building})` : altTitle(e.alt), on: !!ed.alternative && s.shown?.file === e.file }));
}

/** Show the alternative kept in `file`, as its Show button does. False when it is not shown. */
export function showAlternativeFile(ed: Editor, file: string): Promise<boolean> {
  const e = stateOf(ed).list?.entries.find((x) => x.file === file);
  return e ? look(ed, e) : Promise.resolve(false);
}

// ---- looking at one ------------------------------------------------------------------------------------------

async function look(ed: Editor, e: AltEntry): Promise<boolean> {
  if (!backFirst(ed)) return false;
  e = await fresh(ed, e);
  ed.leaveDesigns();
  if (!ed.doc) return false;
  const s = stateOf(ed);
  try {
    const given = givenBy(e.alt, ed.doc.toString());
    host?.ready();
    const before = s.shown;
    s.shown = { ...given, file: e.file };
    try { await ed.showAlternative(altTitle(e.alt), given.text); } catch (x) { s.shown = before; throw x; }
    return state === s && !!ed.alternative && s.shown?.file === e.file;
  } catch (x) {
    ed.toast(t('This alternative cannot be shown: {n}', { n: said(x) }));
    return false;
  }
}

/** The alternative on show, by its file; '' for none. */
export const shownFile = (ed: Editor): string => (ed.alternative && state?.session === ed.session ? state.shown?.file ?? '' : '');
/** Show the alternative whose file `is` says, as it was before the page was loaded again (#821). Nothing when it is gone. */
export async function showAgain(ed: Editor, is: (file: string) => boolean): Promise<void> {
  const s = stateOf(ed);
  await read(ed);
  const e = s.list?.entries.find((x) => is(x.file));
  if (e && state === s && s.session === ed.session && !ed.alternative) await look(ed, e);
}

/** "Choose this…" for the alternative on show (#830), where it is looked at: the banner and Live. The button runs the same
 *  choice as the list's. When the alternatives cannot be written it is disabled, and says why. Nothing when none is shown. */
export function chooseShownControls(ed: Editor): HTMLElement[] {
  const s = state?.session === ed.session ? state : null, file = ed.alternative !== null ? s?.shown?.file : undefined;
  if (!s || !file) return [];
  const e = s.list?.entries.find((x) => x.file === file), write = s.list?.write, why = s.list?.why || t('Open the house’s folder to choose an alternative.');
  const b = button(t('Choose this…'), 'choose-shown', () => e && chooseRow(ed, e));
  if (!e || !write) {
    b.disabled = true;
    b.title = why;
    return [b, h('span', { class: 'alt-why', 'data-act': 'choose-why' }, why)];
  }
  return [b];
}

/** "Edit" for the alternative on show (#842): greyed, saying why, when the alternatives cannot be written. */
function editShownControls(ed: Editor): HTMLElement[] {
  const s = state?.session === ed.session ? state : null, file = ed.alternative !== null ? s?.shown?.file : undefined;
  const e = file ? s?.list?.entries.find((x) => x.file === file) : undefined;
  if (!s || !file) return [];
  return [writes(button(t('Edit'), 'edit-shown', () => e && editAlt(ed, e)), whyNot(s) ?? (e ? null : t('This alternative was changed by something else. Look at it again.')))];
}

/** The line over the drawing while an alternative is shown, or edited, with the way back. */
function banner(ed: Editor, place: HTMLElement): void {
  let el: HTMLElement | null = null, said = '';
  const sync = () => {
    const name = ed.alternative, asMade = !!state?.shown?.asMade, editing = ed.editingAlternative;
    const key = editing !== null ? `edit|${editing}` : name === null ? '' : `${name}|${asMade}|${!!state?.list?.write}|${state?.shown?.file ?? ''}`;
    if (key === said) return;
    said = key;
    el?.remove();
    el = null;
    if (editing !== null) {        // #842
      el = h('div', { id: 'alternative-editing', role: 'region', 'aria-labelledby': 'alternative-editing-title' },
        h('div', {}, h('strong', { id: 'alternative-editing-title', role: 'status' }, t('Editing “{name}”', { name: editing })),
          h('p', {}, t('What you change goes into this alternative, and Save keeps it in its file. The house is not changed.') + (state?.opened && ed.editing?.check ? ` ${onlyWords(state.list?.entries.find((x) => x.file === state?.editing)?.alt ?? { } as AltEntry['alt'])}` : ''))),
        h('div', { class: 'draft-acts' }, button(t('Save'), 'save-alt', () => saveEditing(ed)), button(t('Done'), 'done', () => done(ed), 'primary')));
      place.prepend(el);
      return;
    }
    if (name === null) return;
    el = h('div', { id: 'alternative-shown', role: 'region', 'aria-labelledby': 'alternative-shown-title' },
      h('div', {}, h('strong', { id: 'alternative-shown-title', role: 'status' }, t('You are looking at “{name}”', { name })),
        h('p', {}, (asMade ? t('Shown as it was made: it cannot be combined with the house as it is now.') + ' ' : '') + t('The house is not changed. Saving, printing and sharing use the house, and editing waits.') + leftNote(state?.shown?.left ?? []))),
      h('div', { class: 'draft-acts' }, ...editShownControls(ed), ...chooseShownControls(ed), button(t('Back to the house'), 'back', () => ed.leaveAlternative(), 'primary')));
    place.prepend(el);
  };
  ed.on((what) => { if (what === 'status' || what === 'selection') sync(); });
}

/** What uses the house itself waits while an alternative is edited: with nothing unsaved it goes back to the house
 *  first, else it is refused, saying why. Save and Export for other programs take what is on screen. */
const USES_HOUSE = '#file-menu button:not(#menu-save):not(#export-model):not(#menu-history), #menu-renovation, #menu-measure, #menu-walk, #menu-wishes, #undo-list :is(.hl-saving, .hl-versions) button, .ha-publish, .ha-versions, #export-drawing, #new-house';
function guardHouse(ed: Editor): void {
  document.addEventListener('click', (e) => {
    if (!ed.editing || !(e.target as Element | null)?.closest?.(USES_HOUSE)) return;
    if (!ed.altDirty) { ed.leaveEditing(); if (state) state.editing = null; return void ed.toast(t('Back to the house: this uses the house as it is.')); }
    e.preventDefault();
    e.stopImmediatePropagation();
    ed.toast(t('This uses the house. {n}', { n: ed.unsavedWords() }), { label: t('Done'), run: () => void done(ed) });
  }, true);
}

// ---- comparing -----------------------------------------------------------------------------------------------

async function toggleCompare(ed: Editor, e: AltEntry): Promise<void> {
  const s = stateOf(ed);
  if (s.compared?.file !== e.file) e = await fresh(ed, e);
  if (state !== s || !ed.fileDoc) return;
  ed.leaveDesigns();
  if (s.compared?.file === e.file) s.compared = null;
  else {
    const from = ed.fileDoc.toString();      // the house itself, also while an alternative is edited
    try { s.compared = { file: e.file, from, result: compareWith(e.alt, from, givenBy(e.alt, from).text), error: '' }; }
    catch (x) { s.compared = { file: e.file, from, result: null, error: t('This alternative cannot be compared: {n}', { n: said(x) }) }; }
  }
  host?.redraw();
}

const MANY = 40;
function comparison(ed: Editor, e: AltEntry, c: NonNullable<State['compared']>): HTMLElement {
  const box = h('div', { class: 'alt-compare' }), r = c.result;
  if (!r) { box.append(h('p', { class: 'err', role: 'alert' }, c.error)); return box; }
  const given = givenBy(e.alt, c.from);
  if (given.asMade) box.append(conflicts(c.from, given));
  box.append(...leftList(given.left ?? []));
  if (!r.things.length && !r.other.length) { box.append(h('p', {}, t('Nothing differs: this is the house as it is now.'))); return box; }
  const table = (rows: Comparison['rows'], head: string) => h('table', {},
    h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, head), h('th', { scope: 'col' }, t('House now')), h('th', { scope: 'col' }, t('Alternative')))),
    h('tbody', {}, ...rows.map((x) => h('tr', {}, h('th', { scope: 'row' }, x.label), h('td', {}, x.now), h('td', {}, x.then, ...(x.diff ? [h('small', {}, x.diff)] : []))))));
  box.append(table(r.rows, t('In all')));
  if (r.rooms.length) box.append(table(r.rooms, t('Area per room')));
  if (r.sameRooms) box.append(h('p', { class: 'sub' }, r.rooms.length ? tn(r.sameRooms, '{n} other room keeps its area.', '{n} other rooms keep their area.') : t('Every room keeps its area.')));
  if (r.things.length) {
    const list = h('ul', { class: 'alt-things' }), row = (d: Comparison['things'][number]) => h('li', {}, button(d.words, 'point', () => point(ed, e, r, d.change)));
    list.append(...r.things.slice(0, MANY).map(row));
    if (r.things.length > MANY) {
      const more = button(t('Show all {n}', { n: r.things.length }), 'more', () => list.replaceChildren(...r.things.map(row)));
      list.append(h('li', {}, more));
    }
    box.append(h('h4', {}, t('What differs')), h('p', { class: 'sub' }, t('Click one to see it in the alternative. What the alternative lacks is dashed.')), list);
  }
  if (r.other.length) box.append(h('h4', {}, t('Also')), h('ul', {}, ...r.other.map((x) => h('li', {}, x))));
  return box;
}

async function point(ed: Editor, e: AltEntry, r: Comparison, change: Altered): Promise<void> {
  const s = stateOf(ed);
  if (!(ed.alternative && s.shown?.file === e.file) && !await look(ed, e)) return;
  if (host && !host.point(change, r.now, r.then)) ed.toast(t('That has no place of its own in the drawing.'));
}

function conflicts(from: string, given: Given): HTMLElement {
  const words = allWords(changesInWords(from, given.text, given.conflicts));
  return h('div', { class: 'alt-conflict' }, h('p', { role: 'alert' }, t('This alternative and the house have both changed the same things since it was made, so it cannot be combined with the house:')),
    h('ul', {}, ...words.map((x) => h('li', {}, x))));
}

// ---- choosing -----------------------------------------------------------------------------------------------

/** Choose a building's design from the Designs panel (#688). */
export function chooseDesign(ed: Editor, e: AltEntry, list: Alternatives, done: () => void): Promise<void> {
  return choose(ed, e, list, done);
}

/** Choose from the list: the design as its file is now, when it is one. */
const chooseRow = async (ed: Editor, e: AltEntry): Promise<void> => choose(ed, await fresh(ed, e));

/** What choosing would change, named, then the choice. Nothing is written before "Choose it". */
async function choose(ed: Editor, e: AltEntry, given: Alternatives | null = null, done?: () => void): Promise<void> {
  if (!backFirst(ed)) return done?.();
  ed.leaveDesigns();
  const s = stateOf(ed), known = given ?? s.list, write = known?.write, b = e.alt.building;
  if (!write || !ed.doc) return done?.();
  const from = ed.doc.toString(), title = altTitle(e.alt), session = ed.session;
  let own: string, plan: ReturnType<typeof planAdoption>;
  try {
    assertAdoptable(e.alt, revisionOf(from));
    own = altHouseText(e.alt);
    plan = planAdoption(e.alt, own, from);
  } catch (x) { done?.(); return ed.toast(t('This alternative cannot be chosen: {n}', { n: said(x) })); }
  if (plan.outcome === 'same') { done?.(); return ed.toast(t('Nothing differs: this is the house as it is now.') + leftNote(plan.merge.left ?? [])); }

  const cancel = button(t('Cancel'), 'cancel', () => dialog.close());
  const go = button(t('Choose it'), 'choose-ok', () => take(), 'primary');
  const alert = h('p', { role: 'alert' });
  const parts: HTMLElement[] = [];
  let unlock: string[] = [];
  if (plan.outcome === 'conflict') {
    parts.push(conflicts(from, givenBy(e.alt, from)), h('p', {}, t('Nothing was changed. Change those things back in the house, or make a new alternative from it.')));
    go.hidden = true;
  } else {
    const list = allWords(changesInWords(from, plan.merge.text!));
    parts.push(h('p', {}, b ? t('This changes in {building}:', { building: b }) : t('This changes in the house:')), h('ul', { class: 'alt-changes' }, ...(list.length ? list : [t('Only the writing of the file differs')]).map((x) => h('li', {}, x))));
    parts.push(...leftList(plan.merge.left ?? []));
    if (e.alt.copy && e.alt.base.text !== from) parts.push(h('p', {}, t('It is a whole copy of the house from {date}: what you have changed in the house since then goes too.', { date: day(e.alt.created) })));
    const measured = plan.certainty?.violations ?? [];
    if (measured.length) {
      unlock = [...new Set(measured.map((v) => `${v.id}:${v.quantity}`))];
      const box = h('input', { type: 'checkbox', 'data-act': 'unlock' }) as HTMLInputElement;
      go.disabled = true;
      box.onchange = () => { go.disabled = !box.checked; };
      parts.push(h('div', { class: 'alt-measured' }, h('p', {}, t('These measurements are confirmed, and it changes them:')),
        h('ul', {}, ...measured.map((v) => h('li', {}, `${v.id} · ${t(QUANTITY[v.quantity] ?? v.quantity)}: ${v.why === 'changed' ? `${v.from} → ${v.to}` : t('no longer confirmed')}`))),
        h('label', {}, box, t('Change them anyway. They are then no longer confirmed.'))));
    }
    const gone = removedConfirmed(plan);
    if (gone.count) {
      const names = new Set(known!.entries.map((x) => x.file.toLowerCase()));
      const kept = keptAlt(e.alt, from, plan.text!, (n) => names.has(n.toLowerCase())).name;
      parts.push(h('div', { class: 'alt-removed' }, h('p', {}, tn(gone.count, 'Removes {n} confirmed measurement:', 'Removes {n} confirmed measurements:')),
        h('ul', {}, ...gone.list.map((d) => h('li', {}, `${d.id} · ${d.quantities.map((q) => t(QUANTITY[q] ?? q)).join(', ')}`))),
        h('p', {}, tn(gone.count, 'It stays in {name}.', 'They stay in {name}.', { name: kept }))));
    }
    parts.push(h('p', { class: 'sub' }, b ? t('The building as it is now is kept as a design. Undo also takes this back. The house file changes when you save.') : ed.dirty ? t('The house as it is now, your unsaved changes included, is kept as an alternative. Undo also takes this back. The house file changes when you save.')
      : t('The house as it is now is kept as an alternative. Undo also takes this back. The house file changes when you save.')));
  }
  const dialog = h('dialog', { class: 'sheet-dialog ask-dialog alt-dialog', 'aria-labelledby': 'alt-choose-title' },
    h('h3', { id: 'alt-choose-title' }, plan.outcome === 'conflict' ? t('“{name}” cannot be chosen now', { name: title }) : t('Choose “{name}”?', { name: title })),
    h('div', { class: 'alt-parts' }, ...parts), alert, h('div', { class: 'actions' }, cancel, go)) as HTMLDialogElement;
  dialog.onkeydown = (x) => x.stopPropagation();          // the editor's shortcuts stay out
  dialog.onclose = () => { dialog.remove(); done?.(); };
  document.body.append(dialog);
  dialog.showModal();
  (go.hidden || go.disabled ? cancel : go).focus();

  let busy = false;
  async function take(): Promise<void> {
    if (busy) return;
    busy = go.disabled = true;
    alert.textContent = '';
    try {
      if (ed.session !== session || ed.doc?.toString() !== from) throw new Error(t('The house was changed meanwhile. Look at the alternative once more.'));
      // what would stop the last step is found before anything is written
      ed.states.guard(HouseDocument.parse(planAdoption(e.alt, own, from, { unlock }).text ?? from).raw());
      const r = await write!.adopt(e, from, unlock);
      if (ed.session !== session) return dialog.close();
      ed.takeAlternative(r.text, from, b ? t('Chose the design “{name}” of {building}', { name: title, building: b }) : t('Chose the alternative “{name}”', { name: title }));
      chosen = { session, entry: e, from, write: write! };
      s.compared = null;
      dialog.close();
      ed.toast(b ? t('{building} is now “{name}”. Save to keep it; undo takes it back.', { building: b, name: title }) : t('“{name}” is now your house. Save to keep it; undo takes it back.', { name: title }));
      await read(ed);
    } catch (x) {
      alert.textContent = said(x);
      go.disabled = busy = false;
    }
  }
}

/** The alternative's file says it was adopted only when the saved house holds it, as the command line writes it. */
async function markSaved(ed: Editor): Promise<void> {
  const c = chosen;
  if (!c || ed.dirty) return;
  chosen = null;
  if (c.session !== ed.session || !ed.baseText || !ed.history.steps.done.some((step) => step.text === c.from)) return;
  try { await c.write.adopted(c.entry, revisionOf(ed.baseText)); await read(ed); } catch (e) { console.warn('The alternative was not marked as chosen:', e); }
}

export function mountAlternatives(ed: Editor, place: HTMLElement, h: AlternativesHost): void {
  host = h;
  banner(ed, place);
  guardHouse(ed);
  listRead.add((of, list) => { if (of === ed && state?.session === ed.session && state.list) state.list = list; });
  ed.on((what) => {
    if (what === 'status') void markSaved(ed);
    // a comparison is with the house as it was then
    if (what === 'doc' && state?.compared && ed.fileDoc?.toString() !== state.compared.from) state.compared = null;
  });
  // an agent or the command line may have made one meanwhile
  addEventListener('focus', () => { if (ed.doc && document.querySelector('#properties .alts:is(section, [open])')) void read(ed); });
}

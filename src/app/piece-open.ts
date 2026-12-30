// "Edit piece…" for what is selected (#856): from Properties, the canvas menu, the command search, a card of "This
// house" and My furniture. A thing made of parts opens in the piece editor (piece-editor.ts); one that is a finished
// model, in one piece, says so and what can be done with it instead.
import { alike, pieceOf, things, type NoParts, type Piece } from '../core/piece-from-item.ts';
import { HOUSE_MODEL, type ModelSpec } from '../core/model-spec.ts';
import { scaled } from '../core/piece-parts.ts';
import { savePiece, usersOf } from '../core/piece-save.ts';
import { showLength } from '../core/display-units.ts';
import type { Item } from '../core/spec.ts';
import type { LibraryEntry } from '../agent/task-protocol.ts';
import { TYPES } from '../geom/furniture-shapes.ts';
import { openFurnitureAI } from './ai-furniture.ts';
import { aiReady } from './ai-task.ts';
import type { Editor } from './editor.ts';
import { icon } from './icons.ts';
import { msg, t, tn } from './i18n.ts';
import { freeId, hasLibrary, myModels, saveMyModel } from './my-models.ts';
import { undoStep } from './paint-shown.ts';
import { h } from './panel.ts';
import type { PieceTask } from './piece-editor.ts';
import { replaceable, replaceWith, startReplace } from './replace-item.ts';
import { docHouse } from './tool-roof.ts';
import { itemWord } from './words.ts';

const pieceEditorOpen = (): boolean => !!document.querySelector('dialog.piece-editor[open]');
/** The editor's window is a file of its own, fetched when it is opened (docs/performance.md, Opening). */
let opening = 0;
function openPieceEditor(ed: Editor, task: PieceTask): void {
  const mine = ++opening, session = ed.session;
  import('./piece-editor.ts').then((m) => { if (mine === opening && ed.session === session && !pieceEditorOpen()) m.openPieceEditor(ed, task); },
    () => { if (mine === opening) ed.toast(t('The piece editor could not be loaded. Check the connection and try again.')); });
}

export const EDIT_PIECE_WHAT = msg('Select one piece of furniture first');

/** Not furniture, and no parts to speak of: the action is not offered. */
const NOT_FURNITURE = new Set(['tree', 'bush', 'hedge', 'paving', 'water', 'flowerbed', 'stones']);
const LISTS = new Set(['furniture', 'devices', 'outdoor', 'lamps']);

/** The one selected thing "Edit piece…" is for, as it is built; null: not for this selection. */
function chosen(ed: Editor): Item | null {
  if (!ed.doc || ed.alternative || ed.selected.length !== 1) return null;
  const s = ed.selected[0]!, list = String(s.path[s.path.length - 2]);
  if (s.kind !== 'item' || !s.uid || !LISTS.has(list)) return null;
  const raw = ed.doc.findItem(s.uid)?.item;
  if (!raw || raw.kind === 'listening' || raw.mesh === false) return null;
  const house = docHouse(ed), it = house && things(house).find((x) => x.uid === s.uid);
  if (!it) return null;
  const own = String(it.model ?? '').startsWith(HOUSE_MODEL);
  if (own) return it;
  // a lamp has parts only when it is drawn with a piece of the house
  return list === 'lamps' || (!it.model && (NOT_FURNITURE.has(it.type) || (it.type !== 'import' && !Object.hasOwn(TYPES, it.type || 'box')))) ? null : it;
}
export const canEditPiece = (ed: Editor): boolean => !!chosen(ed);

/** The button in Properties; none when it is not for this selection. */
export function pieceButton(ed: Editor): HTMLElement[] {
  if (!canEditPiece(ed)) return [];
  const b = h('button', { type: 'button', 'data-act': 'edit-piece' }, t('Edit piece…')) as HTMLButtonElement;
  b.onclick = () => editPiece(ed);
  return [b];
}

/** The editor the cards of the Furniture tab belong to. */
let cards: Editor | null = null;
export function piecesOf(ed: Editor): void { cards = ed; }
export function editMine(entry: LibraryEntry): void { if (cards) editMyPiece(cards, entry); }
/** A card of "This house" with a pencil, when what it places is made of parts. */
export function withPieceEdit(card: HTMLElement, m: { model: string; name: string }): HTMLElement {
  if (!m.model.startsWith(HOUSE_MODEL)) return card;
  const b = h('button', { type: 'button', class: 'my-edit', title: t('Edit its parts…'), 'aria-label': t('Edit the parts of {name}', { name: m.name }) }, icon('pencil')) as HTMLButtonElement;
  b.onclick = () => { if (cards) editHouseModel(cards, m.model.slice(HOUSE_MODEL.length)); };
  card.classList.add('has-edit');
  card.append(b);
  return card;
}

const nameOf = (it: Item): string => String(it.name || itemWord(String(it.type || 'box')));

export function editPiece(ed: Editor): void {
  const it = chosen(ed), house = docHouse(ed);
  if (!it || !house) return ed.toast(t(EDIT_PIECE_WHAT));
  if (ed.states.isLocked(ed.selected[0]!.path)) return ed.toast(t('Locked. Unlock it to change it.'));
  const opened = pieceOf(house, it, nameOf(it));
  if (opened.ok) return edit(ed, it, opened.piece);
  explain(ed, it, opened.why, () => {
    const simple = pieceOf(house, it, nameOf(it), true);
    if (simple.ok) edit(ed, it, simple.piece, true);
  }, !!opened.simple);
}

function edit(ed: Editor, item: Item, piece: Piece, simple = false): void {
  const house = docHouse(ed)!, same = alike(house, item), text = ed.doc!.toString(), session = ed.session, uid = item.uid;
  // one thing alone, drawn larger or smaller than its piece: opened at the size it has in the house
  const worked = piece.stretch && same.length === 1 ? scaled(piece.spec, piece.stretch) : null, first = worked ?? piece.spec;
  const notes: string[] = [];
  if (simple) notes.push(t('These are simple parts of the same size and colours. It looks plainer than the ready-made model, and nothing changes in the house before you save.'));
  else if (!piece.model) notes.push(t('Saving makes it a piece of its own, with the parts you see here.'));
  if (piece.stretch && !worked) notes.push(t('In the house it is stretched to {size}. The measurements here are the piece\'s own.', { size: piece.stretch.map((v, k) => showLength(v * piece.spec.size[k]!)).join(' × ') }));
  openPieceEditor(ed, {
    spec: first, alike: same.length, notes, loses: piece.loses, painted: piece.painted, keep: keepOf(piece.spec),
    save: (r) => {
      const kept = () => (r.keep ? keepMine(ed, r.spec, piece.spec) : undefined);
      if (piece.model && !r.changed) { void kept(); return null; }
      if (ed.session !== session || ed.doc?.toString() !== text) return t('The house was changed meanwhile. Close this and open the piece again.');
      const all = r.alone ? [item] : same;
      const done = ed.edit((d) => {
        savePiece(d, { first, spec: r.spec, from: r.from, model: piece.model, id: freeId(r.spec.name, Object.keys(d.raw().models ?? {})), item, painted: piece.painted, worked: !!worked, things: all, alone: r.alone && same.length > 1 });
      });
      if (!done) return ed.refusal || t('The change was not applied');
      const sel = ed.selectionFrom({ uid });
      if (sel) ed.select(sel);
      ed.toast(all.length > 1 ? tn(all.length, '{n} piece changed.', '{n} pieces changed.') : t('{name} changed.', { name: nameOf(item) }), undoStep(ed));
      void kept();
      return null;
    },
  });
}

/** The same piece in My furniture, when it is there. */
const mine = (spec: ModelSpec): LibraryEntry | undefined => { const as = JSON.stringify([spec.size, spec.parts, spec.materials]); return myModels().find((e) => JSON.stringify([e.spec.size, e.spec.parts, e.spec.materials]) === as); };
const keepOf = (spec: ModelSpec): PieceTask['keep'] => (!hasLibrary() ? undefined : mine(spec) ? 'known' : 'new');
async function keepMine(ed: Editor, spec: ModelSpec, was: ModelSpec): Promise<void> {
  try { await saveMyModel(spec, mine(was)?.id, 'person'); } catch (e) { ed.toast(t('Could not save it: {why}', { why: (e as Error).message })); }
}

/** A card of "This house": the model itself, for everything drawn with it. */
export function editHouseModel(ed: Editor, id: string): void {
  const house = docHouse(ed), spec = house?.models?.[id];
  if (!house || !spec || ed.lookOnly()) return;
  const users = usersOf(house, id), text = ed.doc!.toString();
  openPieceEditor(ed, {
    spec, alike: users.length, whole: true, notes: [], loses: [], keep: keepOf(spec),
    save: (r) => {
      if (r.changed) {
        if (ed.doc?.toString() !== text) return t('The house was changed meanwhile. Close this and open the piece again.');
        if (!ed.edit((d) => { savePiece(d, { first: spec, spec: r.spec, from: r.from, model: id, id, things: users, alone: false }); })) return ed.refusal || t('The change was not applied');
        ed.toast(t('{name} changed.', { name: r.spec.name }), undoStep(ed));
      }
      if (r.keep) void keepMine(ed, r.spec, spec);
      return null;
    },
  });
}

/** One of My furniture: the houses that have it keep it as it is there. */
export function editMyPiece(ed: Editor, entry: LibraryEntry): void {
  openPieceEditor(ed, {
    spec: entry.spec, alike: 0, notes: [t('This changes the piece in My furniture. Houses where it stands already keep it as it is.')], loses: [],
    save: async (r) => {
      if (!r.changed) return null;
      try { await saveMyModel(r.spec, entry.id, 'person'); return null; } catch (e) { return t('Could not save it: {why}', { why: (e as Error).message }); }
    },
  });
}

const WHY: Record<NoParts, () => string> = {
  kit: () => t('This is a ready-made model in one piece, so it has no parts to change.'),
  library: () => t('This model from the library is in one piece, so it has no parts to change.'),
  file: () => t('This is a model file of your own. It is in one piece here, so it has no parts to change.'),
  import: () => t('This is an imported model file. It is in one piece here, so it has no parts to change.'),
  plant: () => t('This is drawn as it grows, so it has no parts to change.'),
  doors: () => t('The doors of this closet follow sensors, and a piece of your own cannot do that. Remove the sensor doors first if you want to change its parts.'),
  flue: () => t('It goes up to the ceiling, which a piece of your own cannot follow. Set its flue pipe or chimney breast to None first if you want to change its parts.'),
  many: () => t('This has more parts or materials than a piece of your own can have. Make it smaller, or start from a box.'),
  shape: () => t('This is drawn as one shape, so it has no parts to change.'),
  missing: () => t('The description of this piece is missing in the house file, or has a mistake in it.'),
};

/** Why it does not open, and what can be done with it. */
function explain(ed: Editor, it: Item, why: NoParts, simple: () => void, canSimple: boolean): void {
  if (pieceEditorOpen()) return;
  const back = document.activeElement as HTMLElement | null, uid = it.uid;
  const choice = (id: string, label: string, note: string, run: () => void) => {
    const b = h('button', { type: 'button', 'data-piece-way': id }, h('b', {}, label), h('small', {}, note)) as HTMLButtonElement;
    b.onclick = () => { dialog.close(); run(); };
    return b;
  };
  const ways = h('div', { class: 'pe-ways' });
  const dialog = h('dialog', { class: 'sheet-dialog piece-why', 'aria-labelledby': 'piece-why-title' }, h('h3', { id: 'piece-why-title' }, nameOf(it)), h('p', {}, WHY[why]()), ways) as HTMLDialogElement;
  if (canSimple) ways.append(choice('simple', t('Open it as simple parts'), t('The same size and colours, plainer than now. You see it before anything changes.'), simple));
  if (why !== 'import') ways.append(choice('look', t('Change its colours and size'), t('In Properties.'), () => { document.querySelector<HTMLElement>('#panel-tabs [data-tab=properties]')?.click(); }));
  if (replaceable(ed)) {
    ways.append(choice('replace', t('Replace with…'), t('Another piece in its place.'), () => startReplace(ed)));
    if (aiReady()) ways.append(choice('ai', t('Create with AI'), t('Describe the piece you want. It takes this one\'s place and its parts can be changed.'), () => void openFurnitureAI((k) => {
      const sel = ed.selectionFrom({ uid });
      if (!sel) return;
      ed.select(sel);
      startReplace(ed);
      replaceWith(ed, 'box', undefined, k.entry);
    }, undefined, nameOf(it))));
  }
  const close = h('button', { type: 'button', 'data-ask': 'cancel' }, t('Close')) as HTMLButtonElement;
  close.onclick = () => dialog.close();
  dialog.append(h('div', { class: 'actions' }, close));
  dialog.onkeydown = (e) => e.stopPropagation();
  dialog.onclose = () => { dialog.remove(); if (!document.querySelector('dialog[open]')) back?.focus({ preventScroll: true }); };
  document.body.append(dialog);
  dialog.showModal();
}


// "Replace with…" (#724): another piece of furniture in the place of the selected one, or of several of one kind. One
// action for Properties, the canvas menu and the command search: it opens the Furniture tab, and the next piece chosen
// there replaces instead of being placed. The change itself is item.replace (core/ops/item-replace.ts), one per piece
// in one undo step. A piece that no longer fits is reported beside Undo, never refused.
import type { ModelSpec } from '../core/model-spec.ts';
import { HOUSE_MODEL } from '../core/model-spec.ts';
import { showLength } from '../core/display-units.ts';
import { fitFindings } from '../core/inspect/fit.ts';
import { CATALOGUE, PLACE_DEFAULTS } from './catalogue.ts';
import { kitchenThing } from './kitchen-things.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor, Selection } from './editor.ts';
import { layoutWords } from './house-check-words.ts';
import { hintsWhileWorking } from './work-hints.ts';
import { rememberPlaced } from './library.ts';
import { MODEL_NAMES, modelName } from './model-names.ts';
import { putInHouse } from './my-models.ts';
import { keepModel, type PlacedFile } from './own-model-ui.ts';
import { ownExtra, sizeIn } from './own-model.ts';
import { undoStep } from './paint-shown.ts';
import { replaceKind } from './replace-logic.ts';
import { loadSwedish, swedishComing } from './lang/pack.ts';
import { pieceWord, replaceNames, type PieceWord } from './replace-name.ts';
import { docHouse } from './tool-roof.ts';
import { lang, msg, t, tn } from './i18n.ts';

export const REPLACE_WHAT = msg('Select one piece of furniture, or several of the same kind, first');

let active: { ed: Editor; session: number; ids: string[] } | null = null;
let show: (tab: 'furniture' | 'properties') => void = () => {};
/** main.ts: puts the Select tool in the hand and opens that tab. */
export function mountReplace(open: (tab: 'furniture' | 'properties') => void): void { show = open; }

/** The selected pieces when "Replace with…" can be used on them, else null. */
export function replaceable(ed: Editor): Selection[] | null {
  if (!ed.doc || ed.alternative || !ed.selected.length || !replaceKind(ed.raw, ed.selected.map((s) => s.path)) || ed.selected.some((s) => !s.uid)) return null;
  return ed.selected;
}

export function startReplace(ed: Editor): void {
  const sels = replaceable(ed);
  if (!sels) return ed.toast(t(REPLACE_WHAT));
  if (sels.some((s) => ed.states.isLocked(s.path))) return ed.toast(t('Locked. Unlock it to change it.'));
  active = { ed, session: ed.session, ids: sels.map((s) => s.uid!) };
  show('furniture');
  void loadSwedish().catch(() => { /* asked again when a piece is chosen */ });      // names are known in both languages (#728, #910)
}

/** The pieces waiting for another; null, and over, once something else is selected or another house is open. */
export function replacing(ed: Editor): string[] | null {
  if (!active) return null;
  const now = ed.selected.map((s) => s.uid);
  if (active.ed !== ed || active.session !== ed.session || ed.alternative || now.length !== active.ids.length || now.some((id, i) => id !== active!.ids[i])) active = null;
  return active?.ids ?? null;
}
export function endReplace(): void { active = null; }

const nameOf = (item: any): string => String(item?.name ?? (CATALOGUE.find((c) => c.type === item?.type)?.name && t(CATALOGUE.find((c) => c.type === item.type)!.name)) ?? item?.type ?? '');
/** "Sofa 1", or "3 pieces". */
const who = (ed: Editor, ids: string[]): string => (ids.length === 1 ? nameOf(ed.doc!.findItem(ids[0]!)?.item) : tn(ids.length, '{n} piece', '{n} pieces'));

/** The line above the library while it replaces. */
export function replaceBanner(ed: Editor): HTMLElement | null {
  const ids = replacing(ed);
  if (!ids) return null;
  const box = document.createElement('div'), words = document.createElement('span'), cancel = document.createElement('button');
  box.className = 'replace-banner';
  box.setAttribute('role', 'status');
  words.textContent = t('Choose what replaces {what}', { what: who(ed, ids) });
  cancel.type = 'button';
  cancel.textContent = t('Cancel');
  cancel.onclick = () => { endReplace(); show('properties'); };
  box.append(words, cancel);
  return box;
}

/** Escape in the panel or on the drawing leaves the replacing, not the selection. */
export function replaceEscape(ed: Editor): boolean {
  if (!replacing(ed)) return false;
  endReplace();
  show('properties');
  return true;
}

function run(ed: Editor, name: string, word: PieceWord, type: string, fields: (d: Parameters<Parameters<Editor['edit']>[0]>[0]) => Record<string, unknown>, more = ''): boolean {
  const ids = replacing(ed)!, what = who(ed, ids);
  const done = ed.edit((d) => {
    const extra = fields(d);
    // a name that only said what the piece was takes the new piece's word (#728, replace-name.ts)
    const names = replaceNames(d.raw(), ids.map((id) => ({ id, ...d.findItem(id)! })), word, lang);
    applyCommands(d, ids.map((id) => ({ op: 'item.replace', id, type, ...extra, ...(names.has(id) ? { name: names.get(id) } : {}) }) as EditCommand));
  });
  if (!done) return false;                       // refused in words already (a confirmed size); another piece can be chosen
  endReplace();
  show('properties');
  document.dispatchEvent(new Event('studio:picked'));      // the phone's sheet drops: see the new piece
  ed.toast([t('{what} replaced with {name}.', { what, name }) + more, ...misfits(ed, ids)].join(' '), undoStep(ed));
  return true;
}

/** What the new pieces stand in, block or no longer fit beside, in words: the worst, and how many more. */
function misfits(ed: Editor, ids: string[]): string[] {
  if (!hintsWhileWorking()) return [];      // the check runs when asked (#827)
  const house = docHouse(ed);
  if (!house) return [];
  try {
    const list = fitFindings(house, ids, ed.raw);
    if (!list.length) return [];
    const what = layoutWords(ed, list[0]!);
    return [list.length > 1 ? t('Worth a look: {what}, and {n} more.', { what, n: list.length - 1 }) : t('Worth a look: {what}.', { what })];
  } catch (e) { console.warn('the fit could not be checked', e); return []; }
}

/** A card of the library was chosen. False: nothing is being replaced, so place it. */
export function replaceWith(ed: Editor, type: string, extra?: Record<string, unknown>, piece?: { id: string; spec: ModelSpec }): boolean {
  if (!replacing(ed)) return false;
  if (swedishComing(replaceWith, () => { replaceWith(ed, type, extra, piece); })) return true;      // a moment, just after the opening
  // one of the kitchen cabinets, or a model with a usual height: the piece keeps the height the old one stood at
  const unit = kitchenThing(type), { z: _z, ...made } = { ...unit?.extra, ...extra } as Record<string, unknown>;
  const cardName = unit?.name ?? CATALOGUE.find((c) => c.type === type)?.name ?? type;
  const model = typeof extra?.model === 'string' ? extra.model : '', own = model.startsWith(HOUSE_MODEL) ? ed.raw?.models?.[model.slice(HOUSE_MODEL.length)]?.name : null;
  const name = piece?.spec.name ?? (model ? String(own || modelName(model)) : t(cardName));
  const word = !piece && Object.hasOwn(MODEL_NAMES, model) ? pieceWord(MODEL_NAMES[model]!)
    : !piece && !model ? pieceWord(cardName) : { en: String(name), sv: String(name) };
  const like = /\.glb$/i.test(model) ? [...(ed.raw?.floors ?? []).flatMap((f: any) => f?.furniture ?? []), ...(ed.raw?.site?.outdoor ?? [])].find((x: any) => x?.model === model) : null;
  const drawn = like?.keep_materials !== undefined ? { keep_materials: like.keep_materials } : typeof like?.material === 'string' ? { material: like.material } : {};      // as the house already draws that file
  if (run(ed, name, word, unit?.builds ?? type, (d) => (piece ? { model: putInHouse(d, piece.id, piece.spec), size: piece.spec.size } : { ...PLACE_DEFAULTS[type], ...drawn, ...made }))) rememberPlaced(type, extra, piece?.id);
  return true;
}

/** A model file of one's own was picked. False: nothing is being replaced. */
export function replaceWithFile(ed: Editor, file: PlacedFile): boolean {
  if (!replacing(ed)) return false;
  if (swedishComing(replaceWith, () => { replaceWithFile(ed, file); })) return true;
  const size = sizeIn(file.extent, file.unit), extra = ownExtra(file, size);
  if (run(ed, file.name, { en: file.name, sv: file.name }, 'box', () => extra, ' ' + t('Size: {size}.', { size: size.map((v) => showLength(v)).join(' × ') }))) {
    rememberPlaced('box', extra);
    void keepModel(ed, file).catch((e) => ed.toast((e as Error).message));
  }
  return true;
}

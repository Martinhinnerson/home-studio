// A Live Home 3D project (.lhzd, #504) in the editor: File > Open file or a drop reads it here (src/io/livehome.ts), main.ts
// opens the result as an unsaved new house, and a dialog says what came in, what was changed and what was left out.
// Everything from the file is set as text, never as markup.
import { importLiveHome, LIVEHOME_FILE, LIVEHOME_LIMITS, LIVEHOME_REFUSALS, LIVEHOME_TEXT, LiveHomeError, type LiveHome, type ReportLine } from '../io/livehome.ts';
import { FileRefused } from './file-problem.ts';
import { msg, t, tn } from './i18n.ts';
import { h } from './panel.ts';

/** The importer's own texts, for the language check (test/app-i18n.test.ts); test/livehome.test.ts keeps the list whole. */
export const LIVEHOME_WORDS = [
  msg('{n} floor'), msg('{n} floors'), msg('{n} wall'), msg('{n} walls'), msg('{n} door'), msg('{n} doors'), msg('{n} window'), msg('{n} windows'), msg('{n} open passage'), msg('{n} open passages'),
  msg('{n} room'), msg('{n} rooms'), msg('{n} roof'), msg('{n} roofs'), msg('{n} path'), msg('{n} paths'), msg('{n} contour line'), msg('{n} contour lines'), msg('{n} spot height'),
  msg('{n} spot heights'), msg('The drawing was turned {deg}° so that its walls run straight on the plan.'), msg('{n} wall was slightly crooked and was straightened.'),
  msg('{n} walls were slightly crooked and were straightened.'), msg('{n} curved wall was made straight.'), msg('{n} curved walls were made straight.'),
  msg('{n} wall lay on top of another and was joined with it.'), msg('{n} walls lay on top of others and were joined with them.'),
  msg('Every wall reaches the ceiling, even one that was lower in the drawing.'), msg('{n} wall had no usable thickness and got the usual one.'),
  msg('{n} walls had no usable thickness and got the usual one.'), msg('{n} floor had no usable height and got the usual one.'), msg('{n} floors had no usable height and got the usual one.'),
  msg('{n} floor was made lower to fit under the floor above.'), msg('{n} floors were made lower to fit under the floor above.'),
  msg('Every door is a plain door on hinges. Change sliding and double doors by hand.'), msg('{n} door began above the floor and now begins at the floor.'),
  msg('{n} doors began above the floor and now begin at the floor.'), msg('{n} door or window was made smaller to fit its wall.'), msg('{n} doors or windows were made smaller to fit their walls.'),
  msg('{n} window or passage with a special shape became a rectangle.'), msg('{n} windows or passages with a special shape became rectangles.'),
  msg('The outer walls do not close. The thick walls were taken as outer walls on: {names}.'), msg('{n} room had no name and got a number.'), msg('{n} rooms had no name and got numbers.'),
  msg('{n} room lies outside the walls and may be a deck or a balcony: {names}.'), msg('{n} rooms lie outside the walls and may be decks or balconies: {names}.'),
  msg('{n} roof has an outline or slopes that were simplified. Check it.'), msg('{n} roofs have outlines or slopes that were simplified. Check them.'),
  msg('{n} roof slopes one way. Check that it is the right way.'), msg('{n} roofs slope one way. Check that it is the right way.'),
  msg('The overhang of {n} roof could not be read and got the usual size.'), msg('The overhang of {n} roofs could not be read and got the usual size.'),
  msg('{n} wall with missing or impossible numbers'), msg('{n} walls with missing or impossible numbers'), msg('{n} wall only a few centimetres long'), msg('{n} walls only a few centimetres long'),
  msg('{n} door, window or passage that has no place in a wall'), msg('{n} doors, windows or passages that have no place in a wall'), msg('{n} door or window on top of another'),
  msg('{n} doors or windows on top of others'), msg('{n} room with an outline that cannot be used'), msg('{n} rooms with outlines that cannot be used'), msg('{n} roof of a kind that cannot be read'),
  msg('{n} roofs of a kind that cannot be read'), msg('{n} more building: only the one with the most walls was brought in'), msg('{n} more buildings: only the one with the most walls was brought in'),
  msg('{n} floor without walls and rooms'), msg('{n} floors without walls and rooms'), msg('{n} stair, because its steps cannot be read: {names}'),
  msg('{n} stairs, because their steps cannot be read: {names}'), msg('{n} piece of furniture, plant or other object, because its size cannot be read: {names}'),
  msg('{n} pieces of furniture, plants and other objects, because their sizes cannot be read: {names}'), msg('{n} path or contour line that is damaged, crosses another or is far from the house'),
  msg('{n} paths or contour lines that are damaged, cross others or are far from the house'), msg('{n} ground area, such as grass or water'), msg('{n} ground areas, such as grass or water'),
  msg('Colours, materials and the styles of doors and windows'), msg('This is not a Live Home 3D project, or the file is damaged.'), msg('This file is too big to read.'),
  msg('This zip file has no Live Home 3D project in it.'), msg('The project in this file cannot be read.'), msg('There are no walls in this project that can be read.'),
  msg('The house in this file has impossible measurements.'), msg('This project could not be made into a house.'),
];

/** What to do about a refused project (#703). */
const nextStep = (key: keyof typeof LIVEHOME_REFUSALS): string => (key === 'big' || key === 'size' ? t('Save a copy of the drawing with less in it, and open that.')
  : key === 'empty' ? t('Draw the walls in Live Home 3D, save, and pick the new file.') : t('Open the drawing in Live Home 3D, save it again and pick the new file.'));

/** Reads the picked or dropped file. Throws an Error that says in the editor's language why it cannot be opened. */
export async function readForeign(file: File): Promise<LiveHome> {
  try {
    if (file.size > LIVEHOME_LIMITS.maxBytes) throw new LiveHomeError('big');
    return await importLiveHome(new Uint8Array(await file.arrayBuffer()), { name: file.name.replace(LIVEHOME_FILE, ''),
      words: { house: t('House'), basement: t('Basement'), ground: t('Ground floor'), upper: t('Upper floor'), floor: t('Floor {n}'), room: t('Room {n}'), roof: t('Roof {n}'), roofs: t('Roof'),
        path: t('Path {n}'), level: t('Contour line {n}') } });
  } catch (e) {
    if (e instanceof LiveHomeError) throw new FileRefused(file.name, t(LIVEHOME_REFUSALS[e.key]), nextStep(e.key), e.vars.why);
    throw e;
  }
}

const say = (l: ReportLine) => { const [one, many] = LIVEHOME_TEXT[l.key]; return tn(l.n, one, many, l.vars); };

/** What became of the drawing. */
export function foreignReport(made: LiveHome): void {
  const part = (p: ReportLine['part']) => made.report.filter((l) => l.part === p).map(say);
  importReport(t('{name} from Live Home 3D', { name: made.name }), part('in'), part('changed'), part('out'));
}

/** The dialog after another program's file opened as a new house: what came in, what was changed and what was left out. */
export function importReport(title: string, came: string[], changed: string[], out: string[]): void {
  const list = (title: string, lines: string[]) => (lines.length ? [h('h4', {}, title), h('ul', {}, ...lines.map((s) => h('li', {}, s)))] : []);
  const close = h('button', { type: 'button', class: 'primary' }, t('Close'));
  const dialog = h('dialog', { class: 'sheet-dialog ask-dialog import-report', 'aria-labelledby': 'import-report-title' },
    h('h3', { id: 'import-report-title' }, title),
    h('p', {}, t('This is a new house and it is not saved yet. Check the measurements that matter: none of them is confirmed.')),
    h('h4', {}, t('Brought in')), h('p', {}, came.join(', ')),
    ...list(t('Changed on the way'), changed), ...list(t('Left out'), out),
    h('div', { class: 'actions' }, close)) as HTMLDialogElement;
  close.onclick = () => dialog.close();
  dialog.onkeydown = (e) => e.stopPropagation();
  dialog.onkeyup = (e) => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  close.focus({ preventScroll: true });
  dialog.scrollTop = 0;
}

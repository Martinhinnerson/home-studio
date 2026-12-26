// The browser's storage is blocked or does not answer (#714): said in plain words, with what was reported in small
// print, as file-problem.ts does for a file.
import { askCareful } from './ask-dialog.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';

const words = () => t('This browser does not let Home Studio store anything, so changes are not recovered if the page is closed. Save or download the house to keep your work.');

export function storageNote(error: unknown): HTMLElement {
  return h('div', { class: 'storage-problem', role: 'status' }, h('p', {}, words()), h('p', { class: 'detail' }, String(error)));
}

export function showStorageProblem(error: unknown): void {
  void askCareful(t('Unsaved changes cannot be recovered'), [words()], null, String(error));
}

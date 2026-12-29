// What came of another program's file (livehome-open.ts, scan-open.ts). Apart, so that a room scan does not bring the
// Live Home reader along (#910).
import { t } from './i18n.ts';
import { h } from './panel.ts';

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

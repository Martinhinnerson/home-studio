// Exporting the house as one file (#819): who it is for, what stays out of it, and the words for that. Also the words
// for what an opened archive says was left out of it.
import type { LeftKind, LeftOut, SaidKind } from '../io/archive-share.ts';
import type { Source } from './files.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';
import { exportArchive, type Exported, type ExportFor } from './project-export.ts';

/** What one kind is called in a sentence that begins "Left out:". */
export function kindWords(kind: SaidKind): string {
  switch (kind) {
    case 'position': return t('its place on the map');
    case 'neighbours': return t('the neighbouring buildings');
    case 'maps': return t('map and height files');
    case 'links': return t('links to files elsewhere on this computer');
    case 'private': return t('private files');
    case 'history': return t('History');
    case 'notes': return t('notes marked private');
    case 'comments': return t('comments in the house file');
    case 'pictures': return t('what the camera wrote into the pictures');
    case 'other': return t('other files in the folder');
    case 'credentials': return t('passwords and tokens');
    case 'unreadable': return t('files that could not be checked');
  }
}
const list = (words: string[]) => words.join(', ');
export const leftWords = (kinds: readonly LeftKind[]): string => list(kinds.map(kindWords));

/** Names worth showing: which files, not every one. */
function named(kind: SaidKind, left: LeftOut): string {
  const names = left.names(kind).map((p) => p.split(/[\\/]/).pop()!);
  if (!names.length || kind === 'history' || kind === 'position') return '';
  return ` (${names.slice(0, 3).join(', ')}${names.length > 3 ? ' …' : ''})`;
}

/** After an export: what was left out of it or not found; '' when nothing. */
export function exportNote(r: Exported): string {
  return [r.left.said.length ? t('Left out: {what}.', { what: list(r.left.said.map(kindWords)) }) : '',
    r.missing.length ? t('{length} referenced file(s) not found', { length: r.missing.length }) + '.' : '',
    r.unreached ? t('Private files beside the house could not be reached from here.') : ''].filter(Boolean).join(' ');
}

// ---- remembered for each house --------------------------------------------------------------------------------------------

const KEY = 'home-studio:export-for', MOST = 200;
/** What tells this house from others in this browser. */
const houseKey = (source: Source, name: string) => source.project?.id ?? source.kept?.id ?? [source.home?.folder ?? source.dir?.name ?? '', source.name, name].join('|');
function remembered(): Record<string, true> { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { return {}; } }
/** "For someone else" unless this house was last exported for the person themself. */
export const lastFor = (source: Source, name: string): ExportFor => (remembered()[houseKey(source, name)] === true ? 'me' : 'others');
export function rememberFor(source: Source, name: string, who: ExportFor): void {
  const all = remembered(), key = houseKey(source, name);
  delete all[key];
  if (who === 'me') all[key] = true;
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-MOST)))); } catch { /* asked with the default next time */ }
}

// ---- the question --------------------------------------------------------------------------------------------------------

/** Asks who the file is for and shows what stays out, then gives the finished archive. Null when cancelled. */
export function askExport(source: Source, text: string, name: string): Promise<Exported | null> {
  return new Promise((resolve) => {
    const made = new Map<ExportFor, Promise<Exported>>();
    const make = (who: ExportFor) => {
      let one = made.get(who);
      if (!one) made.set(who, one = exportArchive(source, text, { who }));
      return one;
    };
    let who = lastFor(source, name), answer: Exported | null = null;
    const what = h('div', { class: 'pj-left', role: 'status' }), error = h('p', { class: 'pj-error', role: 'alert' });
    const cancel = h('button', { type: 'button' }, t('Cancel'));
    const go = h('button', { type: 'submit', class: 'primary' }, t('Export')) as HTMLButtonElement;
    const choice = (value: ExportFor, label: string, note: string) => {
      const input = h('input', { type: 'radio', name: 'pj-for', value, id: `pj-for-${value}`, 'aria-describedby': `pj-for-${value}-note`, ...(who === value ? { checked: '', autofocus: '' } : {}) }) as HTMLInputElement;
      input.onchange = () => { who = value; void show(); };
      return h('label', { class: 'pj-for' }, input, h('span', {}, h('strong', {}, label), h('small', { id: `pj-for-${value}-note` }, note)));
    };
    async function show(): Promise<void> {
      const of = who;
      error.textContent = '';
      go.disabled = true;
      what.replaceChildren(h('p', { class: 'pj-note' }, t('Looking at what is in it…')));
      try {
        const r = await make(of);
        if (of !== who) return;
        const { said } = r.left;
        what.replaceChildren(h('p', {}, h('strong', {}, said.length ? t('Left out') : t('Nothing is left out.'))),
          ...(said.length ? [h('ul', {}, ...said.map((k) => h('li', {}, kindWords(k) + named(k, r.left))))] : []),
          ...(r.missing.length ? [h('p', { class: 'pj-note' }, t('{length} referenced file(s) not found', { length: r.missing.length }) + `: ${r.missing.slice(0, 5).join(', ')}`)] : []),
          ...(r.unreached ? [h('p', { class: 'pj-note' }, t('Private files beside the house could not be reached from here.'))] : []),
          h('p', { class: 'pj-note' }, of === 'others' ? t('Names, your other notes, the names of Home Assistant devices, and anything printed on a plan picture or in a PDF go along as they are.')
            : t('This file can say where the house is and hold private files. Keep it to yourself.')));
        go.disabled = false;
      } catch (e) {
        if (of !== who) return;
        what.replaceChildren();
        error.textContent = t('Could not export: {n}', { n: (e as Error).message });
      }
    }
    const form = h('form', {}, h('h3', { id: 'pj-export-title' }, t('Export project archive')),
      h('div', { role: 'radiogroup', 'aria-label': t('Who is it for?') },
        choice('others', t('For someone else'), t('Does not say where the house is. Private files stay with you.')),
        choice('me', t('For myself'), t('Everything, to move the house or keep a copy. Passwords and tokens are never exported.'))),
      what, error, h('div', { class: 'pj-acts' }, cancel, go)) as HTMLFormElement;
    const dialog = h('dialog', { class: 'pj-dialog pj-export', 'aria-labelledby': 'pj-export-title' }, form) as HTMLDialogElement;
    form.onsubmit = (event) => {
      event.preventDefault();
      const of = who;
      void make(of).then((r) => { if (!dialog.isConnected || of !== who) return; answer = r; rememberFor(source, name, of); dialog.close(); }, () => {});
    };
    cancel.onclick = () => dialog.close();
    dialog.onkeydown = (event) => event.stopPropagation();
    dialog.onclose = () => { dialog.remove(); resolve(answer); };
    document.body.append(dialog);
    dialog.showModal();
    void show();
  });
}

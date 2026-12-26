// A file that cannot be opened, or a house that cannot be built (#703): said in a dialog that stays until it is
// closed, in the editor's language, with what to do next. A reader's or parser's own words are never the sentence: they
// follow in small print, for whoever is asked for help. The words are pure; only showFileProblem needs a page.
import { ArchiveError } from '../io/archive.ts';
import { askCareful } from './ask-dialog.ts';
import { t } from './i18n.ts';

/** A reader that knows why, and says it in the editor's language. `file`: its name. */
export class FileRefused extends Error {
  constructor(file: string, readonly reason: string, readonly next: string, readonly detail?: string) {
    super(`${file}: ${reason}`);
    this.name = 'FileRefused';
  }
}

/** An error whose message is already a whole sentence in the editor's language, naming what it is about. */
export class Told extends Error {
  constructor(message: string, readonly next = '') {
    super(message);
    this.name = 'Told';
  }
}

export interface FileProblem { text: string[]; detail?: string }

/** `name`: the file or folder, '' when it is not known. */
export function fileProblem(name: string, e: unknown): FileProblem {
  const file = name || (e as { fileName?: string })?.fileName || t('The file');
  if (e instanceof FileRefused) return { text: [e.message, e.next].filter(Boolean), detail: e.detail };
  if (e instanceof Told) return { text: [e.message, e.next].filter(Boolean) };
  const error = e as { name?: string; message?: string };
  const detail = error?.message ?? String(e);
  if (e instanceof ArchiveError) {
    return /newer than this editor reads/.test(detail)
      ? { text: [t('{name} was made by a newer version of Home Studio.', { name: file }), t('Update Home Studio and open it again.')], detail }
      : { text: [t('{name} cannot be read as a project archive. It may be damaged, or be another kind of zip file.', { name: file }), t('Export the project again where it was made, or pick another file.')], detail };
  }
  if (error?.name === 'NotFoundError') return { text: [t('{name}: It has been moved, renamed or deleted.', { name: file }), t('Choose it again where it is now.')], detail };
  if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') return { text: [t('{name}: The browser was not given access to it.', { name: file }), t('Choose it again and allow access.')], detail };
  const folder = /^no \.yaml house file in (.*)$/.exec(detail);
  if (folder) return { text: [t('No house file (.yaml) in {folder}.', { folder: folder[1]! }), t('Pick the folder that holds the house file.')] };
  // normalize's HouseError and the YAML parser's "line 3: …"
  if (error?.name === 'HouseError' || /^line \d+: /.test(detail)) return houseProblem(file, detail);
  return { text: [t('{name} could not be opened.', { name: file }), t('Try again, or pick another file.')], detail };
}

/** A house file that reads but cannot be made into a house. */
export function houseProblem(name: string, error: string): FileProblem {
  const file = name || t('The file');
  const first = /needs at least one floor/.test(error) ? t('{name} has no floor. A house needs at least one.', { name: file })
    : t('{name} has a mistake in it, so the house cannot be built.', { name: file });
  return { text: [first, t('Correct it in a text editor, or open an earlier copy of the file.')], detail: error };
}

const shown = () => document.querySelector<HTMLDialogElement>('dialog[data-file-problem]');
/** The notice gives way to the next file: one dropped while it is up is taken, not swallowed. */
export function dismissFileProblem(): void {
  const d = shown();
  d?.close();
  d?.remove();
}
function show(title: string, p: FileProblem): void {
  if (shown()) return;                             // one is enough: the first says it
  void askCareful(title, p.text, null, p.detail);
  const d = [...document.querySelectorAll<HTMLDialogElement>('dialog[data-ask-dialog]')].at(-1)!;
  d.setAttribute('data-file-problem', '');
  // a file dropped on it must not be the browser's to open in place of the editor
  d.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  d.addEventListener('drop', (e) => { e.preventDefault(); dismissFileProblem(); });
}

/** Stays until Close. A picker the person cancelled says nothing. */
export function showFileProblem(name: string, e: unknown, title = t('The file was not opened')): void {
  if (typeof document === 'undefined' || (e as Error)?.name === 'AbortError') return;
  show(title, fileProblem(name, e));
}

export function showHouseProblem(name: string, error: string): void {
  if (typeof document === 'undefined') return;
  show(t('The house could not be built'), houseProblem(name, error));
}

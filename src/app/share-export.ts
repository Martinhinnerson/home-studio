// The "Share a view..." dialog (File menu, #631): the house as it is now as one read-only .html file, made in the page
// (src/share/). Only the page's code comes from the server (the local app's, or a file of the published site, #645);
// the house never leaves the browser.
import type { House } from '../core/spec.ts';
import type { ReadFile } from '../io/contracts.ts';
import { shareFileName, singleFile, WARN_BYTES } from '../share/files.ts';
import { shareModel, shareReader } from '../share/model.ts';
import { downloadBytes, type Source } from './files.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';
import { wordsFor } from './swedish-file.ts';
import { SHARE_LEFT_OUT } from './share-words.ts';

/** A model of the built-in library, served next to the editor (as the editor's own 3D view reads it). */
async function fetchLibrary(path: string): Promise<Uint8Array> {
  const r = await fetch(new URL(`library/${path.slice('library:'.length)}`, location.href));
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

/** The published site's view page, for a link to a shared file (#645). The local app has none of its own. */
const ONLINE_VIEWER = 'https://martinhinnerson.github.io/home-studio/view.html';
const viewer = (): string => (document.querySelector('meta[name=home-studio-version]') ? new URL('view.html', location.href.split(/[?#]/)[0]).href : ONLINE_VIEWER);

/** The page's code; null when it cannot be had. */
async function runtime(): Promise<string | null> {
  try {
    const r = await fetch('api/share-runtime');
    // a static host does not know what this is: anything but a page is taken for the code
    return r.ok && !(r.headers.get('content-type') ?? '').includes('html') ? await r.text() : null;
  } catch { return null; }
}

export function shareDialog(house: () => House, done: (message: string) => void, source?: Source | null): void {
  let now: House;
  try { now = house(); } catch (e) { done(t('Could not make the view: {n}', { n: (e as Error).message })); return; }
  const name = h('input', { type: 'text', name: 'share-name', value: now.name, maxlength: '80', autofocus: '' }) as HTMLInputElement;
  const alert = h('p', { role: 'alert' });
  const status = h('div', { role: 'status' });
  const cancel = h('button', { type: 'button' }, t('Cancel'));
  const go = h('button', { type: 'submit', class: 'on', disabled: '' }, t('Download')) as HTMLButtonElement;
  const form = h('form', {},
    h('h2', { id: 'share-title' }, t('Share a view')),
    h('p', {}, t('A read-only 3D view in one file, to send to someone who installs nothing. They open it in a web browser.')),
    h('p', {}, t('Made from the house as it is now, unsaved changes included. Nothing is uploaded.')),
    h('label', {}, t('Name shown'), name),
    h('p', { class: 'note' }, t('To send a link instead, put the file on a web host that lets other sites read it. The link is then {link}', { link: `${viewer()}#view=https://example.com/house-view.html` })),
    h('p', { class: 'note' }, t('The names of floors, rooms and saved views are shown.')),
    h('p', { class: 'note' }, t('Never included:')),
    h('ul', { class: 'note left-out' }, ...SHARE_LEFT_OUT.map((w) => h('li', {}, t(w)))),
    status, alert,
    h('div', { class: 'acts' }, cancel, go)) as HTMLFormElement;
  const dialog = h('dialog', { class: 'sheet-dialog drawing-set-dialog share-dialog', 'aria-labelledby': 'share-title' }, form) as HTMLDialogElement;

  let code: string | null = null;
  void runtime().then((js) => {
    code = js;
    if (js) go.disabled = false;
    else alert.textContent = t('The code for the shared page could not be loaded. Reload the editor and try again.');
  });

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!code) return;
    go.disabled = true;
    alert.textContent = '';
    status.replaceChildren(h('p', {}, t('Making the view…')));
    try {
      await wordsFor('sv');      // the page speaks both languages
      const model = await shareModel(house(), { readFile: shareReader(source?.readFile ?? (async (p) => { throw new Error(`cannot read ${p}`); }), fetchLibrary), name: name.value });
      const bytes = new TextEncoder().encode(singleFile(model, code));
      if (!dialog.isConnected) return;       // closed while it was being made: nothing is saved
      const file = shareFileName(model.name);
      downloadBytes(file, bytes, 'text/html');
      const lines = [t('Downloaded {name} ({size} MB)', { name: file, size: (bytes.length / 1024 / 1024).toFixed(1) })];
      if (bytes.length > WARN_BYTES) lines.push(t('It is over 25 MB, too large for most email attachments.'));
      if (model.security) lines.push(t('{n} camera, alarm or lock objects were taken out.', { n: model.security }));
      status.replaceChildren(...lines.map((l) => h('p', {}, l)));
      cancel.textContent = t('Close');
    } catch (e) {
      status.replaceChildren();
      alert.textContent = t('Could not make the view: {n}', { n: (e as Error).message });
    } finally { go.disabled = false; }
  };
  cancel.onclick = () => dialog.close();
  dialog.onkeydown = (event) => event.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

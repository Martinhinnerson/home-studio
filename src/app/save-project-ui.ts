// The "Save as project…" dialog (#398): name, where, what cannot be copied, then the editor moves into the new
// folder. The files are handled by save-project.ts.
import { parse } from 'yaml';
import { viewPhotoFiles } from '../core/view-photo.ts';
import { dependencyPaths } from '../io/project-deps.ts';
import type { Editor } from './editor.ts';
import { dirWriter, openDirectory, type Source } from './files.ts';
import { h } from './panel.ts';
import { NameTaken, WriteFailed, exists, folderName, gatherProject, inAssets, newProjectFiles, relinker, writeNewProject, type Gathered } from './save-project.ts';
import { t } from './i18n.ts';

export interface SaveProjectHost {
  /** The editor now works in the new project. */
  moved(source: Source): void;
  toast(message: string): void;
}

export function saveProjectDialog(ed: Editor, host: SaveProjectHost): void {
  const source = ed.source;
  if (!ed.doc || !source) return host.toast(t('Open a house first.'));
  const name = h('input', { id: 'pj-name', type: 'text', autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
  name.value = folderName(String(ed.raw?.house ?? '')) || t('House');
  const what = h('p', {}), message = h('p', { class: 'pj-error', role: 'alert' }), list = h('ul', { class: 'pj-missing' }), busy = h('p', { class: 'pj-note', role: 'status' });
  const cancel = h('button', { type: 'button' }, t('Cancel')) as HTMLButtonElement;
  const go = h('button', { type: 'submit', class: 'primary' }, t('Choose folder…')) as HTMLButtonElement;
  const privacy = source.archive || source.extra ? h('p', { class: 'pj-note' }, t('Everything that came with the house goes along, also private files and history.'))
    : source.project
    ? h('p', { class: 'pj-note' }, t('Private files and history of this project are not copied.'))
    : h('p', { class: 'pj-note' }, t('Measurements, notes, design alternatives and other private files beside the old house are not copied. To bring them too, use this command instead:'),
      h('code', {}, 'home-studio project migrate'));
  const form = h('form', {}, h('h3', { id: 'pj-title' }, t('Save as project')),
    h('label', { for: 'pj-name' }, t('Name')), name, what, privacy, message, list, busy,
    h('div', { class: 'pj-acts' }, cancel, go)) as HTMLFormElement;
  const dialog = h('dialog', { class: 'pj-dialog', 'aria-labelledby': 'pj-title' }, form) as HTMLDialogElement;

  let working = false, proceed: ((yes: boolean) => void) | null = null, parent: FileSystemDirectoryHandle | undefined;
  const describe = () => { what.textContent = t('A new folder {folder} gets copies of the house, its models and images; the originals are not moved or changed.', { folder: `${folderName(name.value) || '…'}.hstudio` }); };
  name.oninput = () => { describe(); message.textContent = ''; };
  describe();
  const lock = (on: boolean) => { working = on; name.disabled = go.disabled = cancel.disabled = on; busy.textContent = on ? t('Saving…') : ''; };

  /** Say what cannot be copied, and wait for the answer. Nothing has been written yet. */
  function ask(missing: string[]): Promise<boolean> {
    lock(false);
    name.disabled = true;
    message.textContent = t('These files cannot be read, so they would be missing from the project:');
    list.replaceChildren(...missing.map((p) => h('li', {}, p)));
    if (!source!.list) busy.textContent = t('To copy them, cancel and use Open house folder first.');
    go.textContent = t('Continue without them');
    cancel.focus();
    return new Promise((resolve) => { proceed = resolve; });
  }

  async function run(): Promise<void> {
    const wantedName = folderName(name.value);
    if (!wantedName || wantedName !== name.value.trim().replace(/\.hstudio$/i, '')) {
      message.textContent = t('Use a name without / \\ : * ? " < > | that does not start or end with a dot.');
      name.focus();
      return;
    }
    const folder = `${wantedName}.hstudio`;
    message.textContent = '';
    let at: FileSystemDirectoryHandle;
    try {
      // while the click still counts as the person's
      at = await (globalThis as any).showDirectoryPicker({ mode: 'readwrite', ...(parent ? { startIn: parent } : {}) });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') message.textContent = (e as Error).message;
      return;
    }
    parent = at;
    lock(true);
    const taken = () => {
      lock(false);
      go.textContent = t('Choose folder…');
      message.textContent = t('{folder} already exists in {parent}. Choose another name; nothing was written.', { folder, parent: at.name });
      name.focus();
      name.select();
    };
    const session = ed.session;
    try {
      if (await exists(at, folder)) return taken();
      const text = ed.fileDoc!.toString();
      const found = await gatherProject(source!, text);
      if (found.missing.length) {
        if (!await ask(found.missing)) return;
        list.replaceChildren();
        message.textContent = '';
        lock(true);
      }
      const root = await writeNewProject(at, folder, newProjectFiles(wantedName, text, found, source!.archive ? source!.project?.text : undefined));
      const opened = await openDirectory(root);
      if (ed.session !== session) {
        host.toast(t('Saved the project {name}. The house you have open now was not changed.', { name: wantedName }));
      } else {
        await copyLater(ed.fileDoc!.toString(), source!, root, found);
        ed.moveTo(opened.source, opened.text, relinker(found.assets.keys()));
        host.moved(opened.source);
        host.toast(ed.dirty ? t('Saved as project {name}. Newer edits are unsaved.', { name: wantedName }) : t('Saved as project {name}', { name: wantedName }));
      }
      dialog.close();
    } catch (e) {
      if (e instanceof NameTaken) return taken();
      lock(false);
      go.textContent = t('Choose folder…');
      list.replaceChildren();
      message.textContent = !(e instanceof WriteFailed) ? t('Could not save the project: {why}', { why: (e as Error).message })
        : e.left.length ? t('The project could not be written: {why}. Remove these by hand: {list}', { why: e.message, list: e.left.join(', ') })
          : t('The project could not be written: {why}. What had been written was removed; the house is as before.', { why: e.message });
    }
  }

  form.onsubmit = (event) => {
    event.preventDefault();
    if (proceed) { const answer = proceed; proceed = null; answer(true); }
    else if (!working) void run();
  };
  cancel.onclick = () => dialog.close();
  // Esc does not leave a half-written folder's dialog
  dialog.oncancel = (event) => { if (working) event.preventDefault(); };
  dialog.onkeydown = (event) => event.stopPropagation();
  dialog.onclose = () => { proceed?.(false); proceed = null; dialog.remove(); };
  document.body.append(dialog);
  dialog.showModal();
  name.select();
}

/** An image added while the folder was being written is in the old place only: bring it along too. */
async function copyLater(text: string, from: Source, root: FileSystemDirectoryHandle, found: Gathered): Promise<void> {
  let raw: unknown = null;
  try { raw = parse(text); } catch { return; }
  const write = dirWriter(root);
  for (const p of [...dependencyPaths(raw), ...viewPhotoFiles(raw)]) {
    if (found.assets.has(p)) continue;
    try {
      const bytes = await from.readFile(p);
      await write(inAssets(p), bytes);
      found.assets.set(p, bytes);
    } catch { /* it was missing before too: the reference stays as it is */ }
  }
}

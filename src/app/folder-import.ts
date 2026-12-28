// "Open house folder…" where the browser cannot write folders (Safari, Firefox; #398): the folder's files come from
// <input webkitdirectory>, are read on demand and never written. Private files are never read. Save keeps the house in the
// browser (kept.ts).
import { PROJECT_DIRS, cleanPath, isCredentialPath, isPrivateName } from '../io/project-deps.ts';
import { folderWords, type Source } from './files.ts';
import { h } from './panel.ts';
import { readProjectManifest } from './project-manifest.ts';
import { t } from './i18n.ts';
import { Told } from './file-problem.ts';

export const canImportFolder = typeof HTMLInputElement === 'function' && 'webkitdirectory' in HTMLInputElement.prototype;

export interface PickedFile { webkitRelativePath: string; arrayBuffer(): Promise<ArrayBuffer> }

/** The picked folder as a house and a Source that only reads. */
export async function folderSource(picked: ArrayLike<PickedFile>): Promise<{ text: string; source: Source }> {
  let folder = '';
  const all = new Map<string, PickedFile>();
  for (const f of Array.from(picked)) {
    const [top, ...rest] = f.webkitRelativePath.split('/');
    folder = top!;
    const path = rest.join('/');
    if (path && !path.split('/').some((s) => s.startsWith('.'))) all.set(path, f);
  }
  const readText = async (p: string) => new TextDecoder().decode(await all.get(p)!.arrayBuffer());
  const yaml = all.has('project.yaml') ? await readText('project.yaml') : null;
  const info = yaml === null ? null : readProjectManifest(yaml, folder);
  const house = info?.house ?? (all.has('house.yaml') ? 'house.yaml' : [...all.keys()].sort().find((p) => !p.includes('/') && /\.ya?ml$/i.test(p) && !isPrivateName(p)));
  if (!house || !all.has(house)) throw new Told(t('No house file (.yaml) in {folder}.', { folder }), t('Pick the folder that holds the house file.'));

  const prefix = house.slice(0, house.lastIndexOf('/') + 1);
  const files = new Map<string, PickedFile>();
  for (const [path, f] of all) {
    if (!path.startsWith(prefix) || isPrivateName(path) || isCredentialPath(path) || path === 'project.yaml' || path.startsWith('out/')) continue;
    files.set(path.slice(prefix.length), f);
  }
  const name = house.slice(prefix.length);
  const listed = [...files.keys()].filter((p) => !!info || !p.includes('/') || (PROJECT_DIRS as readonly string[]).includes(p.split('/')[0]!));
  return {
    text: await readText(house),
    source: {
      name, label: info?.name ?? `${folder}/${name}`, handle: null, home: { file: name, folder: folderWords(folder), kind: 'browser' }, ...(info ? { project: { ...info, text: yaml! } } : {}),
      readFile: async (path) => {
        const f = files.get(cleanPath(path));
        if (!f) throw new Error(`${path}: not in the folder`);
        return new Uint8Array(await f.arrayBuffer());
      },
      list: async () => listed,
    },
  };
}

/** Say what this browser can do, then let the person pick. Null when cancelled. */
export function importFolder(): Promise<{ text: string; source: Source } | null> {
  return new Promise((resolve, reject) => {
    const cancel = h('button', { type: 'button' }, t('Cancel'));
    const go = h('button', { type: 'button', class: 'primary', autofocus: '' }, t('Choose folder…'));
    const dialog = h('dialog', { class: 'pj-dialog', 'aria-labelledby': 'pj-import-title' },
      h('h3', { id: 'pj-import-title' }, t('Open house folder')),
      h('p', {}, t('This browser can read the folder but not save into it. Save keeps the house in this browser, and the folder is not changed. Private files are not read.')),
      h('div', { class: 'pj-acts' }, cancel, go)) as HTMLDialogElement;
    let picking = false;
    go.onclick = () => {
      const input = document.createElement('input');
      input.type = 'file';
      input.webkitdirectory = true;
      input.onchange = () => { if (input.files?.length) folderSource(input.files).then(resolve, reject); else resolve(null); };
      input.addEventListener('cancel', () => resolve(null));
      picking = true;
      input.click();
      dialog.close();
    };
    cancel.onclick = () => dialog.close();
    dialog.onkeydown = (event) => event.stopPropagation();
    dialog.onclose = () => { dialog.remove(); if (!picking) resolve(null); };
    document.body.append(dialog);
    dialog.showModal();
  });
}

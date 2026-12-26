// Saving a house somewhere else takes its underlay images along (#377). A saved file handle says nothing
// about its folder, so the person picks that folder once; where the images cannot be copied, they are told.
import { isMapImage, parseSource, sourceProblem, underlayPathProblem } from '../core/underlay.ts';
import { safeRelativePath } from '../io/project-deps.ts';
import type { ReadFile } from '../io/contracts.ts';
import { canPickDir, dirReader, dirWriter, type Source } from './files.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';

/** Every floor's underlay image, once each. */
export function underlayImages(raw: any): string[] {
  // an aerial photo fetched each time (map:esri/…, #693) is no file
  const paths = (raw?.floors ?? []).map((f: any) => f?.underlay?.image).filter((p: unknown) => !underlayPathProblem(p) && !isMapImage(p));
  return [...new Set<string>(paths)];
}

/** The PDFs kept beside the house that underlay pictures came from (#477): worth taking along, not needed. */
export function underlayPdfs(raw: any): string[] {
  const all = (raw?.floors ?? []).map((f: any) => f?.underlay?.source).filter((s: unknown) => !sourceProblem(s)).map((s: string) => parseSource(s));
  return [...new Set<string>(all.filter((p: { stored: boolean }) => p.stored).map((p: { file: string }) => p.file))];
}

/** The files beside the house that go with it: its underlay images and its own .glb models (#343). */
export function houseFiles(raw: any): string[] {
  const items = [...(raw?.floors ?? []).flatMap((f: any) => [...(f?.furniture ?? []), ...(f?.devices ?? [])]), ...(raw?.site?.outdoor ?? [])];
  const models = items.map((x: any) => x?.model).filter((m: unknown): m is string => typeof m === 'string' && /\.glb$/i.test(m) && !/^\w+:/.test(m) && safeRelativePath(m));
  return [...new Set([...underlayImages(raw), ...models])];
}

export interface Copied { copied: string[]; failed: { path: string; why: string }[] }

/** Copies the images into `dir`. A file already there with other contents is never overwritten. */
export async function copyImages(paths: string[], read: ReadFile, dir: FileSystemDirectoryHandle): Promise<Copied> {
  const out: Copied = { copied: [], failed: [] }, there = dirReader(dir), write = dirWriter(dir);
  for (const path of paths) {
    let bytes: Uint8Array;
    try { bytes = await read(path); } catch { out.failed.push({ path, why: t('the file cannot be read here') }); continue; }
    try {
      let old: Uint8Array | null = null;
      try { old = await there(path); } catch (e) { if ((e as Error).name !== 'NotFoundError') throw e; }
      if (old && !(old.length === bytes.length && old.every((v, i) => v === bytes[i]))) out.failed.push({ path, why: t('a different file of that name is already there') });
      else {
        if (!old) await write(path, bytes);
        out.copied.push(path);
      }
    } catch (e) { out.failed.push({ path, why: (e as Error).message }); }
  }
  return out;
}

/** The folder of `dir` holds `file` itself (not in a subfolder). */
const holds = async (dir: FileSystemDirectoryHandle, file: FileSystemFileHandle) => (await dir.resolve(file))?.length === 1;

/** After a save from `before`: where the house went to a new place, see that its underlay images go too. */
export async function keepUnderlayImages(ed: Editor, before: Source, outcome: 'written' | 'downloaded'): Promise<void> {
  const source = ed.source, raw = ed.fileDoc?.raw(), images = houseFiles(raw);
  if (!source) return;
  for (const pdf of underlayPdfs(raw)) if (await before.readFile(pdf).then(() => true, () => false)) images.push(pdf);
  const list = images.join(', ');
  if (outcome === 'downloaded') {
    if (images.length) tell(t('The downloaded house file does not include its own files: {list}. Keep them at that path next to the file, or use File > Export project archive, which includes them.', { list }));
    return;
  }
  const handle = source.handle;
  if (!handle || handle === before.handle || (before.handle && await before.handle.isSameEntry(handle))) return;
  const inFolder = !!before.dir && await holds(before.dir, handle);
  if (inFolder && !images.some((p) => before.held?.[p])) return;          // saved beside the images it already has
  // images added from now on must not be written to the folder the house has left
  if (!inFolder) { source.writeFile = undefined; source.dir = undefined; }
  if (!images.length) return;

  const left = t('Not copied. {name} needs {list} in the same folder: copy it there yourself.', { name: source.name, list });
  if (!canPickDir) { tell(left); return; }
  const dialog = tell(t('Saved {name}. Its plan images and models are separate files ({list}). To copy them along, choose the folder you saved {name2} in.', { name: source.name, list, name2: source.name }), t('Not now'));
  const text = dialog.querySelector('p')!, close = dialog.querySelector('button')!;
  const pick = document.createElement('button');
  pick.type = 'button';
  pick.textContent = t('Choose folder and copy');
  close.before(pick);
  let done = false;
  dialog.addEventListener('close', () => { if (!done) tell(left); });
  pick.onclick = async () => {
    try {
      const dir: FileSystemDirectoryHandle = await (globalThis as any).showDirectoryPicker({ mode: 'readwrite' });
      if (!await holds(dir, handle)) { text.textContent = t('{name} is not the folder {name2} was saved in. Choose that folder.', { name: dir.name, name2: source.name }); return; }
      const read = before.readFile, result = await copyImages(images, read, dir);
      done = true;
      pick.remove();
      close.textContent = t('Close');
      text.textContent = result.failed.length
        ? t('Not copied: {n}. Put the right file there yourself, next to {name}.', { n: result.failed.map((f) => `${f.path} (${f.why})`).join(', '), name: source.name })
        : t('Copied {n} next to {name}.', { n: result.copied.join(', '), name: source.name });
      if (result.failed.length || source !== ed.source) return;
      // the house lives in this folder now: read it first, and write new images there
      const here = dirReader(dir), old = source.readFile;
      source.readFile = async (p) => { try { return await here(p); } catch { return old(p); } };
      source.writeFile = dirWriter(dir);
      source.dir = dir;
      for (const p of result.copied) delete source.held?.[p];
    } catch (e) {
      if ((e as Error).name !== 'AbortError') text.textContent = t('Could not copy: {n}', { n: (e as Error).message });
    }
  };
}

function tell(message: string, closeLabel = 'OK'): HTMLDialogElement {
  const dialog = document.createElement('dialog'), p = document.createElement('p'), close = document.createElement('button');
  dialog.className = 'underlay-save';
  dialog.setAttribute('aria-label', t('The house\'s files'));
  p.textContent = message;
  p.setAttribute('role', 'status');
  close.type = 'button';
  close.textContent = closeLabel;
  close.onclick = () => dialog.close();
  dialog.append(p, close);
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

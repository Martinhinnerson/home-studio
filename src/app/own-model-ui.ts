// Dropping a .glb on the drawing, or picking one in the Furniture tab (#343). The file is only checked and served
// from memory until its first placement; Escape leaves the house and its folder as they were.
import { freePath, inMemory, keep, serve } from './house-files.ts';
import { heldMessage } from './underlay-files.ts';
import { HEAVY, MAX_BYTES, readOwnModel, type OwnModel } from './own-model.ts';
import type { Editor } from './editor.ts';
import { mayAddFiles } from './hosted.ts';
import { t } from './i18n.ts';

export interface PlacedFile extends OwnModel { path: string }

const isFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
let picker: ((file: File) => void) | null = null;
/** The Furniture tab's button is only there where main.ts has wired the files up. */
export const canPickModel = (): boolean => !!picker;

export function pickModel(): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.glb,model/gltf-binary';
  input.onchange = () => { const f = input.files?.[0]; if (f) picker?.(f); };
  void mayAddFiles().then((yes) => { if (yes) input.click(); });
}

/** `arm`: the Place tool with this model; `at`: where it was dropped. */
export function ownModels(ed: Editor, view: HTMLElement, arm: (m: PlacedFile, at?: PointerEvent) => void): void {
  let latest = 0;
  const add = async (file: File, at?: PointerEvent) => {
    const source = ed.source, turn = ++latest;
    if (!source || !ed.doc || ed.error) return ed.toast(t('Open a house first.'));
    if (!await mayAddFiles()) return;
    try {
      if (file.size > MAX_BYTES) throw new Error(t('{file} is too big: {size} MB, and at most {max} MB fits.', { file: file.name, size: Math.ceil(file.size / 1048576), max: MAX_BYTES >> 20 }));
      const model = readOwnModel(file.name, new Uint8Array(await file.arrayBuffer()));
      const { path, existing } = await freePath(source, 'models', file.name, 'glb', 'model', model.bytes);
      if (turn !== latest || source !== ed.source) return;       // another file, or another house, meanwhile
      if (!existing) serve(source, path, model.bytes);
      arm({ ...model, path }, at);
      const said = [
        model.textures ? t('Its pictures are not shown, only its colours.') : '',
        model.triangles > HEAVY ? t('It is very detailed ({n} triangles) and may make the drawing slow.', { n: model.triangles }) : '',
      ].filter(Boolean);
      if (said.length) ed.toast(said.join(' '));
    } catch (e) { ed.toast((e as Error).message); }
  };
  picker = (file) => void add(file);

  view.addEventListener('dragover', (e) => {
    if (!isFiles(e)) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = ed.doc && !ed.error ? 'copy' : 'none';
    view.classList.add('file-over');
  });
  view.addEventListener('dragleave', (e) => { if (!view.contains(e.relatedTarget as Node | null)) view.classList.remove('file-over'); });
  view.addEventListener('drop', (e) => {
    view.classList.remove('file-over');
    if (!isFiles(e)) return;
    e.preventDefault();
    const files = [...(e.dataTransfer?.files ?? [])], file = files.find((f) => /\.glb$/i.test(f.name)) ?? files[0];
    if (!file) return;
    if (files.length > 1) ed.toast(t('One model at a time: {file}.', { file: file.name }));
    void add(file, e as unknown as PointerEvent);
  });
  // a file let go beside the drawing would make the browser leave the page, and the house with it
  for (const type of ['dragover', 'drop'] as const) window.addEventListener(type, (e) => {
    if (e.defaultPrevented || !isFiles(e)) return;
    e.preventDefault();
    if (type === 'dragover') e.dataTransfer!.dropEffect = 'none';
  });
}

/** After a placement: the file goes beside the house, once. */
export async function keepModel(ed: Editor, m: PlacedFile): Promise<void> {
  const source = ed.source;
  if (!source || !inMemory(source, m.path) || source.held?.[m.path]) return;
  const stored = await keep(source, m.path, m.bytes, m.fileName);
  if (!stored.written) await ed.drafts.flush();      // says what the draft really has
  ed.toast(stored.written ? t('Model kept as {path}. Save the house to keep its place.', { path: stored.path })
    : heldMessage('model', ed.drafts.keeps(stored.path)));
}

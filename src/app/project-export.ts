// "Export project archive…" (#304, #398): a loose house as before; a project folder keeps its layout, with
// project.yaml, and never its private files, history, built or hidden files. Where the house is stays out unless the
// person asks for it (#411).
import { parse } from 'yaml';
import { packArchive } from '../io/archive.ts';
import { MANIFEST, manifestText, newManifest, privatePrefixes, stripAnyLinks, stripAnyLocation } from '../io/project-format.ts';
import { cleanPath, dependencyPaths, isPrivateName } from '../io/project-deps.ts';
import { buildArchive, dirReader, projectList, type Source } from './files.ts';
import { h } from './panel.ts';
import { folderName } from './save-project.ts';
import { t } from './i18n.ts';

/** May this file (by its path in the project folder) leave in an archive? Asked before the file is read. */
export function exportable(path: string): boolean {
  const low = path.toLowerCase();
  return !isPrivateName(path) && !privatePrefixes('folder').some((p) => low.startsWith(p))
    && !low.startsWith('out/') && !low.split('/').some((s) => s.startsWith('.'));
}

const today = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export interface Exported {
  file: string; bytes: Uint8Array; skipped: string[]; missing: string[];
  hidden: boolean;        // a position was left out
  links?: string[];       // placed buildings' links to their files, left out (#641)
  unreadable: string[];   // YAML that cannot be checked for a position: left out
}

/** Takes placed buildings' links to their files (#641) out of every YAML file of the archive: they are paths on this
 *  computer. Returns the files they named. */
function hideLinks(files: Map<string, Uint8Array>): string[] {
  const links = new Set<string>();
  for (const [path, bytes] of [...files]) {
    if (path === MANIFEST || !/\.ya?ml$/i.test(path)) continue;
    try {
      const s = stripAnyLinks(new TextDecoder().decode(bytes));
      if (!s.links.length) continue;
      s.links.forEach((l) => links.add(l));
      files.set(path, new TextEncoder().encode(s.text));
    } catch { /* unreadable YAML: hidePositions decides */ }
  }
  return [...links];
}

/** Takes the position out of every house text in the archive: the house, its alternatives (which hold whole houses)
 *  and other house files beside it. The neighbours' files they name go too. `prefix`: the house's own folder. */
function hidePositions(files: Map<string, Uint8Array>, house: string, prefix = ''): Pick<Exported, 'hidden' | 'unreadable'> {
  const unreadable: string[] = [], context = new Set<string>();
  let hidden = false;
  for (const [path, bytes] of [...files]) {
    if (path === MANIFEST || !/\.ya?ml$/i.test(path)) continue;
    try {
      const s = stripAnyLocation(new TextDecoder().decode(bytes));
      if (s.contextFile !== undefined) context.add(cleanPath(prefix + s.contextFile).toLowerCase());
      if (!s.removed.length) continue;
      hidden = true;
      files.set(path, new TextEncoder().encode(s.text));
    } catch (e) {
      if (path === house) throw e;
      files.delete(path);
      unreadable.push(path);
    }
  }
  for (const path of [...files.keys()]) if (path !== house && context.has(path.toLowerCase())) files.delete(path);
  return { hidden, unreadable };
}

export async function exportArchive(source: Source, text: string, opts: { position?: boolean; now?: Date } = {}): Promise<Exported> {
  const project = source.project, now = opts.now ?? new Date();
  const shown = { hidden: false, unreadable: [] as string[] };
  if (!project) {
    let found: Pick<Exported, 'hidden' | 'unreadable'> = shown, links: string[] = [];
    const built = await buildArchive(source, text, (files) => { links = hideLinks(files); if (!opts.position) found = hidePositions(files, source.name); });
    return { file: source.name.replace(/\.ya?ml$/i, '') + '.hstudio', ...built, ...found, ...(links.length ? { links } : {}) };
  }

  const enc = new TextEncoder(), prefix = project.house.slice(0, project.house.lastIndexOf('/') + 1);
  const root = project.root ? dirReader(project.root) : null;
  // the folder's own project.yaml; a restored draft without the folder gets a new one with the same id
  const yaml = root ? await root(MANIFEST) : enc.encode(project.text ?? manifestText({ ...newManifest(project.name, now), id: project.id, house: project.house }));
  const files = new Map<string, Uint8Array>([[project.house, enc.encode(text)], [MANIFEST, yaml]]);

  let raw: unknown = null;
  try { raw = parse(text); } catch { /* the house text itself is still archived */ }
  const wanted = new Set(dependencyPaths(raw).map((p) => prefix + p));
  for (const p of Object.keys(source.held ?? {})) wanted.add(prefix + p);
  if (project.root) for (const p of await projectList(project.root, '')) wanted.add(p);
  else for (const p of await source.list?.() ?? []) wanted.add(prefix + p);

  const missing: string[] = [];
  for (const path of wanted) {
    const local = path.startsWith(prefix) ? path.slice(prefix.length) : null;
    if (files.has(path) || !exportable(path) || (local !== null && !exportable(local))) continue;
    try {
      // held images are only in the page; everything else is read where the folder has it
      files.set(path, local !== null && (!root || source.held?.[local]) ? await source.readFile(local) : await root!(path));
    } catch { missing.push(path); }
  }
  const links = hideLinks(files);
  const found = opts.position ? shown : hidePositions(files, project.house, prefix);
  const { bytes, skipped } = await packArchive({ house: project.house, files, project: MANIFEST });
  return { file: `${folderName(project.name) || 'project'}-${today(now)}.hstudio`, bytes, skipped, missing, ...found, ...(links.length ? { links } : {}) };
}

/** What an export left out or did not find, in a few words; '' when nothing. */
export const exportNote = (r: Exported): string => [r.missing.length ? t('{length} referenced file(s) not found', { length: r.missing.length }) : '', r.skipped.length ? t('{length} credential file(s) left out', { length: r.skipped.length }) : '',
  r.unreadable.length ? t('{length} unreadable file(s) left out', { length: r.unreadable.length }) : '', r.hidden ? t('position left out') : '',
  ...(r.links ?? []).map((file) => t('left out: the link to {file} (a path on this computer)', { file }))].filter(Boolean).join('; ');

/** Does the export leave the position out unless asked? */
export const hasPosition = (text: string): boolean => stripAnyLocation(text).removed.length > 0;

/** Before exporting a house that says where it is. Null when cancelled. */
export function askPosition(): Promise<{ position: boolean } | null> {
  return new Promise((resolve) => {
    const include = h('input', { type: 'checkbox', id: 'pj-position' }) as HTMLInputElement;
    const cancel = h('button', { type: 'button' }, t('Cancel'));
    const go = h('button', { type: 'submit', class: 'primary', autofocus: '' }, t('Export'));
    const form = h('form', {}, h('h3', { id: 'pj-export-title' }, t('Export project archive')),
      h('p', {}, t('The house\'s position on the map, its north direction, the survey points and the neighbouring buildings are left out, so the file does not say where the house is.')),
      h('label', { class: 'pj-check' }, include, t('Include the position')),
      h('div', { class: 'pj-acts' }, cancel, go)) as HTMLFormElement;
    const dialog = h('dialog', { class: 'pj-dialog', 'aria-labelledby': 'pj-export-title' }, form) as HTMLDialogElement;
    let answer: { position: boolean } | null = null;
    form.onsubmit = (event) => { event.preventDefault(); answer = { position: include.checked }; dialog.close(); };
    cancel.onclick = () => dialog.close();
    dialog.onkeydown = (event) => event.stopPropagation();
    dialog.onclose = () => { dialog.remove(); resolve(answer); };
    document.body.append(dialog);
    dialog.showModal();
  });
}

// Saving in the browser (#714): where files cannot be written, Save keeps the house here under its own name, with its
// pictures and models, and saving again updates that same house. kept-db.ts stores it, kept-ui.ts shows it.
import { parse } from 'yaml';
import { splitFiles } from './archive-origin.ts';
import { dependencyPaths } from '../io/project-deps.ts';
import { baseHash } from './draft-match.ts';
import type { Source } from './files.ts';
import { houseName, planThumb } from './home-logic.ts';
import { inHomeAssistant } from './hosted.ts';
import { serve, type HeldFiles } from './house-files.ts';
import { PRACTICE_LABEL } from './lesson-steps.ts';
import { kept, type KeptHouse } from './kept-db.ts';
import { viewPhotoFiles } from '../core/view-photo.ts';
import { underlayPdfs } from './underlay-save.ts';

export const canSaveFile = typeof (globalThis as any).showSaveFilePicker === 'function';
/** This browser keeps houses, as Save does here. Home Assistant has its own place for the house. */
export const keepsHouses = !canSaveFile && !inHomeAssistant();
/** Does Save keep this house in the browser? Never one with a file to write back to. */
export const keepsHere = (source: Source): boolean => !source.handle && !inHomeAssistant() && (!!source.kept || !canSaveFile || !!source.archive?.here);

const newId = () => crypto.getRandomValues(new Uint32Array(4)).join('-');

/** Every picture and model the house has here. `missing`: files it names that cannot be read. */
export async function filesOf(source: Source, text: string): Promise<{ files: HeldFiles | undefined; missing: string[] }> {
  let raw: unknown = null;
  try { raw = parse(text); } catch { /* the text itself is still kept */ }
  const named = [...dependencyPaths(raw), ...viewPhotoFiles(raw)];
  const wanted = new Set([...named, ...Object.keys(source.held ?? {}), ...underlayPdfs(raw)]);
  try { for (const p of await source.list?.() ?? []) wanted.add(p); } catch { /* no listing: only the named files */ }
  const files: HeldFiles = {}, missing: string[] = [];
  for (const path of wanted) {
    if (path === source.name) continue;
    try {
      const bytes = await source.readFile(path);
      files[path] = { name: source.held?.[path] ?? path.split('/').pop()!, data: new Blob([bytes as BlobPart]) };
    } catch { if (named.includes(path)) missing.push(path); }
  }
  for (const [path, bytes] of source.extra ?? []) files[path] = { name: path.split('/').pop()!, data: new Blob([bytes as BlobPart]) };      // what came along in its archive (#819)
  return { files: Object.keys(files).length ? files : undefined, missing };
}

/** Keep the house as it is now. Throws KeptConflict for a newer save from another tab, and whatever the browser says
 *  when it stores nothing: only after this returns is the house saved. Returns the named files that are not in it. */
export async function keepHouse(source: Source, text: string, now = Date.now()): Promise<string[]> {
  const id = source.kept?.id ?? newId();
  const { files, missing } = await filesOf(source, text);
  const name = houseName(text) || source.name.replace(/\.ya?ml$/i, '');
  const picture = planThumb(text);
  const { project } = source;
  await kept.write({ id, name, file: source.name, text, saved: now, ...(picture ? { picture } : {}), ...(files ? { files } : {}),
    ...(project ? { project: { id: project.id, name: project.name, house: project.house, ...(project.text ? { text: project.text } : {}) } } : {}) }, source.kept?.seen);
  // the house is the person's own now: not the example it came from, and nothing in it is only in this page
  source.kept = { id, seen: baseHash(text) };
  if (source.label !== PRACTICE_LABEL) source.label = name;      // the lesson knows its house by it
  for (const path of Object.keys(files ?? {})) delete source.held?.[path];
  delete source.example;
  delete source.absent;
  delete source.archive;
  return missing;
}

const bytesOf = async (files: HeldFiles | undefined) => new Map(await Promise.all(Object.entries(files ?? {})
  .map(async ([path, f]) => [path, new Uint8Array(await f.data.arrayBuffer())] as const)));

/** Reads the files that were kept with a house. */
export async function readerOf(files: HeldFiles | undefined): Promise<ReturnType<typeof splitFiles>> {
  return splitFiles(await bytesOf(files));
}

export async function sourceOf(house: KeptHouse): Promise<{ text: string; source: Source }> {
  const source: Source = { name: house.file, label: house.name, handle: null, ...await readerOf(house.files),
    kept: { id: house.id, seen: baseHash(house.text) }, ...(house.project ? { project: house.project } : {}) };
  return { text: house.text, source };
}

/** Null when it is not there, or the browser gives nothing out. */
export async function openKept(id: string): Promise<{ text: string; source: Source } | null> {
  try {
    const house = await kept.get(id);
    return house ? await sourceOf(house) : null;
  } catch { return null; }
}

/** Files another tab's save has and this page lacks, so that combining the two loses no picture. */
export async function adoptFiles(source: Source, house: KeptHouse): Promise<void> {
  for (const [path, bytes] of await bytesOf(house.files)) {
    if (await source.readFile(path).then(() => false, () => true)) serve(source, path, bytes);
  }
}

/** A file name from the house's name. */
export function copyName(name: string): string {
  // eslint-disable-next-line no-control-regex
  return name.replace(/[\u0000-\u001f\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+|\.+$/g, '').slice(0, 80) || 'house';
}

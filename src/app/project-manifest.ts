// The few fields of project.yaml the browser needs to open a project folder (#398). Pure, no I/O. src/io/project.ts
// has the full parser but imports node:fs; swap this for the shared browser-safe one when it exists.

import { parse } from 'yaml';
import { isPrivateName, safeRelativePath } from '../io/project-deps.ts';
import { t } from './i18n.ts';

export interface ProjectInfo { id: string; name: string; house: string }

const FORMAT = 'home-studio-project';
const VERSION = 1;

/** null: not a Home Studio project.yaml (the folder opens as a plain one). Throws with a message for the person when
 *  it is one and cannot be read: broken, incomplete, or written by a newer Home Studio. */
export function readProjectManifest(text: string, folder: string): ProjectInfo | null {
  const bad = (why: string) => new Error(t('{folder}: project.yaml cannot be read: {why}', { folder, why }));
  let v: any;
  try { v = parse(text); } catch (e) {
    if (!text.includes(FORMAT)) return null;
    throw bad((e as Error).message.split('\n')[0]!);
  }
  if (!v || typeof v !== 'object' || v.format !== FORMAT) return null;
  if (!Number.isInteger(v.version) || v.version < 1) throw bad(t('the version is missing or wrong'));
  if (v.version > VERSION) throw new Error(t('{folder} was made with a newer Home Studio (project version {version}). Update Home Studio to open it.', { folder, version: v.version }));
  if (typeof v.id !== 'string' || !v.id.trim()) throw bad(t('the project id is missing'));
  const house = v.house ?? 'house.yaml';
  if (typeof house !== 'string' || !safeRelativePath(house) || !/\.ya?ml$/i.test(house) || isPrivateName(house)) throw bad(t('it names no house file inside the folder'));
  const name = typeof v.name === 'string' && v.name.trim() ? v.name.trim() : folder.replace(/\.hstudio$/i, '');
  return { id: v.id.trim(), name, house };
}

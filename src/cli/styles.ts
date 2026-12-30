// The ready-made home styles of library/styles (#975): read and checked only when a style is asked for, so that
// nothing of them reaches the editor's first visit.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatStyleIssues, missingModels, parseStyle, type HomeStyle, type StyleIssue } from '../core/home-style.ts';
import { libraryModels } from './library.ts';

export const STYLES_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../library/styles');

export interface StyleFile { file: string; style?: HomeStyle; errors: StyleIssue[]; warnings: StyleIssue[] }

/** Every style file of `dir`, parsed and checked: the format, the file's name against its id and every model against library/models. */
export function readStyles(dir = STYLES_DIR, known: ReadonlySet<string> = new Set(libraryModels().map((m) => m.id))): StyleFile[] {
  let names: string[];
  try { names = readdirSync(dir).filter((f) => f.endsWith('.json')).sort(); } catch { return []; }
  return names.map((file) => {
    const r = parseStyle(readFileSync(join(dir, file), 'utf8'));
    if (!r.ok) return { file, errors: r.errors, warnings: [] };
    const errors = missingModels(r.style, known);
    if (`${r.style.id}.json` !== file) errors.push({ path: 'id', message: `id '${r.style.id}' does not match the file name ${file}` });
    return errors.length ? { file, errors, warnings: r.warnings } : { file, style: r.style, errors, warnings: r.warnings };
  });
}

/** The styles that are valid, by id; throws with every problem when a file is not. */
export function loadStyles(dir = STYLES_DIR): HomeStyle[] {
  const files = readStyles(dir);
  const bad = files.filter((f) => f.errors.length);
  if (bad.length) throw new Error(bad.map((f) => `${f.file}:\n${formatStyleIssues(f.errors).replace(/^/gm, '  ')}`).join('\n'));
  return files.map((f) => f.style!);
}

// Where a house's garden journal (#1016, core/garden-journal.ts) is kept: private/garden.yaml in a project folder,
// <house>.garden.yaml beside a loose house (a private sidecar name, PRIVATE_FILE). Never exported, published or served.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { openProject } from './project.ts';

export const journalPath = (house: string): string => openProject(house).paths.garden;

/** The journal's text; empty when there is none yet. */
export function readJournalText(house: string): string {
  const file = journalPath(house);
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
}

/** Written beside and renamed into place, readable by this user only. */
export function writeJournalText(house: string, text: string): string {
  const file = journalPath(house), tmp = `${file}.${process.pid}.tmp`;
  mkdirSync(dirname(file), { recursive: true });
  try { writeFileSync(tmp, text, { mode: 0o600 }); renameSync(tmp, file); } finally { rmSync(tmp, { force: true }); }
  return file;
}

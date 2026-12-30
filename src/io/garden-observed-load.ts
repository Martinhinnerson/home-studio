// The observed-flowering table of library/plants-observed (#1022) from the disk, read and checked only when a garden
// command asks for it. The reading of it is src/core/garden-observed.ts.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkObservedTable, type ObservedTable } from '../core/garden-observed.ts';

export const OBSERVED_FILE = join(dirname(fileURLToPath(import.meta.url)), '../../library/plants-observed/flowering.json');

/** The table; throws with every problem when the file is not sound. */
export function loadObserved(file = OBSERVED_FILE): ObservedTable {
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
  const issues = checkObservedTable(raw);
  if (issues.length) throw new Error(`${file}:\n${issues.map((i) => `${i.path}: ${i.message}`).join('\n')}`);
  return raw as ObservedTable;
}

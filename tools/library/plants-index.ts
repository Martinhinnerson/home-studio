// bun run library:plants: writes library/plants/index.json, every plant of library/plants/*.yaml as one file for the
// editor, which cannot read a folder (#1014). Run it after adding or changing a plant; test/garden-plants-index.test.ts
// fails when the index is not what the YAML files give. `--check` only says whether it is current.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plant } from '../../src/core/garden-plants.ts';
import { loadPlants, PLANTS_DIR } from '../../src/io/garden-plants-load.ts';

export const PLANTS_INDEX = join(PLANTS_DIR, 'index.json');
export const PLANTS_INDEX_FORMAT = 'home-studio-plants/1';

/** The index's text: one plant on each line, sorted by id, so that a changed plant is a changed line. */
export function plantsIndexText(plants: readonly Plant[]): string {
  return `{"format":"${PLANTS_INDEX_FORMAT}","reference_zone":3,"plants":[\n${plants.map((p) => JSON.stringify(p)).join(',\n')}\n]}\n`;
}

if (import.meta.main) {
  const text = plantsIndexText(loadPlants());
  let old = '';
  try { old = readFileSync(PLANTS_INDEX, 'utf8'); } catch { /* not made yet */ }
  if (process.argv.includes('--check')) {
    if (old !== text) { console.error('library/plants/index.json is not current: bun run library:plants'); process.exit(1); }
    console.log('library/plants/index.json is current');
  } else {
    if (old !== text) writeFileSync(PLANTS_INDEX, text);
    console.log(`${PLANTS_INDEX}: ${old === text ? 'unchanged' : 'written'}, ${text.length} bytes`);
  }
}

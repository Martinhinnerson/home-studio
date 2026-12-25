// `home-studio migrate <house.yaml> [--write]` (#368): an older file to the current form; prints it without --write.
import { readFile } from 'node:fs/promises';
import { HouseDocument } from '../core/index.ts';
import { migrateRoofLevel } from '../migrate/roof-level.ts';
import { commitHouse, CommitConflict } from './commit.ts';

/** Returns the exit code: 0 ok, 1 failure, 3 when the file changed meanwhile or another writer holds its lock. */
export async function runMigrate(file: string, write: boolean): Promise<number> {
  try {
    // the roofs from site.roofs (or site.roof) onto the roof level
    const before = await readFile(file);
    const { text, moved } = migrateRoofLevel(before.toString('utf8'));
    if (!moved) { console.log(`${file}: nothing to migrate (already the current form)`); return 0; }
    HouseDocument.parse(text).house();   // it still loads
    const roofs = `${moved} roof${moved === 1 ? '' : 's'}`;
    if (write) { await commitHouse(file, before, text); console.log(`${file}: moved ${roofs} from site to the roof level (floors, kind: roof)`); }
    else { process.stdout.write(text); console.error(`(dry run: --write rewrites ${file}; ${roofs} to the roof level)`); }
    return 0;
  } catch (e) {
    console.error(`migrate: ${e instanceof Error ? e.message : e}`);
    return e instanceof CommitConflict ? 3 : 1;
  }
}

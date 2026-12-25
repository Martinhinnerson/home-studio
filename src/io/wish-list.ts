// Which Home Assistant to-do list holds a served house's wishes (#396). Kept with the Home Assistant settings on this
// computer, never in the house's folder: one file per house (named by a hash of its folder) in <config>/wish-lists,
// readable by this user only.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const fileOf = (config: string, house: string) => join(config, 'wish-lists', createHash('sha256').update(house).digest('hex').slice(0, 24) + '.json');
export const isTodoEntity = (s: unknown): s is string => typeof s === 'string' && /^todo\.[a-z0-9_]+$/.test(s);

export function readWishList(config: string, house: string): string | null {
  try { const v = JSON.parse(readFileSync(fileOf(config, house), 'utf8'))?.list; return isTodoEntity(v) ? v : null; } catch { return null; }
}

/** null forgets the choice. */
export function writeWishList(config: string, house: string, list: string | null): void {
  const file = fileOf(config, house), tmp = `${file}.${process.pid}.tmp`;
  if (!list) return rmSync(file, { force: true });
  mkdirSync(join(config, 'wish-lists'), { recursive: true, mode: 0o700 });
  writeFileSync(tmp, JSON.stringify({ version: 1, list }) + '\n', { mode: 0o600 });
  renameSync(tmp, file);
}

// The identities of the entities a served house links to (#289, src/ha/house-links.ts), so that a rename in Home
// Assistant is recognised later. Kept with the Home Assistant settings, never in the house's folder: one file per house
// (named by a hash of its folder) in <config>/known-entities, readable by this user only. Never the token or a state.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Known, KnownEntity } from '../ha/house-links.ts';

const fileOf = (config: string, house: string) => join(config, 'known-entities', createHash('sha256').update(house).digest('hex').slice(0, 24) + '.json');

export function readKnown(config: string, house: string): Known {
  const out: Known = {}, str = (v: unknown) => (typeof v === 'string' && v ? v : null);
  let v: any;
  try { v = JSON.parse(readFileSync(fileOf(config, house), 'utf8')); } catch { return out; }      // none yet, or broken: learnt again
  for (const [id, k] of Object.entries<any>(v?.entities ?? {})) {
    if (!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(id) || !k || typeof k !== 'object') continue;
    const e: KnownEntity = { id: str(k.id), unique_id: str(k.unique_id), platform: str(k.platform), name: str(k.name) ?? id };
    out[id] = str(k.seen) ? { ...e, seen: k.seen } : e;
  }
  return out;
}

export function writeKnown(config: string, house: string, entities: Known): void {
  const file = fileOf(config, house), tmp = `${file}.${process.pid}.tmp`;
  mkdirSync(join(config, 'known-entities'), { recursive: true, mode: 0o700 });
  writeFileSync(tmp, JSON.stringify({ version: 1, entities }) + '\n', { mode: 0o600 });
  renameSync(tmp, file);
}

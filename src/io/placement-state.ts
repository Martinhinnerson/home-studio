// The placement guide's own state (#367): which HA devices the owner skipped. Private, per project: a project folder
// keeps it in private/placement.json, a loose house beside it as <house>.placement.json (a private sidecar name,
// PRIVATE_FILE). Never exported, packed or served as a file.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { openProject, stemPath } from './project.ts';

export interface PlacementState { version: 1; skipped: string[] }

/** The state file of the project `house` belongs to (a house file or a project folder). */
export function placementStatePath(house: string): string {
  const p = openProject(house);
  return p.paths.private ? join(p.paths.private, 'placement.json') : stemPath(p.housePath) + '.placement.json';
}

export function readPlacementState(house: string): PlacementState {
  const file = placementStatePath(house);
  if (!existsSync(file)) return { version: 1, skipped: [] };
  const v = JSON.parse(readFileSync(file, 'utf8'));
  return { version: 1, skipped: Array.isArray(v?.skipped) ? [...new Set(v.skipped.filter((x: unknown) => typeof x === 'string'))].sort() as string[] : [] };
}

function write(file: string, s: PlacementState) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmp, file);
}

/** Skip (or with `skip` false, bring back) entry ids. Returns the new state. */
export function setSkipped(house: string, ids: string[], skip = true): PlacementState {
  const file = placementStatePath(house), now = new Set(readPlacementState(house).skipped);
  for (const id of ids) if (skip) now.add(id); else now.delete(id);
  const s: PlacementState = { version: 1, skipped: [...now].sort() };
  write(file, s);
  return s;
}

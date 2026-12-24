// The house file changed on disk while it is open here (#473): what differs, and both sides' changes in one text.
// DOM-free, on the design alternatives' merge (core/alternatives.ts): `base` is the file as it was last read or
// written here, `mine` the open house, `disk` the file now. Things are compared whole: a wall, a room, a piece of
// furniture, the garden.
import { diffElements, mergeAlt, type Change } from '../core/alternatives.ts';
import { HouseDocument } from '../core/document.ts';
import { parse } from 'yaml';

export type Combined =
  | { kind: 'ok'; text: string }
  /** The same things were changed in both places: each text keeps everything else and takes one side for those. */
  | { kind: 'conflict'; keys: string[]; mineWins: string; diskWins: string }
  | { kind: 'failed' };

/** Whether the text is a whole house file: a half-written one is not. */
export function readable(text: string): boolean {
  try { return Array.isArray(parse(text)?.floors) && !!HouseDocument.parse(text).house(); } catch { return false; }
}

export const changesOnDisk = (base: string, disk: string): Change[] => { try { return diffElements(parse(base), parse(disk)); } catch { return []; } };

/** `to`'s changes since `base`, but for `not`, put into `into`. */
function without(base: string, to: string, into: string, not: Set<string>): string {
  const only = diffElements(parse(base), parse(to)).map((c) => c.key).filter((k) => !not.has(k));
  if (!only.length) return into;
  const r = mergeAlt(base, to, into, { only });
  if (r.text === undefined) throw new Error('still in conflict');
  return r.text;
}

export function combine(base: string, mine: string, disk: string): Combined {
  try {
    const r = mergeAlt(base, mine, disk);
    if (r.text !== undefined) return readable(r.text) ? { kind: 'ok', text: r.text } : { kind: 'failed' };
    const keys = r.conflicts.map((c) => c.key), not = new Set(keys);
    const mineWins = without(base, disk, mine, not), diskWins = without(base, mine, disk, not);
    return readable(mineWins) && readable(diskWins) ? { kind: 'conflict', keys, mineWins, diskWins } : { kind: 'failed' };
  } catch { return { kind: 'failed' }; }
}

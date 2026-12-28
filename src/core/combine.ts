// Two edits of one house in one text (#473, #811), on the design alternatives' merge: `base` is the text both started
// from. For a file that changed on disk while it is open (src/app/disk-merge.ts) and for the house on this computer and
// Home Assistant's draft (src/cli/ha-draft.ts). Things are compared whole: a wall, a room, a piece of furniture. Pure.
import { parse } from 'yaml';
import { diffElements, mergeAlt, type Change, type Conflict } from './alternatives.ts';
import { HouseDocument } from './document.ts';

/** Whether the text is a whole house file: a half-written one is not. */
export function readable(text: string): boolean {
  try { return Array.isArray(parse(text)?.floors) && !!HouseDocument.parse(text).house(); } catch { return false; }
}

/** What `to` changes against `from`; nothing when either is not YAML. */
export const changesBetween = (from: string, to: string): Change[] => { try { return diffElements(parse(from), parse(to)); } catch { return []; } };

export type Pick = 'mine' | 'theirs';
export type CombineInto =
  | { kind: 'ok'; text: string; /** what both changed and `pick` settled */ settled: { conflict: Conflict; pick: Pick }[] }
  /** Both changed these; nothing is guessed. `alternative` in a conflict is theirs, `current` mine. */
  | { kind: 'conflict'; conflicts: Conflict[] }
  | { kind: 'failed'; why: 'unreadable' | 'result' };

/** Their changes since `base` put into `mine`, whose text, comments and order stay. `pick` settles a thing both changed.
 *  `leave`: things that stay as they are in `mine`, whatever they did to them. */
export function combineInto(base: string, mine: string, theirs: string, pick: (key: string) => Pick | undefined = () => undefined, leave?: ReadonlySet<string>): CombineInto {
  if (![base, mine, theirs].every(readable)) return { kind: 'failed', why: 'unreadable' };
  try {
    const first = mergeAlt(base, theirs, mine), all = first.conflicts.filter((c) => !leave?.has(c.key));
    const only = leave?.size ? first.changes.map((c) => c.key).filter((k) => !leave.has(k)) : undefined;
    if (only && !only.length) return { kind: 'ok', text: mine, settled: [] };
    const r = mergeAlt(base, theirs, mine, { only, settle: (k) => ({ mine: 'current', theirs: 'alternative' } as const)[pick(k)!] });
    if (r.text === undefined) return { kind: 'conflict', conflicts: r.conflicts };
    return readable(r.text) ? { kind: 'ok', text: r.text, settled: all.map((conflict) => ({ conflict, pick: pick(conflict.key)! })) } : { kind: 'failed', why: 'result' };
  } catch { return { kind: 'failed', why: 'result' }; }
}

export type Combined =
  | { kind: 'ok'; text: string }
  /** The same things were changed in both places: each text keeps everything else and takes one side for those. */
  | { kind: 'conflict'; keys: string[]; mineWins: string; diskWins: string }
  | { kind: 'failed' };

export function combine(base: string, mine: string, disk: string): Combined {
  try {
    const r = mergeAlt(base, mine, disk);
    if (r.text !== undefined) return readable(r.text) ? { kind: 'ok', text: r.text } : { kind: 'failed' };
    // the other's changes put into each text, but for what both changed
    const settle = () => 'current' as const;
    const mineWins = mergeAlt(base, disk, mine, { settle }).text!, diskWins = mergeAlt(base, mine, disk, { settle }).text!;
    return readable(mineWins) && readable(diskWins) ? { kind: 'conflict', keys: r.conflicts.map((c) => c.key), mineWins, diskWins } : { kind: 'failed' };
  } catch { return { kind: 'failed' }; }
}

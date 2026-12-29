// Ask the command layer what a batch would do, on a scratch copy of the house text: the tools'
// previews (joins, moved walls, spans) and their errors come from the same code that commits.
import { HouseDocument } from './document.ts';
import { applyCommands, CommandError, type CommandHooks, type EditCommand } from './commands.ts';

export type DryRun =
  | { ok: true; changes: Record<string, any>[]; doc: HouseDocument }
  | { ok: false; message: string; field?: string };

let last: { text: string; key: string; result: DryRun } | null = null;

/** Apply cmds to a copy of the house: of the editor's document (a copy of what it holds parsed, several times
 *  quicker than reading a large file's text again, #824), or of a text. The last answer is kept, so asking again on
 *  every pointer move is cheap. */
export function dryRun(house: string | HouseDocument, cmds: readonly EditCommand[], maxOps?: number, say?: CommandHooks['say']): DryRun {
  const key = JSON.stringify([cmds, typeof house !== 'string' && house.free]), text = typeof house === 'string' ? house : house.toString();
  if (last && last.text === text && last.key === key) return last.result;
  let result: DryRun;
  try {
    const doc = typeof house === 'string' ? HouseDocument.parse(text) : house.clone();
    result = { ok: true, changes: applyCommands(doc, cmds, false, { maxOps, say }), doc };
  } catch (e) {
    result = e instanceof CommandError ? { ok: false, message: e.message, field: e.field } : { ok: false, message: (e as Error).message };
  }
  last = { text, key, result };
  return result;
}

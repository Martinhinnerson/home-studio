import { HouseDocument, loadHouse, validate, problemText } from '../core/index.ts';
import { itemPlace, moveItem, turnItem } from './edits.ts';

export type EditCommand = { id: string; as?: string } & (
  { op: 'move'; at: [number, number] } | { op: 'turn'; deg: number }
);

export class CommandError extends Error {
  constructor(readonly index: number, readonly target: string, message: string, readonly field?: string) {
    super(message);
  }
}

function parseCommand(value: unknown, index: number): EditCommand {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CommandError(index, '', 'expected command object');
  const c = value as Record<string, unknown>;
  if (typeof c.id !== 'string' || !c.id.trim()) throw new CommandError(index, '', 'expected an item ID', 'id');
  if (c.op !== 'move' && c.op !== 'turn') throw new CommandError(index, c.id, 'use move or turn', 'op');
  const fields = ['id','op','as', c.op === 'move' ? 'at' : 'deg'];
  for (const key of Object.keys(c)) if (!fields.includes(key)) throw new CommandError(index, c.id, 'unknown field', key);
  if (c.as !== undefined && (typeof c.as !== 'string' || !/^[a-zA-Z][\w-]{0,40}$/.test(c.as))) {
    throw new CommandError(index, c.id, 'expected a short alias starting with a letter', 'as');
  }
  if (c.op === 'move' && (!Array.isArray(c.at) || c.at.length !== 2 || !c.at.every(Number.isFinite))) {
    throw new CommandError(index, c.id, 'provide two finite coordinates in metres', 'at');
  }
  if (c.op === 'turn' && !Number.isFinite(c.deg)) throw new CommandError(index, c.id, 'expected finite degrees', 'deg');
  return c as EditCommand;
}

// Caller owns the transaction. Use inside Editor.edit or on a temporary document.
export function applyCommands(doc: HouseDocument, batch: readonly EditCommand[], requireExplicit = false) {
  if (!Array.isArray(batch) || !batch.length || batch.length > 100) {
    throw new CommandError(-1, '', 'expected an array of 1 to 100 operations');
  }
  const commands = batch.map(parseCommand);
  const aliases = new Map<string,string>();
  const touched = new Map<string, { before: any; after: any }>();
  commands.forEach((c, i) => {
    const id = aliases.get(c.id) ?? c.id;
    const hit = doc.findItem(id);
    if (!hit) throw new CommandError(i, id, 'unknown item. Inspect the current revision for IDs', 'id');
    if (requireExplicit && String(hit.item.id ?? '') !== id) {
      throw new CommandError(i, id, 'derived ID requires --expect from inspect', 'id');
    }
    if (c.as) {
      const alias = '@' + c.as;
      if (aliases.has(alias) || doc.findItem(alias)) throw new CommandError(i, id, 'alias already in use', 'as');
      aliases.set(alias, id);
    }
    try {
      if (c.op === 'move') moveItem(doc, id, c.at);
      else {
        if (!itemPlace(hit.item)) throw new Error('this item has no rotation anchor');
        if (hit.item.rect && !hit.item.at) {
          if (c.deg % 90 !== 0) throw new Error('rectangles support quarter turns only');
          if (c.deg % 180 === 0) return;
        }
        if (c.deg % 360 !== 0) turnItem(doc, id, c.deg);
      }
      touched.set(id, { before: touched.get(id)?.before ?? hit.item, after: doc.get(hit.path) });
    } catch (e) {
      throw new CommandError(i, id, (e as Error).message);
    }
  });
  const raw = doc.raw();
  const problems = validate(raw);
  if (problems.length) throw new CommandError(commands.length - 1, commands.at(-1)!.id, problemText(problems));
  doc.house();
  const changes = [];
  for (const [id, {before,after}] of touched) {
    const fields: Record<string,unknown> = {};
    for (const key of ['at','rect','rot','points']) {
      if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
      fields[key] = key === 'points' ? { count: after.points.length } : after[key];
    }
    if (Object.keys(fields).length) changes.push({id,fields});
  }
  return changes;
}

export function stageCommands(sourceText: string, commands: readonly EditCommand[], requireExplicit = false) {
  const { document, warnings } = loadHouse(sourceText);
  const changes = applyCommands(document, commands, requireExplicit);
  return { document, changes, warnings };
}

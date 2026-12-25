// Edit batches that honour the house's constraints (A2, #213): applyCommands with the constraint hooks, plus
// constraint.add / constraint.remove run in their place in the batch. `home-studio edit` and the MCP edit tool
// stage through here; the editor does the same for every edit, command or not, in Editor.edit
// (src/app/editor.ts, #438). The batch stays one change on one document: one undo step.
import { applyCommands, CommandError, type CommandHooks, type EditCommand } from '../app/commands.ts';
import { assertCertainty, parseUnlock, type Unlock } from './certainty.ts';
import { HouseDocument } from './document.ts';
import { normalize } from './normalize.ts';
import { CONSTRAINT_OPS, ConstraintError, constraintHooks, runConstraintOp } from './constraints.ts';

const isConstraintOp = (c: unknown) => !!c && typeof c === 'object' && CONSTRAINT_OPS.has(String((c as any).op));

/** applyCommands with constraint fix-ups after each op, and the constraint ops. Same errors (CommandError). */
export function applyWithConstraints(doc: HouseDocument, batch: readonly EditCommand[], requireExplicit = false, hooks: CommandHooks = {}) {
  const ch = constraintHooks();
  const max = hooks.maxOps ?? 100;
  const wrap = (origin: (k: number) => number): CommandHooks => ({
    maxOps: hooks.maxOps,
    before(k, c, d) { const r = hooks.before?.(origin(k), c, d); ch.before(k, r ?? c, d); return r; },
    after(k, d) { hooks.after?.(origin(k), d); ch.after(k, d); },
  });
  if (!Array.isArray(batch) || !batch.some(isConstraintOp)) return applyCommands(doc, batch, requireExplicit, wrap((k) => k));
  if (batch.length > max) throw new CommandError(-1, '', `expected an array of 1 to ${max} operations`);
  // Ordinary ops run in runs between the constraint ops; each run takes the batch's unlocks along.
  const unlockAt = batch.flatMap((c: any, i) => (c?.op === 'unlock' ? [i] : []));
  let unlocks: Unlock[] = [];
  try { unlocks = unlockAt.flatMap((i) => { const c = batch[i] as any; return (Array.isArray(c.quantities) ? c.quantities : [c.quantities]).map((q: unknown) => parseUnlock(q, c.reconfirm === true)); }); } catch { /* refused by the unlock op itself */ }
  const changes: Record<string, unknown>[] = [];
  let run: number[] = [];
  const flush = () => {
    if (run.some((i) => (batch[i] as any)?.op !== 'unlock')) {
      const origin = [...run, ...unlockAt.filter((i) => !run.includes(i))];
      try { changes.push(...applyCommands(doc, origin.map((i) => batch[i]), requireExplicit, wrap((k) => origin[k]))); }
      catch (e) {
        if (e instanceof CommandError && e.index >= 0 && e.index < origin.length) throw new CommandError(origin[e.index], e.target, e.message, e.field);
        throw e;
      }
    }
    run = [];
  };
  batch.forEach((c, i) => {
    if (!isConstraintOp(c)) { run.push(i); return; }
    flush();
    const before = doc.raw();
    const target = String((c as any).id ?? (c as any).opening ?? (c as any).a ?? (c as any).terrace ?? '');
    try {
      changes.push(runConstraintOp(doc, c as Record<string, unknown>));
      doc.house();
      assertCertainty(before, doc.raw(), unlocks);
    } catch (e) {
      throw new CommandError(i, target, (e as Error).message, e instanceof ConstraintError ? e.field : undefined);
    }
  });
  flush();
  return changes;
}

/** stageCommands (src/app/commands.ts) through applyWithConstraints. */
export function stageWithConstraints(sourceText: string, commands: readonly EditCommand[], requireExplicit = false, hooks: CommandHooks = {}) {
  const document = HouseDocument.parse(sourceText);
  const changes = applyWithConstraints(document, commands, requireExplicit, hooks);
  const warnings: string[] = [];
  normalize(document.raw(), { warnings });
  return { document, changes, warnings };
}

// What an edit says about wires and pipes it could not take along (#654): group moves and mirrors leave some where they
// are (`runs_left`), and a shortened wall leaves some drawn on the plan where they were (`runs_off`).
import { tn } from './i18n.ts';

export function runNotes(changes: readonly Record<string, any>[]): string[] {
  const count = (k: string) => new Set(changes.flatMap((c) => c[k] ?? [])).size;
  const left = count('runs_left'), off = count('runs_off'), out: string[] = [];
  if (left) out.push(tn(left, '{n} wire or pipe stayed where it was', '{n} wires or pipes stayed where they were'));
  if (off) out.push(tn(off, '{n} wire or pipe is no longer in its wall: it is drawn on the plan where it was', '{n} wires or pipes are no longer in their wall: they are drawn on the plan where they were'));
  return out;
}

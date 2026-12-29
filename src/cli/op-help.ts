// Edit operation help in two levels (#443): a short list of op names by family, read on every agent run,
// and the summaries, fields and examples of one family or op on request. Used by `edit --help` and MCP help "ops".
import { COMMANDS } from '../app/commands.ts';
import { SELECT_COMMANDS } from '../core/ops/select.ts';
import { CONSTRAINT_COMMANDS } from '../core/constraints.ts';

type Op = { op: string; fields: string[]; summary: string; example: string };

/** Every edit op: the shared commands, then select ops (planned by edit, #210) and constraint ops (#213) not among them. */
export function allOps(): Op[] {
  return [...COMMANDS, ...[...SELECT_COMMANDS, ...CONSTRAINT_COMMANDS].filter((c) => !COMMANDS.some((x) => x.op === c.op))];
}

// ops without a prefix, and small prefixes that read better beside a larger family
const FAMILY: Record<string, string> = {
  move: 'item', turn: 'item', setBase: 'item',
  confirm: 'certainty', guess: 'certainty', unmark: 'certainty', unlock: 'certainty',
  grid: 'house', car: 'house', twin: 'house',
  stairwell: 'stair', dormer: 'roof', roof_window: 'roof', roofwin: 'roof', solar: 'roof', canopy: 'roof',
  feature: 'garden', gate: 'garden', ground: 'garden',
};

/** The family of an op: its name's prefix before the first dot, or the family that prefix belongs to. */
export function opFamily(op: string): string {
  const prefix = op.split('.')[0];
  return FAMILY[op] ?? FAMILY[prefix] ?? prefix;
}

/** Families in the order their first op appears, each with its ops. */
export function opFamilies(): Map<string, Op[]> {
  const m = new Map<string, Op[]>();
  for (const c of allOps()) {
    const f = opFamily(c.op);
    if (!m.has(f)) m.set(f, []);
    m.get(f)!.push(c);
  }
  return m;
}

/** One line per family with its op names. */
export function opList(indent = '  '): string {
  return [...opFamilies()].map(([f, ops]) => `${indent}${f}: ${ops.map((c) => c.op).join(' ')}`).join('\n');
}

const planned = (c: Op) => (c.op.startsWith('select.') ? ' (planned into ordinary ops)' : '');

function opDetail(c: Op): string {
  return `${c.op} {${c.fields.join(', ')}}: ${c.summary}${planned(c)}\n  ${c.example}`;
}

/** Details of a family (by name, or by an op prefix such as "gate") or of one op; undefined when neither. */
export function opTopic(topic: string): string | undefined {
  const t = topic.trim();
  const c = allOps().find((x) => x.op === t);
  if (c) return opDetail(c);
  const ops = opFamilies().get(t) ?? opFamilies().get(opFamily(t));
  if (!ops) return undefined;
  return ops.map(opDetail).join('\n');
}

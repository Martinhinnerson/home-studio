// `home-studio propose <house.yaml> <command>` (D4, #236): review an agent's edits before they reach the house. This file
// reads arguments and prints compact JSON; proposal-store.ts does the work.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { CommitConflict } from './commit.ts';
import { CliFailure } from './failure.ts';
import { droppedRefs, PROPOSAL_EXIT, ProposalError, type ObjectChange, type ProposalReview } from '../app/proposals.ts';
import { acceptProposal, checkProposal, listProposals, propose, rejectProposal, showProposal, undoProposal } from './proposal-store.ts';

const help = `home-studio propose <house.yaml> <command> [id] [options]
Review a set of edits before they reach the house. A proposal is bound to one revision and holds named groups of ordinary
edit operations; groups can be accepted separately. Stored in <house folder>/.home-studio/proposals/<id>.json.
  create --expect REV [--dry-run]     read a proposal (JSON) on stdin and store it; REV is from inspect
  list [--all]                        open proposals (--all: decided ones too)
  show <id> [--groups a,b] [--ops] [--snapshot f.json]... [--preview OUT.png [--view plan|3d] [--floor ID]]
                                      before and after: changed objects [old, new], references, lost Home Assistant
                                      bindings, new and resolved health issues; --preview draws both side by side
  check <id> [--rebase]               try it on the current revision; --rebase binds it there if every group applies
  accept <id> [--groups a,b] [--drop-refs] [--expect REV] [--dry-run]
                                      apply all or the chosen groups as one write
  reject <id> [--note TEXT]           turn it down (the house is not touched)
  undo <id>                           put back the exact file an accepted proposal replaced: once, and only while
                                      the house has not changed since
Input: {"title":"..","reason":"..","by":"..","groups":[{"id":"..","title":"..","requires":["other"],"ops":[..]}]}
("ops" instead of "groups" makes one group). At most 20 groups, 100 operations and 64 KiB. Operations are those of
edit --help. Positions such as main.walls[3] mean the house after the groups this one requires, not after independent
groups. A reference follows its own object when lists shift, or the command fails: it is never moved to another object.
Losing a binding needs "drop_refs": true in the operation, as in edit, and --drop-refs when accepting.
Output is JSON v1; lists hold at most 20 entries ("more" counts the rest). --json is accepted and changes nothing.
Exit 1 I/O failure, 2 invalid input (also missing_dependency, drop_refs_required), 3 stale revision or a writer's lock,
4 no such proposal or group, 5 ambiguous reference, 6 impossible (it no longer applies, or it is already decided).`;

const SPEC: Record<string, { flags: string[]; values: string[]; id: boolean }> = {
  create: { flags: ['dry-run'], values: ['expect'], id: false },
  list: { flags: ['all'], values: [], id: false },
  show: { flags: ['ops'], values: ['groups', 'snapshot', 'preview', 'view', 'floor'], id: true },
  check: { flags: ['rebase'], values: [], id: true },
  accept: { flags: ['drop-refs', 'dry-run'], values: ['groups', 'expect'], id: true },
  reject: { flags: [], values: ['note'], id: true },
  undo: { flags: [], values: [], id: true },
};
const bad = (message: string): never => { throw new ProposalError('invalid_input', `${message}. See propose --help`); };

export function parseArgs(argv: string[]) {
  const pos: string[] = [], on = new Set<string>(), opt: Record<string, string> = {}, snapshots: string[] = [];
  const named: [string, string | undefined][] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') continue;
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const k = a.slice(2);
    if (Object.values(SPEC).some((s) => s.values.includes(k))) {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) bad(`${a} needs a value`);
      named.push([k, v]);
    } else named.push([k, undefined]);
  }
  const [file, command, id, extra] = pos;
  if (!file || !command) return bad('expected <house.yaml> <command>');
  const spec = Object.hasOwn(SPEC, command) ? SPEC[command] : bad(`unknown command '${command}'`);
  if (spec.id && !id) bad(`${command} needs a proposal id`);
  if (extra !== undefined || (!spec.id && id !== undefined)) bad(`unexpected argument ${extra ?? id}`);
  for (const [k, v] of named) {
    if (![...spec.flags, ...spec.values].includes(k)) bad(`${command} has no flag --${k}`);
    if (k === 'snapshot') { snapshots.push(v!); continue; }
    if (on.has(k) || k in opt) bad(`--${k} given twice`);
    if (v === undefined) on.add(k); else opt[k] = v;
  }
  return { file, command, id: id!, on, opt, snapshots, groups: opt.groups?.split(',').map((s) => s.trim()).filter(Boolean) };
}

async function stdin(): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) { size += chunk.length; if (size > 65536) bad('the proposal exceeds 64 KiB'); chunks.push(chunk as Buffer); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { return bad(`stdin is not JSON: ${(e as Error).message}`); }
}

const LIMIT = 20;
/** At most LIMIT entries; `more` tells how many were left out. */
const cap = <T,>(name: string, list: T[]) => ({ [name]: list.slice(0, LIMIT), ...(list.length > LIMIT ? { [`${name}_more`]: list.length - LIMIT } : {}) });
const short = (v: unknown): unknown => { const s = JSON.stringify(v); return s !== undefined && s.length > 160 ? s.slice(0, 157) + '...' : v; };
const compact = ({ fields, entry, ...o }: ObjectChange) => ({ ...o,
  ...(fields ? { fields: Object.fromEntries(Object.entries(fields).map(([k, [a, b]]) => [k, [short(a), short(b)]])) } : {}),
  ...(entry ? { entry: Object.fromEntries(Object.entries(entry).map(([k, v]) => [k, short(v)])) } : {}) });
function printed(r: ProposalReview) {
  const refs = { ...(r.refs.renamed.length ? cap('renamed', r.refs.renamed) : {}), ...(r.refs.added.length ? cap('added', r.refs.added) : {}), ...(r.refs.kept.length ? cap('kept', r.refs.kept) : {}) };
  const issue = (i: { severity: string; code: string; message: string; ids: string[] }) => ({ severity: i.severity, code: i.code, message: i.message.slice(0, 200), ...(i.ids.length ? { ids: i.ids.slice(0, 5) } : {}) });
  return { ...cap('objects', r.objects.map(compact)), ...(Object.keys(refs).length ? { refs } : {}), ...cap('lost', r.refs.lost), needs_drop_refs: droppedRefs(r).length > 0,
    ...(r.health ? { health: { ...cap('new', r.health.new.map(issue)), ...cap('resolved', r.health.resolved.map(issue)), before: r.health.before, after: r.health.after } } : {}),
    ...(r.warnings.length ? { warnings: r.warnings.slice(0, 5) } : {}) };
}

/** One command as data, for the command line and `mcp`; `input` supplies what `create` reads. */
export async function dispatch(a: ReturnType<typeof parseArgs>, input: () => Promise<unknown> = stdin): Promise<{ out: Record<string, any>; status?: number }> {
  const { file, command, id, on, opt, groups } = a;
  switch (command) {
    case 'create': {
      if (!opt.expect) bad('create requires --expect REV from inspect');
      const { id: made, ...rest } = await propose(file, await input(), opt.expect, { dryRun: on.has('dry-run') });
      return { out: { ...(on.has('dry-run') ? { dryRun: true } : { id: made }), ...rest } };
    }
    case 'list': {
      const { revision, proposals, unreadable } = await listProposals(file);
      const shown = on.has('all') ? proposals : proposals.filter((p) => p.status === 'open' || p.status === 'interrupted');
      return { out: { revision, ...cap('proposals', shown.map(({ revision: _r, groups: g, ...p }) => ({ ...p, groups: g.map((x) => x.id) }))), ...(unreadable.length ? cap('unreadable', unreadable) : {}) } };
    }
    case 'show': {
      const { preview, view = 'plan', floor } = opt;
      if (!preview && (opt.view || floor)) bad('--view and --floor need --preview');
      if (preview && !preview.toLowerCase().endsWith('.png')) bad('--preview needs a .png file');
      if (view !== 'plan' && view !== '3d') return bad('--view is plan or 3d');
      const v = await showProposal(file, id, { groups, snapshots: a.snapshots, ...(preview ? { preview: { out: preview, view, floor } } : {}) });
      const p = v.proposal;
      return { out: { revision: p.revision, id, title: p.title, reason: p.reason, ...(p.by ? { by: p.by } : {}), units: 'm',
        groups: p.groups.map((g) => ({ id: g.id, title: g.title, ops: g.ops.length, ...(g.requires.length ? { requires: g.requires } : {}), ...(v.groups.includes(g.id) ? {} : { shown: false }) })),
        ...(on.has('ops') ? { ops: v.ops } : {}), ...printed(v.review), ...(v.healthError ? { health: { unavailable: v.healthError } } : {}), ...(v.preview ? { preview: { ...v.preview, changedIds: undefined } } : {}) } };
    }
    case 'check': {
      const r = await checkProposal(file, id, { rebase: on.has('rebase') });
      const next = !r.ok ? 'propose the failing groups again from the current revision, then reject this one' : r.rebased || !r.stale ? `show ${id}, then accept ${id}` : `check ${id} --rebase, then show ${id}`;
      return { out: { id, ...r, next }, status: r.ok ? 0 : r.groups.some((g) => g.error?.code === 'ambiguous') || r.error?.code === 'ambiguous' ? 5 : 6 };
    }
    case 'accept': {
      const r = await acceptProposal(file, id, { groups, dropRefs: on.has('drop-refs'), dryRun: on.has('dry-run'), expect: opt.expect });
      return { out: { id, revision: r.revision, previous: r.previous, dryRun: r.dryRun, status: r.dryRun ? 'open' : 'accepted', groups: r.groups, ...(r.left.length ? { left: r.left } : {}),
        ...cap('objects', r.review.objects.map(({ id: o, change }) => ({ id: o, change }))), ...cap('lost', r.review.refs.lost), ...(r.review.warnings.length ? { warnings: r.review.warnings.slice(0, 5) } : {}), ...(r.dryRun ? {} : { undo: `undo ${id}` }) } };
    }
    case 'reject': return { out: { id, status: 'rejected', ...await rejectProposal(file, id, { note: opt.note }) } };
    default: return { out: { id, status: 'undone', ...await undoProposal(file, id) } };
  }
}

export async function proposalFailure(e: unknown, file?: string): Promise<CliFailure> {
  const conflict = e instanceof CommitConflict, code = e instanceof ProposalError ? e.code : conflict ? 'stale_revision' : 'io_failed';
  const details = e instanceof ProposalError ? e.details : {};
  const revision = conflict && file ? await readFile(file).then((b) => createHash('sha256').update(b).digest('base64url'), () => undefined) : undefined;
  return new CliFailure(PROPOSAL_EXIT[code], { code, ...details, ...(revision ? { revision } : {}), message: String((e as Error).message).slice(0, 400) });
}

export async function runPropose(argv: string[]): Promise<number> {
  if (!argv.length || argv.includes('--help')) { console.log(help); return 0; }
  let file: string | undefined;
  try {
    const a = parseArgs(argv);
    file = a.file;
    const { out, status = 0 } = await dispatch(a);
    console.log(JSON.stringify({ version: 1, ...out }));
    return status;
  } catch (e) {
    const failure = await proposalFailure(e, file);
    console.log(JSON.stringify(failure.body));
    return failure.status;
  }
}

import { describeAnchor, describeStroke } from '../tasks/sketch.ts';
import { taskSketch } from '../tasks/store.ts';
// `task`: the local task list (tasks/*.md) for agents and the owner.
//   task list [--status open] [--label agent-ready] [--json]
//   task show <id> [--json]
//   task add "<title>" [-l label]... [-d text] [--by name]
//   task take <id> --by <agent> [--force]
//   task note <id> "<text>" --by <agent>
//   task done <id> --by <agent> [--note "..."] [--commit <sha>]
//   task drop <id> --by <agent> --note "..."
//   task next --by <agent> [--label agent-ready]     takes the oldest open agent-ready task
// From any git worktree this uses the main checkout's tasks/ (HOME_STUDIO_TASKS=<folder> overrides).
// Exit codes: 0 ok, 1 error or bad usage, 2 no such task, 3 already taken, 4 nothing to take, 5 not allowed.

import { createTask, defaultTasksDir, getTask, localTasksDir, listTasks, nextTask, takeTask, TaskError, updateTask, type Task } from '../tasks/store.ts';

const USAGE = `usage:
  task list [--status open] [--label agent-ready] [--json]
  task show <id> [--json]
  task add "<title>" [-l label]... [-d text] [--by name]
  task take <id> --by <agent> [--force]
  task note <id> "<text>" --by <agent>
  task done <id> --by <agent> [--note "..."] [--commit <sha>]
  task drop <id> --by <agent> --note "..."
  task next --by <agent> [--label agent-ready]
exit: 0 ok, 1 error, 2 no such task, 3 already taken, 4 nothing to take, 5 not allowed (needs-owner)`;

const VALUE = new Set(['status', 'label', 'l', 'd', 'by', 'note', 'commit']);
const FLAG = new Set(['json', 'force', 'help']);

export function parseArgs(argv: string[]) {
  const pos: string[] = [], opt: Record<string, string[]> = {}, flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], m = /^--?([A-Za-z][\w-]*)$/.exec(a);
    if (!m) { pos.push(a); continue; }
    const k = m[1];
    if (FLAG.has(k)) flags.add(k);
    else if (VALUE.has(k)) {
      if (i + 1 >= argv.length) throw new TaskError(`${a} needs a value`, 'invalid');
      (opt[k] ??= []).push(argv[++i]);
    } else throw new TaskError(`unknown option ${a}`, 'invalid');
  }
  return { pos, opt, flags };
}

const line = (t: Task) =>
  `#${t.id} [${t.status}${t.taken_by ? ' ' + t.taken_by : ''}] ${t.title}${t.labels.length ? '  (' + t.labels.join(', ') + ')' : ''}`;

function full(t: Task, dir: string): string {
  const ctx = t.context ? Object.entries(t.context).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join('; ') : '';
  return [
    line(t), `file: tasks/${t.file}`, `created ${t.created} by ${t.by}${t.taken_at ? `; taken ${t.taken_at}` : ''}`, ...(ctx ? [`context: ${ctx}`] : []),
    ...(t.anchor ? ['anchor: ' + describeAnchor(t.anchor)] : []),
    ...(t.sketch ? ['sketch: tasks/' + t.sketch, ...taskSketch(dir,t)!.strokes.map(describeStroke)] : []),
    '', t.body || '(no description)',
    ...(t.log.length ? ['', 'log:', ...t.log.map((e) => `  ${e.time} ${e.author}: ${e.text.replace(/\n/g, '\n    ')}`)] : []),
  ].join('\n');
}

const EXIT: Record<TaskError['code'], number> = { invalid: 1, conflict: 1, 'not-found': 2, taken: 3, forbidden: 5 };

/** Runs a command against a task folder; returns the exit code (output goes to `out`/`err`). */
export async function runTask(argv: string[], dir = defaultTasksDir(), out: (s: string) => void = console.log, err: (s: string) => void = console.error): Promise<number> {
  try {
    const [cmd, ...rest] = argv;
    if (!cmd || cmd === 'help' || cmd === '--help') { out(USAGE); return cmd ? 0 : 1; }
    const { pos, opt, flags } = parseArgs(rest);
    const json = flags.has('json');
    const show = (t: Task) => out(json ? JSON.stringify(t) : full(t,dir));
    const by = opt.by?.[0];
    const needBy = () => { if (!by) throw new TaskError('--by <name> is required', 'invalid'); return by; };
    const id = () => { const n = Number((pos[0] ?? '').replace(/^#/, '')); if (!Number.isInteger(n) || n < 1) throw new TaskError('a task id is required', 'invalid'); return n; };

    if (cmd === 'list') {
      const ts = listTasks(dir, { status: opt.status?.[0], label: opt.label?.[0] });
      out(json ? JSON.stringify(ts) : ts.map(line).join('\n') || '(no tasks)');
    } else if (cmd === 'show') show(getTask(dir, id()));
    else if (cmd === 'add') {
      if (!pos[0]) throw new TaskError('a title is required', 'invalid');
      const t = await createTask(dir, { title: pos[0], body: opt.d?.[0], labels: opt.l ?? opt.label, by: by ?? 'owner' });
      out(json ? JSON.stringify(t) : `added ${line(t)}`);
    } else if (cmd === 'take') show(await takeTask(dir, id(), needBy(), flags.has('force')));
    else if (cmd === 'note') {
      if (!pos[1]) throw new TaskError('a note text is required', 'invalid');
      show(await updateTask(dir, id(), { by: needBy(), note: pos[1] }));
    } else if (cmd === 'done') show(await updateTask(dir, id(), { by: needBy(), status: 'done', note: opt.note?.[0], commit: opt.commit?.[0] }));
    else if (cmd === 'drop') {
      if (!opt.note?.[0]) throw new TaskError('--note "why" is required', 'invalid');
      show(await updateTask(dir, id(), { by: needBy(), status: 'dropped', note: opt.note[0] }));
    } else if (cmd === 'next') {
      const t = await nextTask(dir, needBy(), opt.label?.[0]);
      if (!t) { err('no open task to take'); return 4; }
      show(t);
    } else throw new TaskError(`unknown command: ${cmd}\n${USAGE}`, 'invalid');
    return 0;
  } catch (e) {
    if (e instanceof TaskError) { err(e.message); return EXIT[e.code]; }
    throw e;
  }
}

export async function runTaskCli(argv: string[]): Promise<void> {
  const dir = defaultTasksDir();
  if (dir !== localTasksDir()) console.error(`task folder: ${dir} (shared by all worktrees)`);   // stderr: --json stays clean
  process.exitCode = await runTask(argv, dir);
}

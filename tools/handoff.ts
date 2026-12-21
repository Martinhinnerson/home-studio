// Local recovery metadata only. Never copy a conversation, diff, file content or environment.
import { readdirSync, readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { statSync } from 'node:fs';
import { listTasks } from '../src/tasks/store.ts';

const root = join(import.meta.dir, '..');
const notes = join(root, 'docs/handoffs');
const local = join(root, '.handoff');
function git(...args: string[]) {
  const r = Bun.spawnSync(['git', ...args], {cwd: root});
  if (r.exitCode) throw new Error('Cannot read Git state');
  return r.stdout.toString().trimEnd();
}
const state = [git('rev-parse', '--short', 'HEAD'), git('status', '--short', '--branch')].join('\n');
if (process.argv[2] === '--snapshot') {
  mkdirSync(local, {recursive: true});
  const name = Date.now() + '-' + process.pid + '.txt';
  writeFileSync(join(local, name), new Date().toISOString() + '\n' + state + '\n', {flag:'wx', mode:0o600});
  console.log(JSON.stringify({systemMessage:'Home Studio checkpoint captured. Review docs/handoffs/current.md and pause for handover at low context.'}));
} else {
  console.log(readFileSync(join(notes, 'current.md'), 'utf8').trim());
  const workers = readdirSync(notes).filter(n => n.endsWith('.md') && !['current.md','template.md'].includes(n));
  if (workers.length) console.log('Other notes in docs/handoffs/', workers.join(' '));
  if (existsSync(local)) {
    const latest = readdirSync(local).filter(n => /^\d+-\d+\.txt$/.test(n)).sort().at(-1);
    if (latest) console.log('Latest local snapshot', '.handoff/' + latest);
  }
  console.log(state);
  // Who is working on what: taken tasks, and how long ago each uncommitted file changed
  // (a file changed minutes ago probably belongs to a worker that is still running).
  const ago = (ms: number) => ms < 3.6e6 ? Math.round(ms / 6e4) + ' min' : Math.round(ms / 3.6e6) + ' h';
  const taken = listTasks(join(root, 'tasks'), { status: 'taken' });
  if (taken.length) {
    console.log('Taken tasks (ask before touching their files; take over only with the owner\'s go-ahead or when stale):');
    for (const t of taken) console.log(`  #${t.id} ${t.taken_by}, ${t.taken_at ? ago(Date.now() - Date.parse(t.taken_at)) + ' ago' : ''}: ${t.title}`);
  }
  const files = git('status', '--porcelain', '--untracked-files=all').split('\n').filter(Boolean).map(l => l.slice(3).replace(/^"|"$/g, ''));
  const aged = files.map(f => { try { return [f, Date.now() - statSync(join(root, f)).mtimeMs] as const; } catch { return [f, NaN] as const; } });
  const recent = aged.filter(([, a]) => a < 15 * 6e4);
  if (recent.length) console.log(`Uncommitted files changed in the last 15 min (likely a running worker): ${recent.map(([f, a]) => `${f} (${ago(a)})`).join(', ')}`);
  console.log('Commit each finished, verified task on its own: bun run checkpoint -m "..." [--browser] <its paths>');
}

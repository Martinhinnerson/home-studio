// bun run handoff           what an agent needs at the start, compact (under 3 KB)
// bun run handoff --full    the whole lead checkpoint, every note name, every changed file
// bun tools/handoff.ts --snapshot   (PreCompact hook) local recovery metadata only.
// Never copy a conversation, diff, file content or environment.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { git as tryGit, lines, mainCheckout, sharedTasksDir, worktrees } from '../src/tasks/repo.ts';
import { listTasks, type Task } from '../src/tasks/store.ts';

const ago = (ms: number) => ms < 3.6e6 ? Math.round(ms / 6e4) + ' min' : Math.round(ms / 3.6e6) + ' h';
const cut = (s: string, n: number) => s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
const read = (p: string) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
/** The first n lines, and how many more there are. */
const some = (xs: string[], n: number) => xs.length > n ? [...xs.slice(0, n), `  … ${xs.length - n} more`] : xs;

function git(root: string, ...args: string[]) {
  const r = tryGit(root, ...args);
  if (!r.ok) throw new Error('Cannot read Git state');
  return r.out.trimEnd();
}
const changedFiles = (root: string) => lines(git(root, 'status', '--porcelain', '--untracked-files=all')).map((l) => l.slice(3).replace(/^"|"$/g, ''));
function recentFiles(root: string): string[] {
  const aged = changedFiles(root).map((f) => { try { return [f, Date.now() - statSync(join(root, f)).mtimeMs] as const; } catch { return [f, NaN] as const; } });
  return aged.filter(([, a]) => a < 15 * 6e4).map(([f, a]) => `${f} (${ago(a)})`);
}
const taken = (root: string) => listTasks(sharedTasksDir(root), { status: 'taken' });
const claim = (t: Task) => `  #${t.id} ${t.taken_by}, ${t.taken_at ? ago(Date.now() - Date.parse(t.taken_at)) + ' ago' : ''}: ${t.title}`;

/** Notes whose first line says active, paused or blocked. */
function openNotes(root: string): Map<string, string> {
  const dir = join(root, 'docs/handoffs'), out = new Map<string, string>();
  for (const n of existsSync(dir) ? readdirSync(dir).sort() : []) {
    if (!n.endsWith('.md') || ['current.md', 'template.md', 'README.md'].includes(n)) continue;
    const first = read(join(dir, n)).split('\n', 1)[0].replace(/^#+\s*/, '');
    if (/\b(active|paused|blocked)\b/i.test(first)) out.set(n, first);
  }
  return out;
}

export function compact(root: string): string {
  const out: string[] = [], main = mainCheckout(root) ?? root;
  const trees = worktrees(root), here = trees.find((w) => resolve(w.path) === resolve(git(root, 'rev-parse', '--show-toplevel')));
  const files = changedFiles(root);
  out.push(cut(`${git(root, 'status', '--short', '--branch').split('\n')[0]} @ ${git(root, 'rev-parse', '--short', 'HEAD')}, ${files.length ? `${files.length} uncommitted: ${files.slice(0, 5).join(', ')}${files.length > 5 ? ', …' : ''}` : 'clean'}`, 300));
  const recent = recentFiles(root);
  if (recent.length) out.push(cut(`Changed in the last 15 min (a worker may be running): ${recent.slice(0, 4).join(', ')}${recent.length > 4 ? ` and ${recent.length - 4} more` : ''}`, 250));

  const claims = taken(root).sort((a, b) => (b.taken_at ?? '').localeCompare(a.taken_at ?? '')), older = claims.slice(6);   // newest first
  out.push(claims.length ? 'Taken tasks (leave their files alone):' : 'No taken tasks', ...claims.slice(0, 6).map((t) => cut(claim(t), 95)));
  if (older.length) out.push(cut(`  older: ${older.map((t) => `#${t.id} ${t.taken_by}`).join(', ')}`, 300));

  const own = openNotes(root), notes = [...own].map(([n, first]) => cut(`  ${n}: ${first}`, 100));
  const rows: string[] = [];
  let idle = 0;
  for (const w of trees) {
    if (w === here || !existsSync(w.path)) continue;
    const dirty = lines(tryGit(w.path, 'status', '--porcelain').out).length;
    const [behind, ahead] = tryGit(root, 'rev-list', '--left-right', '--count', `refs/heads/main...${w.head}`).out.trim().split(/\s+/).map(Number);
    if (!dirty && !ahead && w.branch !== 'main') { idle++; continue; }
    rows.push(cut(`  ${relative(main, w.path) || '(main checkout)'}${w.branch && !w.path.endsWith(w.branch.replace(/^worktree-/, '')) ? ` [${w.branch}]` : ''} +${ahead || 0}/-${behind || 0}${dirty ? `, ${dirty} uncommitted` : ''}`, 110));
    for (const [n, first] of openNotes(w.path)) if (own.get(n) !== first) notes.push(cut(`  ${n} in ${relative(main, w.path) || 'the main checkout'}: ${first}`, 120));
  }
  if (notes.length) out.push('Open notes in docs/handoffs/:', ...some(notes, 6));
  if (rows.length || idle) out.push('Other worktrees (+ahead/-behind main):', ...some(rows, 7), ...(idle ? [`  ${idle} more with nothing to land`] : []));
  out.push('Latest commits:', ...lines(git(root, 'log', '-4', '--format=  %h %s')).map((l) => cut(l, 90)));

  const lead = read(join(root, 'docs/handoffs/current.md')).split(/\n(?=- )/).filter((e) => e.startsWith('- '));
  if (lead.length) out.push(`Lead checkpoint, last ${Math.min(2, lead.length)} of ${lead.length} entries:`, ...lead.slice(-2).map((e) => cut('  ' + e.replace(/\s+/g, ' '), 170)));
  const mine = [...own.keys()].find((n) => here?.branch?.startsWith(n.slice(0, -3) + '-'));
  out.push(`Next: read ${mine ? `docs/handoffs/${mine} (yours)` : 'the note of your task, if it has one'}, then \`bun run task show <id>\`. New work: \`bun run worker start <id> --by <name>\`. Everything: \`bun run handoff --full\`.`);
  return out.join('\n');
}

function full(root: string, state: string): void {
  const notes = join(root, 'docs/handoffs'), local = join(root, '.handoff');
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
  const claims = taken(root).map(claim);
  if (claims.length) console.log(['Taken tasks (ask before touching their files; take over only with the owner\'s go-ahead or when stale):', ...claims].join('\n'));
  const recent = recentFiles(root);
  if (recent.length) console.log(`Uncommitted files changed in the last 15 min (likely a running worker): ${recent.join(', ')}`);
  console.log('Commit each finished, verified task on its own: bun run checkpoint -m "..." [--browser] <its paths>');
}

if (import.meta.main) {
  const root = join(import.meta.dir, '..'), mode = process.argv[2];
  const state = () => [git(root, 'rev-parse', '--short', 'HEAD'), git(root, 'status', '--short', '--branch')].join('\n');
  if (mode === '--snapshot') {
    const local = join(root, '.handoff');
    mkdirSync(local, {recursive: true});
    writeFileSync(join(local, Date.now() + '-' + process.pid + '.txt'), new Date().toISOString() + '\n' + state() + '\n', {flag:'wx', mode:0o600});
    console.log(JSON.stringify({systemMessage:'Home Studio checkpoint captured. Review docs/handoffs/current.md and pause for handover at low context.'}));
  } else if (mode === '--full') full(root, state());
  else if (mode) { console.error('usage: bun run handoff [--full]'); process.exit(2); }
  else console.log(compact(root));
}

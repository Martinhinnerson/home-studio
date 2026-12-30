// bun run tag [--patch | --name v1.2.3] [--at <commit>] [--dry] [--no-search] [--for <seconds>]
// A tag is a commit of main on which EVERY check has passed: the typecheck, all unit tests and all browser suites, where a
// landing runs those its change calls for (docs/testing.md). It is what is pushed after a round. This command
//   - takes one fixed commit (main as it is now, or --at) into a worktree of its own, so landings go on meanwhile;
//   - runs every check there at low priority, two at a time, counting passes already made on the same files (a pass that
//     came after a failure on the same files is run again, and listed);
//   - only when all pass, makes the annotated tag LOCALLY, with notes from the landings since the tag before. It never pushes.
// If a check fails there is no tag, and it says which landing since the last tag most likely brought the fault: by the paths
// each landing changed, then by trying that one check on landings in between (--no-search: by paths only).
// Names: v<major>.<minor>.<patch>. A round is the next minor (v0.2.0, v0.3.0, ...); --patch is a fix on top (v0.2.1).
// --for N starts no new check after N seconds and ends when those running have: run it again (what passed is remembered),
// with --at <the same commit> if main has moved. Exit codes: 0 tagged (or --dry and all passed), 1 a check failed, 2 usage,
// 3 refused, 4 the time was up before all had run.
import { lstatSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { git, lines, mainCheckout, nul } from '../src/tasks/repo.ts';
import type { CheckReport } from './check-tree.ts';

export class TagError extends Error { constructor(message: string, readonly code: 1 | 2 | 3 | 4) { super(message); } }
export interface Landing { sha: string; subject: string; date: string }
/** What to run in a tree: everything, or only the named checks (`browser <suite>`, `unit <file>`). */
export type TagCheck = (tree: string, only?: string[]) => Promise<CheckReport>;
export interface TagOptions {
  root: string; at?: string; name?: string; patch?: boolean; dry?: boolean; search?: boolean;
  check: TagCheck;
  /** whether a check can be touched by a change to these files, in that tree (default: `unit x` by its own file only) */
  covers?: (check: string, files: string[], tree: string) => Promise<boolean> | boolean;
  log?: (s: string) => void;
}

const NAME = /^v(\d+)\.(\d+)\.(\d+)$/;
const parts = (v: string) => NAME.exec(v)!.slice(1).map(Number) as [number, number, number];
const byVersion = (a: string, b: string) => { const x = parts(a), y = parts(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };

/** The name after the highest of `tags` (others than v1.2.3 are not counted): the next minor, or the next patch. With no tag
 *  yet, the one after `floor` (package.json's version). */
export function nextName(tags: readonly string[], patch = false, floor = '0.1.0'): string {
  const last = tags.filter((t) => NAME.test(t)).sort(byVersion).at(-1) ?? (NAME.test(`v${floor}`) ? `v${floor}` : 'v0.0.0');
  const [a, b, c] = parts(last);
  return patch ? `v${a}.${b}.${c + 1}` : `v${a}.${b + 1}.0`;
}

/** The tag's message: what landed since the tag before, newest first, and what was checked. */
export function tagNotes(name: string, before: string | null, landings: readonly Landing[], checked: string, unsteady: readonly string[] = [], earlier = 0): string {
  const out = [`Home Studio ${name}`, '', before ? `${landings.length} landing${landings.length === 1 ? '' : 's'} since ${before}:` : 'The first tag. The latest landings:', ''];
  for (const l of [...landings].reverse()) out.push(`- ${l.subject} (${l.sha.slice(0, 7)}, ${l.date})`, '');
  if (earlier) out.push(`… and ${earlier} earlier commits.`, '');
  out.push(checked);
  if (unsteady.length) out.push('', `Passed only after a failure or a time limit on the same files: ${unsteady.join(', ')}.`);
  return out.join('\n') + '\n';
}

function must(cwd: string, ...args: string[]): string {
  const r = git(cwd, ...args);
  if (!r.ok) throw new TagError(`git ${args[0]} failed: ${(r.err || r.out).trim()}`, 3);
  return r.out;
}
const exists = (p: string) => { try { return lstatSync(p); } catch { return null; } };

/** Among `landings` (oldest first; the last one fails `check`), the first that fails it, found by trying the middle one.
 *  `good(i)`: whether the check passes on landing i. `known`: whether what came before the first is known to pass (a tag).
 *  At most `most` tries; null when it could not be narrowed to one. */
export async function firstBad(n: number, good: (i: number) => Promise<boolean>, known: boolean, most = 6): Promise<{ at: number; orEarlier: boolean; tries: number } | null> {
  let lo = -1, hi = n - 1, tries = 0, sure = known;
  while (hi - lo > 1 && tries < most) { const mid = (lo + hi) >> 1; tries++; if (await good(mid)) { lo = mid; sure = true; } else hi = mid; }
  if (hi - lo > 1) return null;
  return { at: hi, orEarlier: !sure && hi === 0, tries };
}

export async function tag(o: TagOptions): Promise<{ name: string; sha: string; tagged: boolean }> {
  const log = o.log ?? console.log, { root } = o;
  const sha = must(root, 'rev-parse', '--verify', '--end-of-options', `${o.at ?? 'refs/heads/main'}^{commit}`).trim();
  const tags = lines(must(root, 'tag', '--list', 'v[0-9]*')).filter((t) => NAME.test(t));
  const here = lines(must(root, 'tag', '--points-at', sha)).filter((t) => NAME.test(t));
  if (here.length) throw new TagError(`${sha.slice(0, 7)} already has the tag ${here.join(', ')}; nothing to do`, 3);
  let floor = '0.1.0';
  try { floor = JSON.parse(must(root, 'show', `${sha}:package.json`)).version ?? floor; } catch { /* no package.json there */ }
  const name = o.name ?? nextName(tags, o.patch, floor);
  if (!NAME.test(name)) throw new TagError(`a tag is named like v0.2.0, not ${name}`, 2);
  if (tags.includes(name) || git(root, 'rev-parse', '--verify', '--quiet', `refs/tags/${name}`).ok) throw new TagError(`the tag ${name} exists already`, 3);
  // the tag before: the nearest one this commit comes after
  const before = lines(git(root, 'tag', '--list', 'v[0-9]*', '--merged', sha).out).filter((t) => NAME.test(t)).sort(byVersion).at(-1) ?? null;
  const MOST = 40, range = before ? `${before}..${sha}` : sha;
  const all = lines(must(root, 'log', '--first-parent', '--format=%H%x09%cs%x09%s', ...(before ? [] : ['-n', String(MOST)]), range)).map((l) => { const [h, date, ...s] = l.split('\t'); return { sha: h!, date: date!, subject: s.join('\t') }; }).reverse();
  const landings = all.slice(-MOST), earlier = before ? all.length - landings.length : Math.max(0, Number(must(root, 'rev-list', '--first-parent', '--count', sha).trim()) - landings.length);
  if (before && !all.length) throw new TagError(`nothing has landed since ${before}`, 3);
  log(`tag: ${name} for ${sha.slice(0, 7)}: ${before ? `${all.length} landing${all.length === 1 ? '' : 's'} since ${before}` : 'the first tag'}; every check runs on that commit, landings can go on`);

  const tmp = mkdtempSync(join(tmpdir(), 'hs-tag-')), made: string[] = [];
  const treeOf = (commit: string) => { const t = join(tmp, commit.slice(0, 12)); must(root, 'worktree', 'add', '-q', '--detach', t, commit); made.push(t); return t; };
  const cleanup = () => { for (const t of made.splice(0)) git(root, 'worktree', 'remove', '--force', t); rmSync(tmp, { recursive: true, force: true }); };
  const stop = () => { cleanup(); process.exit(130); };
  process.on('SIGINT', stop).on('SIGTERM', stop);
  try {
    const tree = treeOf(sha), r = await o.check(tree);
    if (r.unsteady.length) log(`tag: passed only after a failure or a time limit on the same files, worth a task each: ${r.unsteady.join(', ')}`);
    if (!r.ok && r.notRun && !r.failed.length) throw new TagError(`the time was up with ${r.notRun} checks not run; no tag yet. Run it again: bun run tag --at ${sha.slice(0, 12)}${o.name ? ` --name ${o.name}` : o.patch ? ' --patch' : ''}`, 4);
    if (!r.ok) {
      const failed = [...new Set(r.failed)];
      log(`tag: no tag: ${failed.length ? `${failed.length} check${failed.length === 1 ? '' : 's'} failed on ${sha.slice(0, 7)}: ${failed.join(', ')}` : `the checks did not finish on ${sha.slice(0, 7)}`}`);
      const covers = o.covers ?? ((c: string, files: string[]) => c.startsWith('unit ') && files.includes(c.slice(5)));
      const changed = new Map<string, string[]>();
      const EMPTY = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';       // git's empty tree: what the first commit of all is compared with
      for (const l of landings) changed.set(l.sha, nul(must(root, 'diff', '--name-only', '--no-renames', '-z', git(root, 'rev-parse', '--verify', '--quiet', `${l.sha}^`).ok ? `${l.sha}^` : EMPTY, l.sha)));
      const say = (l: Landing) => `${l.sha.slice(0, 7)} (${l.date}) ${l.subject.length > 110 ? l.subject.slice(0, 110) + '…' : l.subject}`;
      let searched = 0;
      for (const c of failed) {
        const by: Landing[] = [];
        for (const l of landings) if (await covers(c, changed.get(l.sha)!, tree)) by.push(l);
        log(`tag: ${c}: ${by.length ? `${by.length} of the ${landings.length} landings changed files it covers, newest first:` : `no landing since ${before ?? 'the start'} changed files it is known to cover`}`);
        for (const l of [...by].reverse().slice(0, 5)) log(`tag:   ${say(l)}`);
        if (o.search === false || landings.length < 2 || searched >= 3) continue;
        searched++;
        const found = await firstBad(landings.length, async (i) => { log(`tag:   trying ${c} on ${landings[i]!.sha.slice(0, 7)} …`); return (await o.check(treeOf(landings[i]!.sha), [c])).ok; }, !!before);
        if (found) log(`tag: ${c}: passes before ${landings[found.at]!.sha.slice(0, 7)} and fails from it on${found.orEarlier ? ' (or it failed before the landings looked at)' : ''}: most likely brought by ${say(landings[found.at]!)}`);
        else log(`tag: ${c}: not narrowed to one landing in the tries allowed`);
      }
      if (failed.length > 3 && o.search !== false) log(`tag: searched for the first three; the others by paths only`);
      throw new TagError('a check failed; no tag was made', 1);
    }
    const checked = `Checked on ${sha.slice(0, 7)}: ${r.ran + r.remembered} checks passed (typecheck, every unit test file, every browser suite); ${r.remembered} of them had passed on the same files before.`;
    const notes = tagNotes(name, before, landings, checked, r.unsteady, earlier);
    if (o.dry) { log(`tag: all checks passed; --dry, so no tag. It would say:\n\n${notes}`); return { name, sha, tagged: false }; }
    const file = join(tmp, 'notes.txt');
    writeFileSync(file, notes);
    must(root, 'tag', '-a', name, '-F', file, '--cleanup=verbatim', sha);
    log(`tag: ${name} -> ${sha.slice(0, 7)} (local only; nothing is pushed). See it with \`git show ${name}\`.`);
    return { name, sha, tagged: true };
  } finally { process.off('SIGINT', stop).off('SIGTERM', stop); cleanup(); }
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, '..'), argv = process.argv.slice(2), o: Partial<TagOptions> = {};
  let bad = '', startFor: number | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--patch') o.patch = true;
    else if (a === '--dry') o.dry = true;
    else if (a === '--no-search') o.search = false;
    else if (a === '--name' || a === '--at') { const v = argv[++i]; if (!v) bad = `${a} needs a value`; else if (a === '--name') o.name = v; else o.at = v; }
    else if (a === '--for') { const n = Number(argv[++i]); if (!(n > 0)) bad = '--for needs a number of seconds'; else startFor = n; }
    else bad = `unknown argument ${a}`;
  }
  if (bad || (o.patch && o.name)) { console.error(`tag: ${bad || '--patch and --name do not go together'}\nusage: bun run tag [--patch | --name v1.2.3] [--at <commit>] [--dry] [--no-search] [--for <seconds>]`); process.exit(2); }
  process.env.CHECKPOINT_JOBS ||= '2';                               // leave room for a landing beside it (read when run-checks.ts loads)
  const { checkTree } = await import('./check-tree.ts'), { loadSuiteTable } = await import('./suite-table.ts');
  const modules = exists(join(root, 'node_modules')) ? root : mainCheckout(root) ?? root;
  const check: TagCheck = async (tree, only) => {
    let report: CheckReport = { ok: false, failed: [], unsteady: [], ran: 0, remembered: 0, notRun: 0 };
    const suites = only?.filter((c) => c.startsWith('browser ')).map((c) => c.slice(8)), unit = only?.filter((c) => c.startsWith('unit ')).map((c) => c.slice(5));
    // a whole run for a tag: `sure`. A search for the landing that broke one check: that check alone, the usual way
    const whole = !only || only.some((c) => !/^(browser|unit) /.test(c));
    const ok = await checkTree({ from: tree, modules, changed: [], browser: true, all: true, ...(whole ? { sure: true, startFor } : { only: suites?.length ? suites : undefined, onlyUnit: unit ?? [] }), report: (r) => { report = r; } });
    return { ...report, ok };
  };
  const tables = new Map<string, Awaited<ReturnType<typeof loadSuiteTable>>>();
  const covers = async (c: string, files: string[], tree: string) => {
    if (c.startsWith('unit ')) return files.includes(c.slice(5));
    if (!c.startsWith('browser ')) return files.some((f) => /\.(ts|tsx|json)$/.test(f));
    if (!tables.has(tree)) tables.set(tree, await loadSuiteTable(tree, () => {}));
    return tables.get(tree)!.select(files, false).some((s) => !s.smoke && s.name === c.slice(8));
  };
  try { await tag({ root, ...o, check, covers }); }
  catch (e) { if (!(e instanceof TagError)) throw e; console.error(`tag: ${e.message}`); process.exit(e.code); }
}

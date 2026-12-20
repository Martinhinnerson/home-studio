// Local recovery metadata only. Never copy a conversation, diff, file content or environment.
import { readdirSync, readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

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
}

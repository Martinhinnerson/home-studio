// This Home Studio, for what is published with it (#814): its version and, when it runs from its own git folder, the commit.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pkg from '../../package.json';
import type { BuiltBy } from '../core/built-by.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
let commit: string | undefined;
/** 'unknown' without git, or when the folder belongs to another project's git. Never fails, and never waits long. */
function commitHere(): string {
  try {
    const git = (...a: string[]) => execFileSync('git', a, { cwd: root, timeout: 3000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const [top, id] = [git('rev-parse', '--show-toplevel'), git('rev-parse', '--short=7', 'HEAD')];
    return realpathSync(top) === realpathSync(root) && /^[0-9a-f]{7,40}$/.test(id) ? id : 'unknown';
  } catch { return 'unknown'; }
}
export const builtBy = (where: 'cli' | 'desktop'): BuiltBy => ({ app: 'home-studio', version: String(pkg.version), commit: commit ??= commitHere(), where });

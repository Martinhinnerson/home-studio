// The static builds the browser tests serve, made once per run and never into a folder another test
// is using. `bun run checkpoint` builds them once and sets HS_APP_DIR / HS_VIEWER_JS for all suites;
// run alone, a test builds into its own temporary folder (removed on exit).
import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { track } from './guard.ts';

const root = join(import.meta.dir, '../..');

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  track(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
/** The static app build (what `bun run build:app` writes to out/app). */
export function builtApp(): string {
  if (process.env.HS_APP_DIR) return process.env.HS_APP_DIR;
  const out = temp('hs-app-');
  const r = Bun.spawnSync(['bun', 'build', 'src/app/index.html', 'src/app/build-worker.ts', '--outdir', out, '--target', 'browser', '--entry-naming', '[name].[ext]'], { cwd: root });
  assert.equal(r.exitCode, 0, r.stderr.toString());
  return out;
}
/** The built viewer module (what `bun run build:viewer` writes to out/viewer/house-viewer.js). */
export function builtViewer(): string {
  if (process.env.HS_VIEWER_JS) return process.env.HS_VIEWER_JS;
  const out = join(temp('hs-viewer-'), 'house-viewer.js');
  const r = Bun.spawnSync(['bun', 'build', 'src/viewer/index.ts', '--format', 'esm', '--target', 'browser', '--external', 'three', '--external', 'three/*', '--outfile', out], { cwd: root });
  assert.equal(r.exitCode, 0, r.stderr.toString());
  return out;
}
/** The module the card and the panel share with Studio (what `bun run release:viewer` writes as viewer/house-live.js, #983). */
export function builtLive(): string {
  const out = join(temp('hs-live-'), 'house-live.js');
  const r = Bun.spawnSync(['bun', 'build', 'src/ha/host-live.ts', '--format', 'esm', '--target', 'browser', '--outfile', out], { cwd: root });
  assert.equal(r.exitCode, 0, r.stderr.toString());
  return out;
}

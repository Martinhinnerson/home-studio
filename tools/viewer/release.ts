// One viewer release for both hosts (#271): bun run release:viewer
// Builds the viewer and the Studio editor into out/release/ with manifest.json
// {viewerVersion, apiVersion, contract, editorCommit, files: {path: sha256}}. Fails when src/viewer/index.ts and
// docs/viewer-contract.md disagree on the version. ha-home-studio takes the folder with card/vendor.py.
//   out/release/viewer/house-viewer.js   (three external; the host rewrites the imports)
//   out/release/viewer/house-live.js     (#983: energy, robots' reads, lamps, scenes and the panel's checks, src/ha/host-live.ts)
//   out/release/studio/                  (editor, its build worker, the HA panel host, library models, example houses)
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { nameFirstScripts } from '../../src/app/first-scripts.ts';
import { hashFiles, sourceApiVersion, sourceVersion, versionProblems } from './release-lib';

const root = resolve(import.meta.dir, '../..');
const out = join(root, 'out/release');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const problems = versionProblems(read('src/viewer/index.ts'), read('src/viewer/contract.ts'), read('docs/viewer-contract.md'));
if (problems.length) { console.error('release:viewer refused:\n  ' + problems.join('\n  ')); process.exit(1); }

const run = (cmd: string[]) => {
  const r = Bun.spawnSync(cmd, { cwd: root, stdout: 'inherit', stderr: 'inherit' });
  if (r.exitCode !== 0) { console.error('failed:', cmd.join(' ')); process.exit(1); }
};
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
run([process.execPath, 'build', 'src/viewer/index.ts', '--format', 'esm', '--target', 'browser', '--external', 'three', '--external', 'three/*',
  '--outfile', join(out, 'viewer/house-viewer.js')]);
run([process.execPath, 'build', 'src/ha/host-live.ts', '--format', 'esm', '--target', 'browser', '--outfile', join(out, 'viewer/house-live.js')]);
run([process.execPath, 'build', 'src/app/index.html', 'src/app/build-worker.ts', 'src/ha/panel-host.ts', '--outdir', join(out, 'studio'),
  '--target', 'browser', '--splitting', '--entry-naming', '[name].[ext]', '--minify']);
nameFirstScripts(join(out, 'studio'));      // the editor's scripts and the Swedish texts are asked for together (#910)
const lib = join(root, 'library');
if (existsSync(lib)) cpSync(lib, join(out, 'studio/library'), { recursive: true, filter: (s) => !/(^|\/)\.[^/]+$|\.ts$|\.blend/.test(s) });
// the example houses, offered when Home Assistant has no house yet (#646); examples/index.json lists them
const examples = join(root, 'examples');
if (existsSync(examples)) {
  const names = readdirSync(examples).filter((n) => existsSync(join(examples, n, 'house.yaml'))).sort();
  for (const n of names) cpSync(join(examples, n), join(out, 'studio/examples', n), { recursive: true, filter: (s) => !/(^|\/)\.[^/]+$|\.md$/.test(s) });
  writeFileSync(join(out, 'studio/examples/index.json'), JSON.stringify(names) + '\n');
}

const git = (args: string[]) => Bun.spawnSync(['git', ...args], { cwd: root }).stdout.toString().trim();
const dirty = git(['status', '--porcelain', '--', 'src', 'library', 'examples', 'package.json', 'bun.lock']) ? '+dirty' : '';
const viewerVersion = sourceVersion(read('src/viewer/index.ts'))!;
const apiVersion = sourceApiVersion(read('src/viewer/contract.ts'))!;
const manifest = {
  viewerVersion, apiVersion,
  contract: { doc: 'docs/viewer-contract.md', version: viewerVersion, api: apiVersion },
  editorCommit: git(['rev-parse', 'HEAD']) + dirty,
  files: hashFiles(out),
};
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`release ${viewerVersion} (API ${apiVersion}, ${manifest.editorCommit.slice(0, 9)}${dirty}): ${Object.keys(manifest.files).length} files in out/release/`);

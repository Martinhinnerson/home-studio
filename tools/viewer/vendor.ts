// Copy the built viewer into ha-home-studio as it vendors three (docs/viewer-contract.md section 4):
//   bun run build:viewer && bun tools/viewer/vendor.ts ../ha-home-studio/custom_components/home_studio/frontend/vendor
// (../ha-home-studio/... once that checkout is renamed)
// Bare `three` imports become ./three.module.min.js, `three/examples/jsm/.../X.js` become ./X.js (the
// add-ons that folder already holds). The README there records the commit, version, apiVersion and sha256.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '../..');
const dest = process.argv[2];
if (!dest || !existsSync(join(dest, 'three.module.min.js'))) {
  console.error('usage: bun tools/viewer/vendor.ts <ha-home-studio custom_components/home_studio/frontend/vendor dir> (it must hold three.module.min.js)');
  process.exit(2);
}
const built = join(root, 'out/viewer/house-viewer.js');
if (!existsSync(built)) { console.error('no out/viewer/house-viewer.js: run bun run build:viewer first'); process.exit(2); }
let src = readFileSync(built, 'utf8');
const missing: string[] = [];
src = src.replace(/(from\s*|import\(\s*)(["'])three(\/examples\/jsm\/[^"']+)?\2/g, (_m, pre: string, q: string, sub?: string) => {
  const file = sub ? basename(sub) : 'three.module.min.js';
  if (!existsSync(join(dest, file))) missing.push(file);
  return `${pre}${q}./${file}${q}`;
});
if (/["']three(["'/])/.test(src)) { console.error('a bare three import is left'); process.exit(1); }
if (missing.length) { console.error('the vendor folder lacks', [...new Set(missing)].join(', ')); process.exit(1); }

const { apiVersion, version } = await import(join(root, 'src/viewer/index.ts'));
const git = (args: string[]) => Bun.spawnSync(['git', ...args], { cwd: root }).stdout.toString().trim();
const commit = git(['rev-parse', '--short', 'HEAD']) + (git(['status', '--porcelain', '--', 'src/viewer', 'package.json']) ? ' + uncommitted src/viewer' : '');
const banner = `// house-viewer.js ${version} (HouseViewer API ${apiVersion}) from home-studio ${commit}. Vendored by tools/viewer/vendor.ts; do not edit.\n`;
const out = banner + src;
writeFileSync(join(dest, 'house-viewer.js'), out);
const sha = createHash('sha256').update(out).digest('hex');

const readme = join(dest, 'README.md');
const prev = existsSync(readme) ? readFileSync(readme, 'utf8') : '';
const section = `## house-viewer.js

The 3D scene (HouseViewer v1) from home-studio's \`src/viewer/\` (MIT), built with \`bun run build:viewer\` and copied
here by \`bun tools/viewer/vendor.ts\`. Its \`three\` imports are rewritten to the files in this folder. Update it
deliberately, never at run time; home-studio-card.js checks \`apiVersion\` on import.

| | |
|---|---|
| home-studio commit | ${commit} |
| version | ${version} |
| apiVersion | ${apiVersion} |
| sha256 | ${sha} |
`;
const i = prev.indexOf('## house-viewer.js');
writeFileSync(readme, (i >= 0 ? prev.slice(0, i) : prev.trimEnd() + '\n\n') + section);
console.log(`vendored house-viewer.js ${version} (API ${apiVersion}, ${commit}) sha256 ${sha}`);

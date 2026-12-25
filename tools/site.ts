// The online demo: `bun run build:site [folder]` (default out/site) writes the editor, the model library, the
// example houses and the project page (site/, as about/) as plain files. .github/workflows/pages.yml publishes it on GitHub Pages. It works in any subfolder.
// The few answers the page asks a server for (src/app/server.ts) are files here: no tasks, no Home Assistant, no palettes.
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { listExamples } from '../src/app/server.ts';
import { copyPdfjs } from '../src/app/pdfjs-server.ts';

const root = resolve(import.meta.dir, '..');

export async function buildSite(out: string): Promise<void> {
  mkdirSync(out, { recursive: true });
  const app = await Bun.build({
    entrypoints: [join(root, 'src/app/index.html'), join(root, 'src/app/build-worker.ts')],
    outdir: out, target: 'browser', minify: true, splitting: true,   // the language packs are their own files (#405)
    naming: { entry: '[name].[ext]' },
  });
  if (!app.success) throw new Error(app.logs.map(String).join('\n'));
  cpSync(join(root, 'library'), join(out, 'library'), { recursive: true, filter: (p) => !p.endsWith('.ts') });
  copyPdfjs(out);   // fetched only when a PDF is opened (#477)
  const examples = listExamples(join(root, 'examples'));
  for (const n of examples) cpSync(join(root, 'examples', n), join(out, 'examples', n), { recursive: true });
  // the project page (site/, plain files) at <out>/about/
  cpSync(join(root, 'site'), join(out, 'about'), { recursive: true });
  mkdirSync(join(out, 'api'), { recursive: true });
  const answer = (name: string, body: unknown) => writeFileSync(join(out, 'api', name), JSON.stringify(body));
  answer('examples', examples);
  answer('features', { tasks: false, ha: false });
  answer('palettes', { palettes: [], warnings: [], readOnly: true });
}

if (import.meta.main) {
  const out = resolve(process.argv[2] ?? join(root, 'out/site'));
  // Only ever clear the default folder; a named one must be new or empty.
  if (!process.argv[2]) rmSync(out, { recursive: true, force: true });
  else { mkdirSync(out, { recursive: true }); if (readdirSync(out).length) { console.error(`${out} is not empty`); process.exit(2); } }
  await buildSite(out);
  console.log(`site: ${out}`);
}

// The files of Mozilla pdf.js (#477) that the editor loads when a PDF is opened, as served under pdfjs/: exactly as
// published, never bundled, never from a CDN. The dev server answers from node_modules; the static builds copy them
// (`bun src/app/pdfjs-server.ts <folder>`, part of build:app; tools/site.ts). Node only: the page never imports this.
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { nameFirstScripts } from './first-scripts.ts';

const root = () => dirname(Bun.resolveSync('pdfjs-dist/package.json', import.meta.dir));

/** Served name under pdfjs/ -> file on disk. The "legacy" build runs in browsers a little behind. */
export function pdfjsFiles(): Map<string, string> {
  const dir = root(), out = new Map<string, string>();
  for (const f of ['pdf.min.mjs', 'pdf.worker.min.mjs']) out.set(f, join(dir, 'legacy/build', f));
  out.set('LICENSE', join(dir, 'LICENSE'));
  // cmaps (CJK text), standard fonts, image decoders and a colour profile are fetched only when a PDF needs them;
  // quickjs is pdf.js's sandbox for a PDF's own scripts, which are never run, so it is left out
  for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs'])
    for (const f of readdirSync(join(dir, folder))) if (!/quickjs/i.test(f)) out.set(`${folder}/${f}`, join(dir, folder, f));
  return out;
}

/** Copies them into `<out>/pdfjs/`. */
export function copyPdfjs(out: string): void {
  for (const [name, from] of pdfjsFiles()) {
    mkdirSync(dirname(join(out, 'pdfjs', name)), { recursive: true });
    cpSync(from, join(out, 'pdfjs', name));
  }
}

if (import.meta.main) {
  const out = resolve(process.argv[2] ?? 'out/app');
  copyPdfjs(out);
  if (existsSync(join(out, 'index.html'))) nameFirstScripts(out);      // the last step of every build but the site's own
}

// After a build of the editor (tools/site.ts, and pdfjs-server.ts for build:app and Home Assistant's panel): index.html
// names every script the editor starts with, so the browser asks for them together and not one after the other (#910).
// The Swedish texts are asked for in the same moment, by those who start in Swedish. Node only.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { words } from './lang/sv.ts';

const read = (dir: string, p: string) => readFileSync(join(dir, p), 'utf8');
/** These scripts and whatever they import at once. */
export function withImports(dir: string, from: string[]): string[] {
  const out = new Set<string>(), todo = [...from];
  for (let p = todo.pop(); p !== undefined; p = todo.pop()) {
    if (out.has(p)) continue;
    out.add(p);
    todo.push(...[...read(dir, p).matchAll(/(?:\bfrom|\bimport)\s*"\.\/([^"]+\.js)"/g)].map((m) => m[1]!));
  }
  return [...out];
}
export const holdsSwedish = (js: string): boolean => js.includes(words['Open house folder…']!) && js.includes(words['Open project archive…']!);

const asked = (dir: string, p: string): string[] => [...read(dir, p).matchAll(/\bimport\("\.\/([^"]+\.js)"\)/g)].map((m) => m[1]!);

/** The editor's scripts (what start.ts imports) and the file of the Swedish texts, in a build as `bun build --splitting`
 *  leaves it; null for a build in one piece, which has nothing to ask for ahead. */
export function startFiles(dir: string): { editor: string[]; swedish: string } | null {
  const start = [...read(dir, 'index.html').matchAll(/<script[^>]* src="\.\/([^"]+)"/g)].map((m) => m[1]!).filter((p) => p !== 'pwa.js');
  const swedish = withImports(dir, start).flatMap((p) => asked(dir, p)).find((p) => holdsSwedish(read(dir, p)));
  const editor = start.flatMap((p) => asked(dir, p)).filter((p) => p !== swedish);
  return swedish && editor.length ? { editor: withImports(dir, editor).sort(), swedish } : null;
}

export function nameFirstScripts(dir: string): void {
  const files = startFiles(dir), page = join(dir, 'index.html'), html = read(dir, 'index.html');
  if (!files) return;
  const links = files.editor.filter((p) => !html.includes(`"./${p}"`)).map((p) => `<link rel="modulepreload" crossorigin href="./${p}">`).join('');
  const swedish = `<script>if(document.documentElement.lang==='sv')document.head.append(Object.assign(document.createElement('link'),{rel:'modulepreload',crossOrigin:'',fetchPriority:'high',href:'./${files.swedish}'}))</script>`;
  // the words before the first stylesheet: a script after one waits until the stylesheet is here
  const css = html.indexOf('<link rel="stylesheet"'), scripts = html.indexOf('<script type="module"');
  if (css < html.indexOf('dataset.wordless') || scripts < css) throw new Error('index.html does not have its language script, its styles and its module script in that order');
  writeFileSync(page, html.slice(0, css) + swedish + html.slice(css, scripts) + links + html.slice(scripts));
}

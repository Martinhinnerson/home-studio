// The files of a shared view (#631): one .html with everything in it, or a folder (index.html, share.js, house.js).
// Both open from disk: only classic scripts, the model carried as text, nothing fetched but the page's own memory.
// No DOM, no node.
import { sha256 } from '../core/sha256.ts';
import { words as SV } from '../app/lang/sv.ts';
import { SHARE_LEFT_OUT, SHARE_WORDS } from '../app/share-words.ts';
import type { ShareModel } from './model.ts';

/** Marks a page this wrote: only such a file or folder is ever written over. */
export const SHARE_MARK = '<meta name="generator" content="home-studio share">';
export const WARN_BYTES = 25 * 1024 * 1024;

export function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** JSON that cannot end a script element or open an HTML comment, whatever the texts in it say. */
export function scriptJson(v: unknown): string {
  return JSON.stringify(v).replace(/[<>&\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** The bundled code, safe inside <script>: these only occur in its strings and patterns, where \/ means /. */
export const inlineScript = (js: string) => js.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\x21--');

export function shareData(model: ShareModel): Record<string, unknown> {
  return {
    name: model.name, twin: model.twin, views: model.views, glb: base64(model.glb), leftOut: SHARE_LEFT_OUT,
    sv: Object.fromEntries(SHARE_WORDS.map((w) => [w, SV[w] ?? w])),
  };
}

export const CSS = `
:root { color-scheme: light dark; --bg: #f4f2ee; --fg: #1e2126; --panel: #fff; --line: #cfcac1; --accent: #1f6f5c; --on: #fff; }
@media (prefers-color-scheme: dark) { :root { --bg: #15171a; --fg: #eceae6; --panel: #22262b; --line: #3c424a; --accent: #5cc2a7; --on: #10231e; } }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
html, body { margin: 0; height: 100%; overflow: hidden; background: var(--bg); color: var(--fg); font: 14px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
#app { display: flex; flex-direction: column; height: 100%; height: 100dvh; padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }
header { display: flex; align-items: center; gap: 8px; padding: 6px 10px; min-width: 0; }
h1 { flex: 1 1 auto; margin: 0; font-size: 17px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.badge { flex: none; border: 1px solid var(--line); border-radius: 999px; padding: 2px 9px; font-size: 12px; }
nav { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 0 10px 6px; }
.group { display: flex; gap: 6px; flex-wrap: wrap; }
button, select { font: inherit; color: inherit; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; min-height: 36px; padding: 4px 11px; max-width: 100%; }
button { cursor: pointer; }
button[aria-pressed=true] { background: var(--accent); border-color: var(--accent); color: var(--on); }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
main { position: relative; flex: 1 1 0; min-height: 0; }
#stage { position: absolute; inset: 0; }
#message { position: absolute; left: 50%; top: 40%; transform: translate(-50%, -50%); margin: 0; max-width: 90%; text-align: center; }
dialog { color: var(--fg); background: var(--panel); border: 1px solid var(--line); border-radius: 12px; max-width: min(440px, 92vw); max-height: 88vh; overflow: auto; }
dialog h2 { margin: 0 0 8px; font-size: 17px; }
.walk-bar { position: absolute; left: 8px; right: 8px; top: 8px; display: flex; align-items: center; gap: 10px; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 6px 10px; z-index: 5; }
.walk-bar span { flex: 1; font-size: 12px; }
.walk-pad { position: absolute; inset: auto 12px 12px; display: flex; justify-content: space-between; align-items: end; pointer-events: none; z-index: 5; }
.walk-stick, .walk-use { pointer-events: auto; touch-action: none; }
.walk-stick { width: 112px; height: 112px; border-radius: 50%; background: rgba(20,20,24,0.35); display: grid; place-items: center; }
.walk-stick i { width: 44px; height: 44px; border-radius: 50%; background: rgba(255,255,255,0.85); }
.walk-use.can { border-color: var(--accent); }
.aim { display: none; position: absolute; left: 50%; top: 50%; width: 6px; height: 6px; margin: -3px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 1px #000; }
.walking .aim { display: block; }
@media (max-width: 600px) { nav { gap: 5px; } .group { gap: 5px; } button, select { white-space: nowrap; padding: 4px 9px; } }
@media (max-height: 500px) and (orientation: landscape) { header { padding: 2px 10px; } h1 { font-size: 14px; }
  nav { flex-wrap: nowrap; overflow-x: auto; padding-bottom: 3px; } .group { flex-wrap: nowrap; flex: none; } nav > * { flex: none; }
  button, select { min-height: 32px; white-space: nowrap; } .walk-hint { display: none; } }
`;

function page(name: string, policy: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="referrer" content="no-referrer">
${SHARE_MARK}
<title>${escapeHtml(name)}</title>
<link rel="icon" href="data:,">
<style>${CSS}</style>
</head>
<body>
<div id="app"></div>
<noscript>This page needs JavaScript.</noscript>
${body}
</body>
</html>
`;
}

/** Nothing from anywhere but the page: the model is read back from memory (blob:), the styles are the page's own
 *  (the viewer also sets some on its elements). `scripts` says which code may run. */
const policy = (scripts: string) => `default-src 'none'; script-src ${scripts}; style-src 'unsafe-inline'; img-src data: blob:; connect-src blob:; base-uri 'none'; form-action 'none'`;

/** The policy source that lets the inlined runtime run, and nothing else. */
export const scriptHash = (runtime: string) => `'sha256-${base64(sha256(new TextEncoder().encode(inlineScript(runtime))))}'`;

export function singleFile(model: ShareModel, runtime: string): string {
  const js = inlineScript(runtime);
  return page(model.name, policy(scriptHash(runtime)),
    `<script type="application/json" id="share-data">${scriptJson(shareData(model))}</script>\n<script>${js}</script>`);
}

export function folderFiles(model: ShareModel, runtime: string): Map<string, string> {
  return new Map([
    // file: for a page opened from disk, where not every browser counts its neighbours as 'self'
    ['index.html', page(model.name, policy("'self' file:"), '<script src="house.js"></script>\n<script src="share.js"></script>')],
    ['house.js', `window.SHARE_DATA=${scriptJson(shareData(model))};\n`],
    ['share.js', runtime],
  ]);
}

export function shareFileName(name: string): string {
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^[\s.]+|[\s.]+$/g, '').slice(0, 80) || 'house';
  return `${base}-view.html`;
}

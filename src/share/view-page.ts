// view.html of the published site (#645). Its policy: its own script and the viewer's (by hash, in the frame), no
// request but to this site and, after the person presses Open, to the one linked site.
const CSS = `
:root { color-scheme: light dark; --bg: #f4f2ee; --fg: #1e2126; --panel: #fff; --line: #cfcac1; --accent: #1f6f5c; --on: #fff; --bad: #a3261b; }
@media (prefers-color-scheme: dark) { :root { --bg: #15171a; --fg: #eceae6; --panel: #22262b; --line: #3c424a; --accent: #5cc2a7; --on: #10231e; --bad: #ff9d92; } }
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: var(--bg); color: var(--fg); font: 15px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
#app { min-height: 100%; padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }
main { max-width: 460px; margin: 0 auto; padding: 24px 16px; overflow-wrap: anywhere; }
h1 { font-size: 21px; margin: 0 0 12px; }
label { display: block; margin: 16px 0 6px; }
input { display: block; width: 100%; margin-top: 4px; font: inherit; color: inherit; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; min-height: 40px; padding: 7px 10px; }
button { font: inherit; color: inherit; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; min-height: 40px; padding: 6px 18px; cursor: pointer; }
button.primary { background: var(--accent); border-color: var(--accent); color: var(--on); }
button:disabled { opacity: 0.6; }
a { color: var(--accent); }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
[role=alert] { color: var(--bad); }
.showing { display: flex; flex-direction: column; height: 100vh; height: 100dvh; }
.bar { display: flex; align-items: center; gap: 10px; padding: 5px 10px; border-bottom: 1px solid var(--line); font-size: 13px; }
.from { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bar a { flex: none; }
iframe { flex: 1; min-height: 0; width: 100%; border: 0; }
`;

/** `script` is the policy source of the viewer's inlined code (files.ts, scriptHash). */
export function viewPage(script: string): string {
  const policy = `default-src 'none'; script-src 'self' ${script}; style-src 'unsafe-inline'; img-src data: blob:; `
    + `connect-src 'self' blob: https: http://localhost:* http://127.0.0.1:*; frame-src 'none'; base-uri 'none'; form-action 'none'`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<title>Home Studio</title>
<link rel="icon" href="data:,">
<style>${CSS}</style>
</head>
<body>
<div id="app"></div>
<noscript>This page needs JavaScript.</noscript>
<script src="view.js"></script>
</body>
</html>
`;
}

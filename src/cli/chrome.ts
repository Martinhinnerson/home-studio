// The one way this repository starts and stops Chrome (browser tests via test/browser/guard.ts, the CLI preview,
// thumbnails). It exists because macOS shows a "Google Chrome quit unexpectedly" dialog for every Chrome that
// aborts or is killed hard. Rules: every launch gets its own playwright temp profile (and so its own crash
// database), crash reporting and error dialogs are off, shutdown escalates close() -> SIGTERM -> SIGKILL, and only
// ever for the process tree this launch started (found through a unique marker argument), never any other Chrome.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chromium as pw, type Browser, type LaunchOptions } from 'playwright-core';

// Chrome on macOS copies its own app bundle at every launch (MacAppCodeSignClone). With many launches at once a copy can lack
// its framework: Chrome aborts ("dyld: Library not loaded") and macOS shows the crash dialog. So that is off. The last
// --disable-features wins, so Playwright's own list is repeated here; test/chrome.test.ts fails when an upgrade changes it.
export const PLAYWRIGHT_DISABLED = [
  'AvoidUnnecessaryBeforeUnloadCheckSync', 'DestroyProfileOnBrowserClose', 'HttpsUpgrades', 'HttpsFirstBalancedModeAutoEnable', 'LensOverlay',
  'MediaRouter', 'PaintHolding', 'SuppressFullscreenFromUnfocusedView', 'ThirdPartyStoragePartitioning', 'AvoidCorsURLLoaderRestartOnRedirect',
  'TcpPortRandomizationWin', 'OptimizationHints', 'NetworkTimeServiceQuerying', 'AimEnabled', 'PreconnectToSearch',
  'msForceBrowserSignIn', 'msEdgeUpdateLaunchServicesPreferredVersion',
];
const FLAGS = ['--disable-features=' + [...PLAYWRIGHT_DISABLED, 'MacAppCodeSignClone'].join(','),
  '--enable-unsafe-swiftshader', '--disable-crash-reporter', '--disable-breakpad', '--noerrdialogs', '--no-first-run',
  '--no-default-browser-check', '--disable-background-networking', '--disable-component-update'];
const markers = new WeakMap<Browser, string>();

/** Pids of the processes whose command line has the marker, plus all their descendants. Empty if none. */
function tree(marker: string): number[] {
  const out = spawnSync('pgrep', ['-f', '--', marker], { encoding: 'utf8' }).stdout ?? '';
  const pids = out.split('\n').map(Number).filter((n) => n > 1 && n !== process.pid);
  for (let i = 0; i < pids.length; i++) {
    const kids = (spawnSync('pgrep', ['-P', String(pids[i])], { encoding: 'utf8' }).stdout ?? '').split('\n').map(Number).filter((n) => n > 1);
    for (const k of kids) if (!pids.includes(k)) pids.push(k);
  }
  return pids;
}
const signal = (pids: number[], sig: NodeJS.Signals) => { for (const p of pids) try { process.kill(p, sig); } catch { /* gone */ } };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Starts once more when the first start ran out of time: on a busy machine Chrome now and then does not come up in 30 s
 *  (#649). Any other failure, and a second one, is thrown as it is. `tidy` stops what the first start left behind. */
export async function startAgainOnTimeout<T>(start: () => Promise<T>, tidy: () => Promise<void> | void): Promise<T> {
  try { return await start(); }
  catch (e) {
    if (!/Timeout \d+ ?ms exceeded/i.test(e instanceof Error ? e.message : String(e))) throw e;
    console.error('chrome: did not start in time (a busy machine?); starting it once more');
    await tidy();
    return start();
  }
}

/** Launches Chrome (CHROME_PATH or the installed `chrome` channel). Extra args and options are merged in. */
export async function launchChrome(opts: LaunchOptions = {}): Promise<Browser> {
  // A sandboxed Codex shell has no window-server access: Chrome aborts in RegisterApplication within 50 ms and macOS shows the crash dialog.
  if (process.env.CODEX_SANDBOX === 'seatbelt' && !process.env.HS_ALLOW_SANDBOXED_CHROME)
    throw new Error('refusing to start Chrome inside the Codex seatbelt sandbox (it aborts at launch and macOS shows a crash dialog). Run this command outside the sandbox, or set HS_ALLOW_SANDBOXED_CHROME=1.');
  let marker = '';
  const { executablePath, args = [], ...rest } = opts;
  const exe = executablePath ?? process.env.CHROME_PATH;
  const b = await startAgainOnTimeout(() => {
    marker = `--hs-run=${randomUUID()}`;
    return pw.launch({ ...(exe ? { executablePath: exe } : { channel: 'chrome' }), timeout: 30000, ...rest, args: [...FLAGS, ...args, marker] });
  }, async () => {
    signal(tree(marker), 'SIGTERM');
    for (let i = 0; i < 20 && tree(marker).length; i++) await wait(250);
    signal(tree(marker), 'SIGKILL');
  });
  markers.set(b, marker);
  return b;
}

/** Graceful shutdown: close(), then SIGTERM, then SIGKILL, for this launch's processes only. Chrome disconnects within
 *  about 50 ms, but on a busy machine its last process can take over 10 s to exit, and ignores SIGTERM meanwhile (measured
 *  2026-12-23). That is not a hang: once disconnected it gets `exitMs` to go by itself, silently. A close() that has not
 *  even disconnected after `graceMs` is one, and is reported. */
export async function closeChrome(b: Browser, graceMs = 8000, exitMs = 30000): Promise<void> {
  let gone = !b.isConnected();
  b.once('disconnected', () => { gone = true; });
  let closed = false;
  void b.close().then(() => { closed = true; }, () => { closed = true; });
  const t0 = Date.now();
  while (!closed && Date.now() - t0 < (gone ? exitMs : graceMs)) await wait(25);
  const marker = markers.get(b);
  if (!marker) return;
  let left = tree(marker);
  if (!left.length) return;
  if (!closed) console.error(`chrome: ${gone ? 'did not exit' : 'close() did not finish'} in ${(gone ? exitMs : graceMs) / 1000}s; sending SIGTERM to ${left.length} process(es) of this run`);
  signal(left, 'SIGTERM');
  for (let i = 0; i < 20 && (left = tree(marker)).length; i++) await wait(250);
  if (left.length) { console.error(`chrome: ${left.length} process(es) ignored SIGTERM; sending SIGKILL`); signal(left, 'SIGKILL'); }
}

/** Synchronous last resort for a process 'exit' handler: SIGTERM whatever of this launch is still running. */
export function terminateChromeSync(b: Browser): void {
  const m = markers.get(b);
  if (m) signal(tree(m), 'SIGTERM');
}

// The shared launcher for every browser test (bun test/browser/<name>.ts). Import `chromium` from here
// instead of playwright-core: it launches installed Chrome (or CHROME_PATH) and adds what no test may
// lack, so a test can never hang:
//   - an overall deadline (TEST_DEADLINE_MS, default 120000; `deadline(ms)` raises it for a long file);
//   - a per-step limit (STEP_TIMEOUT_MS, default 30000) on every page call (goto, evaluate, click,
//     waitForFunction, screenshot ...), and as the default timeout of locators and waits;
//     a call that names a longer limit of its own (`{ timeout: 60_000 }`) keeps it;
//   - on a timeout it prints which step hung (the last page calls), closes Chrome and the servers
//     registered with `track()`, and exits 1. SIGINT and SIGTERM do the same cleanup.
// Servers (Bun.serve, serveEditor, the fake HA) are registered with `track(server)`; `serveEditor` here is
// the same function, already tracked.
import '../no-home.ts';      // first: never the Home Assistant or settings saved on this computer
import type { Browser, BrowserContext, LaunchOptions, Page } from 'playwright-core';
import { closeChrome, launchChrome, terminateChromeSync } from '../../src/cli/chrome.ts';
import { serveEditor as serve } from '../../src/app/server.ts';

const num = (v: string | undefined, d: number) => (v && Number(v) > 0 ? Number(v) : d);
let STEP = num(process.env.STEP_TIMEOUT_MS, 30000);
let limit = num(process.env.TEST_DEADLINE_MS, 120000);
const started = Date.now();
/** BROWSER_STEPS=500: print every page call that took that many ms or more, to see where a suite's time goes. */
const SLOW = num(process.env.BROWSER_STEPS, 0);
const browsers = new Set<Browser>();
const stoppers = new Set<() => unknown>();
const recent: string[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let closing = false;

const note = (s: string) => { recent.push(`${((Date.now() - started) / 1000).toFixed(1)}s ${s}`); if (recent.length > 8) recent.shift(); };
const short = (a: unknown[]) => a.map((x) => (typeof x === 'string' ? x : typeof x === 'function' ? String(x).replace(/\s+/g, ' ') : JSON.stringify(x) ?? String(x))).join(', ').slice(0, 140);

/** The per-step limit for a file whose single steps are slow (software-rendered WebGL frames). The env var wins. */
export function stepTimeout(ms: number): void {
  if (!process.env.STEP_TIMEOUT_MS) STEP = ms;
}
/** Raises or lowers the overall deadline (from the process start) for a file that legitimately runs long. */
export function deadline(ms: number): void {
  if (process.env.TEST_DEADLINE_MS) return;
  limit = ms;
  arm();
}
function arm(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => bail(`overall deadline of ${limit / 1000}s exceeded (TEST_DEADLINE_MS)`), Math.max(1, started + limit - Date.now()));
  timer.unref?.();
}

/** Registers a server (anything with stop()) or a cleanup function to run on exit, timeout or signal. */
export function track<T extends { stop(force?: boolean): unknown } | (() => unknown)>(s: T): T {
  stoppers.add(typeof s === 'function' ? s : () => s.stop(true));
  return s;
}
// Hot reload is always off in tests: a file event from the checkout (macOS delivers them late) would reload the page mid-test.
// No browser test may ask a real AI (it costs the owner's usage and leaves this computer): Claude and Codex are off
// unless a test gives its own options, and claude then still needs a `bin` of the test's own.
const NO_CLAUDE = { bin: '/nonexistent/claude' };
export const serveEditor = ((houses: Parameters<typeof serve>[0], port = 0, dev = false, tasksDir?: string, _hmr?: boolean, options: Parameters<typeof serve>[5] = {}) =>
  track(serve(houses, port, dev, tasksDir, false, { ...options, agent: { codex: false, ...options.agent, claude: { ...NO_CLAUDE, ...options.agent?.claude } } }))) as typeof serve;

async function cleanup(): Promise<void> {
  if (closing) return;
  closing = true;
  for (const f of stoppers) try { await f(); } catch { /* already stopped */ }
  await Promise.allSettled([...browsers].map((b) => closeChrome(b)));   // close(), then SIGTERM, then SIGKILL of this run's own Chrome
}
async function bail(why: string): Promise<never> {
  console.error(`\nBROWSER TEST TIMEOUT: ${process.argv[1]?.split('/').pop()}: ${why}\nlast steps:\n  ${recent.join('\n  ') || '(none yet)'}`);
  await cleanup();
  process.exit(1);
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => { cleanup().finally(() => process.exit(130)); });
process.on('exit', () => { for (const f of stoppers) try { f(); } catch { /* ignore */ } for (const b of browsers) terminateChromeSync(b); });
arm();

const TIMED = new Set(['goto', 'evaluate', 'evaluateHandle', 'waitForFunction', 'waitForSelector', 'waitForLoadState', 'waitForURL', 'waitForResponse',
  'waitForRequest', 'waitForEvent', 'click', 'dblclick', 'fill', 'press', 'type', 'hover', 'check', 'uncheck', 'selectOption', 'setInputFiles', 'dispatchEvent',
  'focus', 'screenshot', 'reload', 'goBack', 'setViewportSize', 'content', 'textContent', 'innerText', 'innerHTML', 'inputValue', 'getAttribute', 'isVisible',
  'isChecked', 'isDisabled', 'isEnabled', '$', '$$', '$eval', '$$eval', 'waitForTimeout', 'close', 'newPage']);

function guardPage<T extends object>(p: T, label: string): T {
  return new Proxy(p, {
    get(t, k, r) {
      const v = Reflect.get(t, k, t);
      if (typeof k !== 'string' || typeof v !== 'function') return v;
      if (!TIMED.has(k)) return v.bind(t);
      return (...args: unknown[]) => {
        const what = `${label}.${k}(${short(args)})`;
        note(what);
        const t0 = Date.now(), call = v.apply(t, args);
        if (!call || typeof call.then !== 'function') return call;
        // a call that names a longer limit of its own (`{ timeout: 60_000 }`) gets it: the step limit used to cut such a wait at 30 s,
        // which under load ended waits that were still on their way (a covering eased frame by frame in software WebGL, #943)
        const own = Math.max(0, ...args.map((a) => (a && typeof a === 'object' ? Number((a as { timeout?: unknown }).timeout) || 0 : 0)));
        const ms = Math.max(own && own + 5000, k === 'waitForTimeout' ? STEP + (Number(args[0]) || 0) : STEP + (k === 'goto' || k === 'screenshot' ? STEP : 0));
        let to: ReturnType<typeof setTimeout>;
        const stuck = new Promise<never>((_, rej) => { to = setTimeout(() => rej(new Error(`step timed out after ${ms}ms: ${what}`)), ms); });
        return Promise.race([call, stuck]).then((x) => x, async (e) => {
          if (/step timed out/.test(String(e?.message))) bail(`step hung: ${what}`);
          // a wait for the editor that times out: say why the editor refused the file (studio.ed.error, #128)
          if (k === 'waitForFunction' && /Timeout|timeout/.test(String(e?.message))) {
            const why = await Promise.race([(t as any).evaluate(() => (window as any).studio?.ed?.error ?? null).catch(() => null), new Promise((r) => setTimeout(() => r(null), 2000))]);
            if (why) e.message += `\neditor error (studio.ed.error): ${why}`;
          }
          throw e;
        }).finally(() => { clearTimeout(to); if (SLOW && Date.now() - t0 >= SLOW) console.error(`step ${((Date.now() - t0) / 1000).toFixed(1)}s at ${((t0 - started) / 1000).toFixed(1)}s: ${what}`); });
      };
    },
  });
}
function guardContext(c: BrowserContext): BrowserContext {
  c.setDefaultTimeout(STEP);
  c.setDefaultNavigationTimeout(STEP * 2);
  return new Proxy(c, {
    get(t, k) {
      const v = Reflect.get(t, k, t);
      if (k === 'newPage') return async (...a: unknown[]) => guardPage(await (v as any).apply(t, a), 'page');
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
}
/** The editor follows the browser's language (#701) and the tests read English, whatever this computer is set to. A test
 *  that is about another language gives its own `locale`. */
const english = (o: unknown) => ({ locale: 'en-US', ...(o as object | undefined) });
function guardBrowser(b: Browser): Browser {
  browsers.add(b);
  return new Proxy(b, {
    get(t, k) {
      const v = Reflect.get(t, k, t);
      if (k === 'newPage') return async (...a: unknown[]) => { const c = guardContext(await t.newContext(english(a[0]) as never)); return c.newPage(); };
      if (k === 'newContext') return async (...a: unknown[]) => guardContext(await (v as any).call(t, english(a[0])));
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
}

/** Chrome as the tests use it: CHROME_PATH or the installed Chrome channel, headless, swiftshader WebGL. */
export const chromium = {
  async launch(opts: LaunchOptions = {}): Promise<Browser> {
    note('chromium.launch');
    return guardBrowser(await launchChrome(opts));
  },
};
export type { Browser, Page };

// The first visit to the online editor, on a line of a known speed: `bun run perf:visit [--line slow|normal|none]`
// (docs/performance.md, Opening). Builds the site as `bun run build:site` does, serves it as GitHub Pages does (gzip, kept for ten
// minutes) through a line with a set speed and delay, and opens it in headless Chrome with nothing kept. Prints when the page, the
// editor and the house were there, and what had been fetched by then: files, bytes over the line, and what came twice.
// The line is held here and not by Chrome, whose own throttling leaves the service worker's fetches out.
// Options: --example <name> (default small-villa; `none`: the start page), --app <checkout> (another commit's site),
// --language <en|sv> (the browser's, default en),
// --runs <n> (default 1; the one whose house was there first is shown), --again (the second visit too), --json <file>.
// Counts and bytes can be compared from run to run; times only between runs of the same minutes. Never from a sandboxed shell.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { loadavg, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium, deadline, stepTimeout, track } from '../test/browser/guard.ts';

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf('--' + name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const flag = (name: string) => { const i = args.indexOf('--' + name); if (i >= 0) args.splice(i, 1); return i >= 0; };
/** bits a second, and the delay of each answer. slow: what Lighthouse calls slow 4G; normal: an ordinary home line. */
export const LINES = { slow: { bits: 1.6e6, wait: 150 }, normal: { bits: 20e6, wait: 40 }, none: { bits: Infinity, wait: 0 } };
const lineName = (opt('line') ?? 'slow') as keyof typeof LINES, line = LINES[lineName];
if (!line) { console.error(`--line is one of ${Object.keys(LINES).join(', ')}`); process.exit(2); }
const example = opt('example') ?? 'small-villa', runs = Number(opt('runs') ?? 1), again = flag('again'), jsonOut = opt('json'), language = opt('language') ?? 'en';
const app = resolve(opt('app') ?? join(import.meta.dir, '..'));
deadline(Number(process.env.TEST_DEADLINE_MS ?? 280000));
stepTimeout(120000);

const { buildSite } = await import(join(app, 'tools/site.ts')) as typeof import('./site.ts');
const out = mkdtempSync(join(tmpdir(), 'hs-visit-'));
track(() => rmSync(out, { recursive: true, force: true }));
await buildSite(out, { offline: true });

interface Sent { path: string; at: number; done: number; bytes: number }
let sent: Sent[] = [], t0 = 0, free = 0;
const packed = new Map<string, Uint8Array<ArrayBuffer>>();
const BASE = '/home-studio/';
const server = track(Bun.serve({
  port: 0, hostname: '127.0.0.1', idleTimeout: 255,
  async fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname), rel = path.slice(BASE.length) || 'index.html';
    const f = path.startsWith(BASE) && !path.includes('..') ? Bun.file(join(out, rel)) : null;
    if (!f || !await f.exists()) return new Response('not found', { status: 404 });
    let body = packed.get(rel);
    if (!body) packed.set(rel, body = new Uint8Array(gzipSync(new Uint8Array(await f.arrayBuffer()))));
    const entry: Sent = { path: rel, at: performance.now() - t0, done: Infinity, bytes: body.length };
    sent.push(entry);
    const bytes = body, PIECE = 16384;
    await Bun.sleep(line.wait);
    let i = 0;
    return new Response(new ReadableStream({
      async pull(c) {
        const piece = bytes.subarray(i, i + PIECE);
        if (line.bits < Infinity) {      // one line for everything: each piece waits for those before it
          const now = performance.now();
          free = Math.max(free, now) + piece.length * 8 / line.bits * 1000;
          await Bun.sleep(Math.max(0, free - now));
        }
        c.enqueue(piece);
        i += PIECE;
        if (i >= bytes.length) { entry.done = performance.now() - t0; c.close(); }
      },
    }), { headers: { 'content-type': f.type, 'content-encoding': 'gzip', 'cache-control': 'max-age=600' } });
  },
}));

/** Before the page's own scripts: the first frame in which each thing is there. */
const WATCH = () => {
  const w = window as any, seen: Record<string, number> = w.__seen = {};
  const look = () => {
    const now = performance.now(), ed = w.studio?.ed;
    if (document.querySelector('#toolbar')) seen.page ??= now;
    if (document.querySelector('#toolbar') && getComputedStyle(document.body).visibility !== 'hidden' && [...document.styleSheets].length) seen.texts ??= now;      // to be read, in Swedish when that is the language (#910)
    if (ed) seen.editor ??= now;
    if (ed?.lastBuild && ed.vp.model.children.length) seen.house ??= now;
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
};
type Visit = { seen: Record<string, number>; offline: number; sent: Sent[]; requests: number };
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
const url = `http://127.0.0.1:${server.port}${BASE}${example === 'none' ? '' : `?example=${example}`}`;
const visits: Record<string, Visit[]> = { first: [], ...(again ? { second: [] } : {}) };
try {
  for (let run = 0; run < runs; run++) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: language });
    for (const kind of Object.keys(visits)) {
      const page = await ctx.newPage();
      page.on('pageerror', (e) => console.error('page error:', e.message));
      await page.addInitScript(WATCH);
      sent = [];
      t0 = performance.now();
      await page.goto(url, { waitUntil: 'commit' });
      await page.waitForFunction((n) => { const w = window as any; return w.__seen?.editor && (n === 'none' || w.__seen.house); }, example, { timeout: 115000 });
      const requests = await page.evaluate(() => performance.getEntriesByType('resource').length);
      await page.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, { timeout: 115000 });      // everything is kept
      const offline = performance.now() - t0;
      visits[kind]!.push({ seen: await page.evaluate(() => ({ ...(window as any).__seen })), offline, sent: [...sent], requests });
      await page.close();
    }
    await ctx.close();
  }
} finally { await browser.close(); server.stop(true); }

const kb = (n: number) => `${Math.round(n / 1024)} kB`;
console.log(`line: ${lineName}${line.bits < Infinity ? ` (${line.bits / 1e6} Mbit/s, ${line.wait} ms)` : ''}, ${example === 'none' ? 'the start page' : `examples/${example}`}, ${language}, load average ${loadavg().map((x) => x.toFixed(1)).join(' ')}`);
for (const [kind, all] of Object.entries(visits)) {
  const last = (v: Visit) => v.seen.house ?? v.seen.editor!;
  const v = all.sort((a, b) => last(a) - last(b))[0]!, by = last(v);
  const before = v.sent.filter((s) => s.done <= by), twice = v.sent.filter((s, i) => v.sent.findIndex((x) => x.path === s.path) < i);
  const under = v.sent.filter((s) => s.at < by && s.done > by), sum = (l: Sent[]) => l.reduce((n, s) => n + s.bytes, 0);
  console.log(`${kind} visit: ${Object.entries(v.seen).map(([k, t]) => `${k} ${Math.round(t)} ms`).join(', ')}, works offline ${Math.round(v.offline)} ms`);
  console.log(`  over the line before the ${v.seen.house ? 'house' : 'editor'}: ${before.length} files, ${kb(sum(before))}; under way then ${under.length} files, ${kb(sum(under))}; whole visit ${v.sent.length} files, ${kb(sum(v.sent))}; more than once ${twice.length} files, ${kb(sum(twice))}`);
  console.log('  largest before it: ' + [...before].sort((a, b) => b.bytes - a.bytes).slice(0, 8).map((s) => `${s.path} ${kb(s.bytes)} ${Math.round(s.at)}-${Math.round(s.done)}`).join(', '));
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ line: lineName, example, visits }, null, 1));

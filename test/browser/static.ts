// A static build of the editor (bun run build:app -> out/app/) builds the model in the worker:
// bun test/browser/static.ts (installed Chrome or CHROME_PATH). Serves out/app with plain files, no editor server.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const root = join(import.meta.dir, '../..');
const build = Bun.spawnSync(['bun', 'run', 'build:app'], { cwd: root });
assert.equal(build.exitCode, 0, build.stderr.toString());
const app = join(root, 'out/app'), house = join(import.meta.dir, '../fixtures/editor');
const file = async (p: string) => { const f = Bun.file(p); return (await f.exists()) ? new Response(f) : new Response('not found', { status: 404 }); };
const server = Bun.serve({
  port: 0, hostname: '127.0.0.1',
  fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname);
    if (path === '/api/examples') return Response.json(['workshop']);
    if (path.startsWith('/examples/workshop/')) return file(join(house, path.slice('/examples/workshop/'.length)));
    if (path.includes('..')) return new Response('no', { status: 400 });
    return file(join(app, path === '/' ? 'index.html' : path));
  },
});
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await browser.newPage();
  const errors: string[] = [], workers: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('worker', w => workers.push(w.url()));
  await page.goto(`http://127.0.0.1:${server.port}/?example=workshop&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready || (window as any).studio?.ed.error);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.error ?? null), null);
  assert(workers.some(u => u.endsWith('/build-worker.js')), 'the static build starts build-worker.js: ' + workers.join());
  assert.deepEqual(errors, []);
  console.log('Static build uses the worker:', workers.join());
} finally { await browser.close(); server.stop(true); }

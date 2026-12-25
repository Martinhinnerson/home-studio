// Publish and Published versions on a phone (#665, #666): the editor in the panel's iframe at 390x844 (Home Assistant
// narrow), a stand-in for the panel page around it, and the fake HA behind it (slowed, failing or refusing on demand).
// bun test/browser/panel-publish-phone.ts (installed Chrome or CHROME_PATH). Never a real Home Assistant.
import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sensorHouse } from '../ha-files-fixture.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';
import { chromium, track } from './guard.ts';

const root = join(import.meta.dir, '../..');
const out = mkdtempSync(join(tmpdir(), 'hs-phone-'));
track(() => rmSync(out, { recursive: true, force: true }));
const built = Bun.spawnSync([process.execPath, 'build', 'src/app/index.html', 'src/app/build-worker.ts', 'src/ha/panel-host.ts', '--outdir', join(out, 'studio'),
  '--target', 'browser', '--splitting', '--entry-naming', '[name].[ext]'], { cwd: root });
assert.equal(built.exitCode, 0, built.stderr.toString());
const ha = track(startFakeHa(FAKE_TOKEN, { studio: true }));
const studio = ha.studio;
const ctl = { down: false, slow: 0 };
const PANEL = `<!doctype html><title>panel</title><style>body{margin:0}</style><iframe id="f" src="/studio/index.html?host=ha" style="width:390px;height:844px;border:0"></iframe><script>
const f = document.getElementById('f');
addEventListener('message', async (e) => {
  const m = e.data;
  if (e.source !== f.contentWindow || m?.hs !== 'req') return;
  if (m.op === 'hello' || m.op === 'menu') { e.source.postMessage({ hs: 'res', id: m.id, ok: true, result: m.op === 'hello' ? { narrow: true } : null }, location.origin); return; }
  let r;
  try {
  if (m.op === 'publish') {
    const form = new FormData();
    for (const [name, blob] of Object.entries(m.files)) form.append(name, blob, name);
    for (const [k, v] of Object.entries(m.fields)) form.append(k, v);
    r = await fetch('/panel/publish', { method: 'POST', body: form });
  } else r = await fetch('/panel/ws', { method: 'POST', body: JSON.stringify(m.msg) });
  } catch (err) { e.source.postMessage({ hs: 'res', id: m.id, ok: false, error: { code: 'not_ready', message: 'Home Assistant is not ready yet' } }, location.origin); return; }
  const body = await r.json();
  e.source.postMessage({ hs: 'res', id: m.id, ok: r.ok, ...(r.ok ? { result: body } : { error: { code: body.code || body.reason || (r.status === 409 ? 'stale' : 'publish'), message: body.message, ...(body.reason ? { reason: body.reason } : {}) } }) }, location.origin);
});
</script>`;
const server = track(Bun.serve({
  port: 0, hostname: '127.0.0.1',
  async fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname);
    if (path === '/') return new Response(PANEL, { headers: { 'content-type': 'text/html' } });
    if (path.startsWith('/panel/') && ctl.down) return Response.json({ message: 'Home Assistant is not ready yet', code: 'not_ready' }, { status: 503 });
    if (path.startsWith('/panel/') && ctl.slow) await Bun.sleep(ctl.slow);
    if (path === '/panel/ws') {
      const msg = await req.json() as any;
      if (msg.type === 'home_studio/studio/draft') {
        if (studio.draft.text !== null) return Response.json({ ...studio.draft, saved_at: 'x', source: 'draft' });
        const y = studio.active && studio.versions.get(studio.active.version)?.files.get('house.yaml');
        return Response.json({ text: y ? new TextDecoder().decode(y) : null, revision: studio.draft.revision, saved_at: null, source: y ? 'published' : 'none' });
      }
      if (msg.type === 'home_studio/studio/save') {
        if (msg.revision !== studio.draft.revision) return Response.json({ message: 'The draft was saved elsewhere' }, { status: 409 });
        studio.draft = { text: msg.text!, revision: studio.draft.revision + 1 };
        return Response.json({ revision: studio.draft.revision, saved_at: 'x' });
      }
      if (msg.type === 'home_studio/studio/activate') { const v = studio.versions.get(msg.version); studio.active = { version: msg.version, at: v!.at }; return Response.json(studio.active); }
      if (msg.type === 'home_studio/studio/versions') return Response.json({ active: studio.active?.version ?? null, previous: null, versions: [...studio.versions].map(([version, v]) => ({ version, at: v.at, revision: v.revision, files: Object.fromEntries([...v.files.keys()].map((n) => [n, {}])), ...(version === 'v-old' ? { by: 'Anna', summary: 'Villa, 2 floors, 9 rooms' } : {}) })) });
      return Response.json({ message: `not faked: ${msg.type}` }, { status: 400 });
    }
    if (path === '/panel/publish') return fetch(`${ha.url}/api/home_studio/publish`, { method: 'POST', body: await req.formData(), headers: { authorization: `Bearer ${FAKE_TOKEN}` } });
    if (path.includes('..') || !path.startsWith('/studio/')) return new Response('not found', { status: 404 });
    if (path === '/studio/examples/index.json') return Response.json(['bungalow', 'small-villa']);
    if (path.startsWith('/studio/library/')) return new Response(Bun.file(join(root, path.slice('/studio/'.length))));
    if (path.startsWith('/studio/examples/')) return new Response(Bun.file(join(root, path.slice('/studio/'.length))));
    const file = Bun.file(join(out, path));
    if (!(await file.exists())) return new Response('not found', { status: 404 });
    if (path === '/studio/index.html') return new Response((await file.text()).replace('</body>', '<script type="module" src="panel-host.js"></script></body>'), { headers: { 'content-type': 'text/html' } });
    return new Response(file);
  },
}));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const frame = page.frameLocator('#f');
  const inFrame = <T>(fn: any, arg?: any) => page.frames().find((f) => f.url().includes('/studio/'))!.evaluate(fn, arg) as Promise<T>;
  const bar = frame.locator('.ha-progress');
  studio.draft = { text: sensorHouse(), revision: 1 };
  const enc = (s: string) => new TextEncoder().encode(s);
  studio.versions.set('v-old', { at: new Date(Date.now() - 86_400_000).toISOString(), revision: 1, files: new Map([['house.yaml', enc('house: a\n')]]) });
  studio.versions.set('v-now', { at: new Date().toISOString(), revision: 2, files: new Map([['house.yaml', enc('house: b\n')]]) });
  studio.active = { version: 'v-now', at: new Date().toISOString() } as any;
  await page.goto(`http://127.0.0.1:${server.port}/`);
  await frame.locator('.ha-publish').waitFor({ state: 'attached' });
  await frame.locator('.ha-host-status').filter({ hasText: /Draft in Home Assistant/ }).waitFor({ state: 'attached' });
  assert.equal(await inFrame(() => (document.querySelector('.ha-host-status') as HTMLElement).offsetParent), null, 'the status line is hidden at 390 px, as the task says');

  // slow publish: each step shows on the bar, with a spinner, and the outcome stays
  ctl.slow = 1200;
  await inFrame(() => { (window as any).studio.ed.dirty = true; });
  await frame.locator('.ha-publish').click();
  await bar.waitFor({ state: 'visible' });
  assert.match(await bar.innerText(), /Saving draft…|Building…|Publishing…/);
  assert(await frame.locator('.ha-publish.busy').count() === 1, 'the publish button shows it is busy');
  assert.equal(await frame.locator('.ha-progress .ha-spin').isVisible(), true, 'spinner on the bar');
  await frame.locator('.ha-progress', { hasText: /^Publishing…/ }).waitFor({ state: 'visible', timeout: 30000 });
  await frame.locator('.ha-progress.ok').waitFor({ state: 'visible', timeout: 30000 });
  assert.match(await bar.innerText(), /Published /);
  await page.waitForTimeout(6000);
  assert.equal(await bar.isVisible(), true, 'the outcome stays after the toast is gone');
  await frame.locator('.ha-progress-x').click();
  assert.equal(await bar.isVisible(), false, 'dismissed');
  ctl.slow = 0;

  // a failure stays, with Retry
  studio.fail = 'fail';
  await frame.locator('.ha-publish').click();
  await frame.locator('.ha-progress.fail').waitFor({ state: 'visible', timeout: 30000 });
  assert.match(await bar.innerText(), /could not store the new version/);
  await page.waitForTimeout(6000);
  assert.equal(await bar.isVisible(), true, 'a failure stays until dismissed');
  const before = studio.posts.length;
  studio.fail = null;
  await frame.locator('.ha-progress button', { hasText: 'Retry' }).click();
  await frame.locator('.ha-progress.ok').waitFor({ state: 'visible', timeout: 30000 });
  assert(studio.posts.length > before, 'Retry published again');

  // saved elsewhere: Reload draft on the bar
  studio.draft = { text: studio.draft.text + '\n', revision: studio.draft.revision + 1 };
  await inFrame(() => { (window as any).studio.ed.dirty = true; });
  await frame.locator('.ha-publish').click();
  await frame.locator('.ha-progress.fail').waitFor({ state: 'visible', timeout: 30000 });
  assert.equal(await frame.locator('.ha-progress button', { hasText: 'Reload draft' }).isVisible(), true);
  await frame.locator('.ha-progress-x').click();

  // Published versions: the app's dialog, fits 390 px, time, who, summary, small id, the current one marked
  await frame.locator('#file-button').click();
  await frame.getByRole('menuitem', { name: 'Published versions' }).click();
  const dlg = frame.locator('dialog.ha-versions-dialog');
  await dlg.waitFor({ state: 'visible' });
  const box = await dlg.boundingBox();
  assert(box && box.x >= 0 && box.x + box.width <= 390, `dialog fits 390 px: ${JSON.stringify(box)}`);
  assert.equal(await dlg.locator('li').count(), studio.versions.size);
  const text = await dlg.innerText();
  assert(text.includes('Anna') && text.includes('Villa, 2 floors, 9 rooms'), text);
  assert(text.includes('yesterday'), text);
  assert.equal(await dlg.locator('li.current .ha-v-badge').count(), 1, 'the current one is marked');
  const current = studio.active!.version;
  assert.equal(await dlg.locator('li.current .ha-v-id').innerText(), current);
  assert.equal(await inFrame(() => (document.querySelector('.ha-v-id') as HTMLElement).getBoundingClientRect().height < 20), true, 'the id is small');
  // Use asks first; Cancel leaves the dashboards alone
  await dlg.locator('li', { hasText: 'v-old' }).locator('button').click();
  const ask = frame.locator('dialog[data-ask-dialog]');
  await ask.waitFor({ state: 'visible' });
  assert.match(await ask.innerText(), /Your draft stays as it is/);
  await ask.locator('[data-ask=cancel]').click();
  assert.equal(studio.active!.version, current, 'nothing switched without a yes');
  await dlg.locator('li', { hasText: 'v-old' }).locator('button').click();
  await ask.locator('[data-ask=ok]').click();
  await frame.locator('.ha-progress.ok').waitFor({ state: 'visible' });
  assert.equal(studio.active!.version, 'v-old');
  assert.match(await bar.innerText(), /draft may be newer/);
  await dlg.waitFor({ state: 'detached', timeout: 10_000 });   // the dialog closes (it may go just after the bar shows)
  assert.deepEqual(errors, []);
  console.log('Publish progress and the versions dialog work at 390 px');
} finally { await browser.close(); server.stop(true); ha.stop(); }

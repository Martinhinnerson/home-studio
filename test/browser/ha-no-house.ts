// The Home Assistant panel with no house in Home Assistant (#646): the start card says so and offers the choices, and
// a blank house is never saved to the draft or published by itself, also after a reload and with a house left in this
// browser's drafts. A publish Home Assistant refuses (409 with a reason, #647) says why, with Cancel the default and
// "Publish anyway" (sent again with force=true), never offered for an empty house. The built editor in the panel's iframe, a stand-in for the panel page, and the fake HA behind it.
// bun test/browser/ha-no-house.ts (installed Chrome or CHROME_PATH). Never a real Home Assistant.
import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sensorHouse } from '../ha-files-fixture.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';
import { chromium, track } from './guard.ts';

const root = join(import.meta.dir, '../..');
const out = mkdtempSync(join(tmpdir(), 'hs-nohouse-'));
track(() => rmSync(out, { recursive: true, force: true }));
const built = Bun.spawnSync([process.execPath, 'build', 'src/app/index.html', 'src/app/build-worker.ts', 'src/ha/panel-host.ts', '--outdir', join(out, 'studio'),
  '--target', 'browser', '--splitting', '--entry-naming', '[name].[ext]'], { cwd: root });
assert.equal(built.exitCode, 0, built.stderr.toString());

const ha = track(startFakeHa(FAKE_TOKEN, { studio: true }));
const studio = ha.studio;

// the panel's side of the protocol, as ha-home-studio's home-studio-panel.js answers it: a refused publish has the
// integration's reason (#647) as its code, else 'stale' for a 409
const PANEL = `<!doctype html><title>panel</title><iframe id="f" src="/studio/index.html?host=ha" style="width:1200px;height:800px"></iframe><script>
const f = document.getElementById('f');
addEventListener('message', async (e) => {
  const m = e.data;
  if (e.source !== f.contentWindow || m?.hs !== 'req') return;
  if (m.op === 'hello' || m.op === 'menu') { e.source.postMessage({ hs: 'res', id: m.id, ok: true, result: m.op === 'hello' ? { narrow: false } : null }, location.origin); return; }
  let r;
  if (m.op === 'publish') {
    const form = new FormData();
    for (const [name, blob] of Object.entries(m.files)) form.append(name, blob, name);
    for (const [k, v] of Object.entries(m.fields)) form.append(k, v);
    r = await fetch('/panel/publish', { method: 'POST', body: form });
  } else r = await fetch('/panel/ws', { method: 'POST', body: JSON.stringify(m.msg) });
  const body = await r.json();
  e.source.postMessage({ hs: 'res', id: m.id, ok: r.ok, ...(r.ok ? { result: body } : { error: { code: body.reason || (r.status === 409 ? 'stale' : 'publish'), message: body.message, ...(body.reason ? { reason: body.reason } : {}) } }) }, location.origin);
});
</script>`;

const server = track(Bun.serve({
  port: 0, hostname: '127.0.0.1',
  async fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname);
    if (path === '/') return new Response(PANEL, { headers: { 'content-type': 'text/html' } });
    if (path === '/panel/ws') {        // the integration's draft, as ha-fake.ts keeps it
      const msg = await req.json() as { type: string; text?: string; revision?: number };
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
      if (msg.type === 'home_studio/studio/versions') return Response.json({ active: studio.active?.version ?? null, previous: null, versions: [...studio.versions].map(([version, v]) => ({ version, at: v.at, revision: v.revision, files: Object.fromEntries([...v.files.keys()].map((n) => [n, {}])) })) });
      return Response.json({ message: `not faked: ${msg.type}` }, { status: 400 });
    }
    if (path === '/panel/publish') return fetch(`${ha.url}/api/home_studio/publish`, { method: 'POST', body: await req.formData(), headers: { authorization: `Bearer ${FAKE_TOKEN}` } });
    if (path.includes('..') || !path.startsWith('/studio/')) return new Response('not found', { status: 404 });
    // the example houses, as tools/viewer/release.ts puts them beside the editor
    if (path === '/studio/examples/index.json') return Response.json(['bungalow', 'small-villa']);
    if (path.startsWith('/studio/examples/')) return new Response(Bun.file(join(root, path.slice('/studio/'.length))));
    const file = Bun.file(join(out, path));
    if (!(await file.exists())) return new Response('not found', { status: 404 });
    if (path === '/studio/index.html') return new Response((await file.text()).replace('</body>', '<script type="module" src="panel-host.js"></script></body>'), { headers: { 'content-type': 'text/html' } });
    return new Response(file);
  },
}));

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const frame = page.frameLocator('#f');
  const inFrame = <T>(fn: () => T) => page.frames().find((f) => f.url().includes('/studio/'))!.evaluate(fn);
  const hasDoc = () => inFrame(() => !!(window as any).studio.ed.doc);
  const status = (text: string | RegExp) => frame.locator('.ha-host-status', { hasText: text }).waitFor();
  const openPanel = async () => {
    await page.goto(`http://127.0.0.1:${server.port}/`);
    await status(/./);
  };
  const noHouse = async () => {
    await status('No editable house in Home Assistant yet');
    await frame.locator('.ha-no-house', { hasText: 'The dashboard keeps its current model until you Publish.' }).waitFor();
    await frame.locator('#start-examples [data-example=bungalow]').waitFor();
    for (const choice of ['#new-house', '#start-open', '#start-examples-head']) assert(await frame.locator(choice).isVisible(), `${choice} offered`);
    assert.equal(await frame.locator('#empty h2:visible').count(), 1, 'one heading: no editable house');
    assert.equal(await hasDoc(), false, 'no house is opened by itself');
  };
  const nothingSent = () => {
    assert.equal(studio.draft.text, null, 'no draft saved');
    assert.equal(studio.posts.length, 0, 'nothing published');
  };

  // Home Assistant has no house: the start card says so, and neither Save nor Publish sends anything
  await openPanel();
  await noHouse();
  await frame.locator('.ha-publish').click();
  await frame.locator('#toast', { hasText: 'Nothing to publish yet' }).waitFor();
  await frame.locator('body').press('Control+s');
  await page.waitForTimeout(300);
  nothingSent();

  // a house left in this browser's drafts is offered on the card, never opened (or saved) by itself, also after a reload
  await inFrame(() => new Promise<void>((done, fail) => {
    const r = indexedDB.open('home-studio');
    r.onerror = () => fail(r.error);
    r.onsuccess = () => {
      const tx = r.result.transaction('autosave', 'readwrite');
      tx.objectStore('autosave').put({ id: 'left', text: 'house: Left over\nfloors:\n  - id: g\n    z: 0\n', name: 'house.yaml', label: 'Left over', time: Date.now() }, 'left');
      tx.oncomplete = () => done();
      tx.onerror = () => fail(tx.error);
    };
  }));
  await openPanel();
  await noHouse();
  await frame.locator('#restore [data-draft=left] [data-act=restore]').waitFor();
  await frame.locator('.ha-publish').click();
  await page.waitForTimeout(300);
  nothingSent();
  // restoring it is a choice: it opens, and is still not in Home Assistant until saved or published
  await frame.locator('#restore [data-draft=left] [data-act=restore]').click();
  await page.waitForFunction(() => document.querySelector('iframe')!.contentWindow!.document.querySelector('#empty')!.classList.contains('hidden'));
  assert.equal(await inFrame(() => (window as any).studio.ed.raw.house), 'Left over');
  await status('Not in Home Assistant yet');
  nothingSent();

  // so is an example
  await openPanel();
  await noHouse();
  await frame.locator('#start-examples [data-example=small-villa]').click();
  await page.waitForFunction(() => !!(document.querySelector('iframe')!.contentWindow as any).studio.ed.doc);
  assert.equal(await frame.locator('.ha-no-house').isVisible(), false);
  await status('Not in Home Assistant yet');
  nothingSent();

  // after a reload it is the same: nothing was kept in Home Assistant. Start a new house; Save keeps it there.
  await openPanel();
  await noHouse();
  await frame.locator('#new-house').click();
  await frame.getByRole('button', { name: 'Create' }).click();
  await page.waitForFunction(() => !!(document.querySelector('iframe')!.contentWindow as any).studio.ed.doc);
  assert.equal(await frame.locator('.ha-no-house').isVisible(), false);
  await frame.locator('body').press('Control+s');
  await status('Saved in Home Assistant');
  assert.match(studio.draft.text ?? '', /^house: /m, 'the new house is the draft in Home Assistant');
  assert.equal(studio.draft.revision, 1);
  await openPanel();
  await status('Draft in Home Assistant · revision 1');
  assert.equal(await hasDoc(), true);
  assert.equal(await frame.locator('.ha-no-house').isVisible(), false);
  assert.equal(studio.posts.length, 0, 'saved, not published');

  // a stale revision is a 409 too, but no "Publish anyway": the plain failure, and Reload draft
  studio.draft = { ...studio.draft, revision: 5 };
  await frame.locator('.ha-publish').click();
  await status('Publish failed');
  assert.equal(await frame.locator('dialog[data-ask-dialog]').count(), 0, 'no dialog for a stale revision');
  await frame.locator('#toast', { hasText: 'draft revision' }).waitFor();
  assert(await frame.getByRole('button', { name: 'Reload draft' }).isVisible(), 'Reload draft offered');
  assert.equal(studio.posts.at(-1)!.fields.force, undefined);
  studio.draft = { ...studio.draft, revision: 1 };
  await openPanel();
  await status('Draft in Home Assistant · revision 1');

  // #647: Home Assistant refuses the empty new house; the dialog says why, and offers Cancel alone
  const REASON = "The new house 'New house' has 1 floor and 0 rooms; the published house 'Villa' has 2 floors and 9 rooms.";
  studio.refuse = REASON;
  const asked = frame.locator('dialog[data-ask-dialog]');
  const focused = () => inFrame(() => (document.activeElement as HTMLElement | null)?.dataset.ask ?? null);
  await frame.locator('.ha-publish').click();
  await asked.waitFor();
  assert((await asked.textContent())!.includes(REASON), 'the reason Home Assistant gave');
  assert((await asked.textContent())!.includes('New house · 1 floor, 0 rooms'), await asked.textContent() ?? '');
  assert.equal(await asked.locator('[data-ask=ok]').count(), 0, 'no "Publish anyway" for an empty house');
  assert.equal(await focused(), 'cancel');
  await asked.locator('[data-ask=cancel]').click();
  await status('Not published; the last published house stays');
  assert.equal(studio.versions.size, 0);
  assert.equal(studio.posts.at(-1)!.fields.force, undefined);

  // a house that is opened from the published copy needs no choice either
  studio.draft = { text: null, revision: 1 };
  studio.versions.set('v1', { at: '2026-12-24T12:00:00Z', revision: 1, files: new Map([['house.yaml', new TextEncoder().encode(sensorHouse())]]) });
  studio.active = { version: 'v1', at: '2026-12-24T12:00:00Z' };
  await openPanel();
  await status('Opened the published house');
  assert.equal(await inFrame(() => (window as any).studio.ed.raw.house), 'Sensor fixture');

  // a house with rooms: "Publish anyway" is the second choice; Enter (on Cancel, the default) publishes nothing
  const posts = studio.posts.length;
  await frame.locator('.ha-publish').click();
  await asked.waitFor();
  assert((await asked.textContent())!.includes('Sensor fixture · 1 floor, 1 room'), await asked.textContent() ?? '');
  assert.equal(await asked.locator('[data-ask=ok]').textContent(), 'Publish anyway');
  assert.equal(await focused(), 'cancel');
  await page.keyboard.press('Enter');
  await asked.waitFor({ state: 'detached' });
  await status('Not published');
  assert.equal(studio.active!.version, 'v1', 'the published house stays');
  // Publish anyway sends the same files again, with force
  await frame.locator('.ha-publish').click();
  await asked.locator('[data-ask=ok]').click();
  await status(/^Published /);
  const [refused, forced] = studio.posts.slice(-2);
  assert.equal(studio.posts.length, posts + 3);
  assert.equal(refused.fields.force, undefined);
  assert.equal(forced.fields.force, 'true');
  assert.equal(forced.fields.revision, refused.fields.revision, 'the same build');
  const now = studio.versions.get(studio.active!.version)!;
  assert.notEqual(studio.active!.version, 'v1');
  assert.match(new TextDecoder().decode(now.files.get('house.yaml')!), /^house: Sensor fixture/m);
  studio.refuse = null;

  assert.deepEqual(errors, []);
  console.log('With no house in Home Assistant the panel says so, offers the choices, and saves or publishes nothing by itself');
} finally { await browser.close(); server.stop(true); ha.stop(); }

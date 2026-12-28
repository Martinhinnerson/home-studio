// The Home Assistant panel and its draft, on a phone (no File System Access): another house opened over the draft is the
// one Save and Publish keep in Home Assistant, asking before it replaces another house, so the draft and the published
// house.yaml always agree (#660). When Home Assistant does not answer, the panel says so, tries again and offers Retry,
// and never saves to a file or a download (#661). Unsaved edits are offered back when the panel opens again (#662). The built editor in the panel's iframe, a stand-in for the panel page, and the fake HA
// behind it. bun test/browser/ha-panel-draft.ts (installed Chrome or CHROME_PATH). Never a real Home Assistant.
import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sensorHouse } from '../ha-files-fixture.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';
import { chromium, track } from './guard.ts';

const root = join(import.meta.dir, '../..');
const out = mkdtempSync(join(tmpdir(), 'hs-hadraft-'));
track(() => rmSync(out, { recursive: true, force: true }));
const built = Bun.spawnSync([process.execPath, 'build', 'src/app/index.html', 'src/app/build-worker.ts', 'src/ha/panel-host.ts', '--outdir', join(out, 'studio'),
  '--target', 'browser', '--splitting', '--entry-naming', '[name].[ext]'], { cwd: root });
assert.equal(built.exitCode, 0, built.stderr.toString());

const ha = track(startFakeHa(FAKE_TOKEN, { studio: true }));
const studio = ha.studio;
/** down: Home Assistant does not answer (home-studio-panel.js replies not_ready while it has no hass) */
const ctl = { down: false, slow: 0 };        // slow: ms before a publish is taken

// the panel's side of the protocol, as ha-home-studio's home-studio-panel.js answers it
const PANEL = `<!doctype html><title>panel</title><iframe id="f" src="/studio/index.html?host=ha" style="width:390px;height:844px;border:0"></iframe><script>
const f = document.getElementById('f');
addEventListener('message', async (e) => {
  const m = e.data;
  if (e.source !== f.contentWindow || m?.hs !== 'req') return;
  if (m.op === 'hello' || m.op === 'menu') { e.source.postMessage({ hs: 'res', id: m.id, ok: true, result: m.op === 'hello' ? { narrow: true } : null }, location.origin); return; }
  let r;
  if (m.op === 'publish') {
    const form = new FormData();
    for (const [name, blob] of Object.entries(m.files)) form.append(name, blob, name);
    for (const [k, v] of Object.entries(m.fields)) form.append(k, v);
    r = await fetch('/panel/publish', { method: 'POST', body: form });
  } else r = await fetch('/panel/ws', { method: 'POST', body: JSON.stringify(m.msg) });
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
    if (path === '/panel/publish') await Bun.sleep(ctl.slow);
    if (path === '/panel/publish') return fetch(`${ha.url}/api/home_studio/publish`, { method: 'POST', body: await req.formData(), headers: { authorization: `Bearer ${FAKE_TOKEN}` } });
    if (path.includes('..') || !path.startsWith('/studio/')) return new Response('not found', { status: 404 });
    if (path === '/studio/examples/index.json') return Response.json(['bungalow', 'small-villa']);
    if (path.startsWith('/studio/examples/') || path.startsWith('/studio/library/')) return new Response(Bun.file(join(root, path.slice('/studio/'.length))));
    const file = Bun.file(join(out, path));
    if (!(await file.exists())) return new Response('not found', { status: 404 });
    if (path === '/studio/index.html') return new Response((await file.text()).replace('</body>', '<script type="module" src="panel-host.js"></script></body>'), { headers: { 'content-type': 'text/html' } });
    return new Response(file);
  },
}));

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  // a phone: no File System Access, so a save without Home Assistant would download the file
  await page.addInitScript(() => { delete (window as any).showSaveFilePicker; delete (window as any).showOpenFilePicker; });
  const downloads: string[] = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const frame = page.frameLocator('#f');
  const inFrame = <T>(fn: () => T) => page.frames().find((f) => f.url().includes('/studio/'))!.evaluate(fn);
  const houseName = () => inFrame(() => (window as any).studio.ed.raw.house as string);
  const statusText = () => inFrame(() => document.querySelector('.ha-host-status')!.textContent ?? '');
  const status = (text: string | RegExp, timeout = 60_000) => frame.locator('.ha-host-status', { hasText: text }).waitFor({ state: 'attached', timeout }).catch(async (e) => {
    throw new Error(`status ${text}: it says "${await statusText()}", toast "${await inFrame(() => document.querySelector('#toast')?.textContent ?? '')}" (${(e as Error).message.split('\n')[0]})`);
  });
  const openPanel = async () => {
    await page.goto(`http://127.0.0.1:${server.port}/`);
    await frame.locator('.ha-host-status').filter({ hasText: /./ }).waitFor({ state: 'attached' });
  };
  const fileMenu = async (item: string) => {
    await frame.locator('#file-button').click();
    await frame.getByRole('menuitem', { name: item, exact: true }).click();
  };
  const asked = frame.locator('dialog[data-ask-dialog]');
  /** the line under the bar: where the house lives, and whether it is saved there (#802) */
  const homeSays = async (words: RegExp) => { await frame.locator('#home-line .home-words', { hasText: words }).waitFor(); if (process.env.KEEP_PNG) await page.screenshot({ path: join(process.env.KEEP_PNG, `ha-panel-${words.source.replace(/\W+/g, '-').toLowerCase()}.png`) }); };
  const nameIn = (text: string | null) => /^house: (.*)$/m.exec(text ?? '')?.[1];
  const published = () => new TextDecoder().decode(studio.versions.get(studio.active!.version)!.files.get('house.yaml')!);

  // --- #660: an example opened over the draft is the draft from now on -----------------------------------------------
  studio.draft = { text: sensorHouse(), revision: 1 };
  await openPanel();
  await status('Draft in Home Assistant · revision 1');
  await homeSays(/^Saved as the draft in Home Assistant$/);
  await fileMenu('Small villa');
  await page.waitForFunction(() => (document.querySelector('iframe')!.contentWindow as any).studio.ed.raw.house === 'Small villa');
  await status('Not in Home Assistant yet');
  assert.doesNotMatch(await statusText(), /revision 1/, 'the status does not claim the old draft');
  await homeSays(/^Not saved as a draft in Home Assistant yet$/);
  // Publish saves it first, asking before it replaces the other house in the draft; Cancel keeps both
  await frame.locator('.ha-publish').click();
  await asked.waitFor();
  assert.match((await asked.textContent())!, /Sensor fixture/, 'names the house in the draft');
  assert.match((await asked.textContent())!, /Small villa/, 'and this one');
  await asked.locator('[data-ask=cancel]').click();
  await status('Not published');
  assert.equal(nameIn(studio.draft.text), 'Sensor fixture');
  assert.equal(studio.posts.length, 0, 'nothing published');
  // Replace: the draft and the published house.yaml are the same house
  await frame.locator('.ha-publish').click();
  await asked.locator('[data-ask=ok]').click();
  await status(/^Published /);
  assert.equal(nameIn(studio.draft.text), 'Small villa', 'the draft holds the published house');
  assert.equal(studio.draft.revision, 2);
  assert.equal(studio.draft.text, published(), 'draft text == published house.yaml');
  assert.equal(studio.posts.at(-1)!.fields.revision, '2');
  // reopened, the panel opens the house that was published
  await openPanel();
  await status('Draft in Home Assistant · revision 2');
  assert.equal(await houseName(), 'Small villa');

  // a new house over it: File > Save on the phone writes the Home Assistant draft (after asking), never a download
  await fileMenu('New house');
  await frame.getByRole('button', { name: 'Create' }).click();
  await page.waitForFunction(() => (document.querySelector('iframe')!.contentWindow as any).studio.ed.raw.house !== 'Small villa');
  await status('Not in Home Assistant yet');
  await fileMenu('Save');
  await asked.waitFor();
  await asked.locator('[data-ask=ok]').click();
  await status('Saved in Home Assistant · revision 3');
  await homeSays(/^Saved as the draft in Home Assistant · /);
  assert.equal(nameIn(studio.draft.text), await houseName());
  assert.deepEqual(downloads, [], 'nothing downloaded');
  // the same house again: saved without asking
  await inFrame(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['house'], 'New house 2')); });
  await fileMenu('Save');
  await status('Saved in Home Assistant · revision 4');
  assert.equal(await asked.count(), 0);
  assert.equal(nameIn(studio.draft.text), 'New house 2');

  // --- #661: Home Assistant does not answer at open --------------------------------------------------------------------
  const retry = frame.locator('.ha-retry');
  const toastSays = (text: string | RegExp) => frame.locator('#toast', { hasText: text }).waitFor({ state: 'attached' });
  studio.draft = { text: sensorHouse(), revision: 1 };
  const posts = studio.posts.length;
  // it tries again by itself, and the draft opens once it answers
  ctl.down = true;
  await openPanel();
  await status('Not connected to Home Assistant');
  assert(await retry.isVisible(), 'Retry offered');
  ctl.down = false;
  await status('Draft in Home Assistant · revision 1', 20_000);
  assert.equal(await houseName(), 'Sensor fixture');
  assert.equal(await retry.isVisible(), false);
  // Retry tries at once
  ctl.down = true;
  await openPanel();
  await status('Not connected to Home Assistant');
  ctl.down = false;
  await retry.click();
  await status('Draft in Home Assistant · revision 1', 5_000);
  // a house opened meanwhile: Publish and Save say "not connected", never a picker or a download
  ctl.down = true;
  await openPanel();
  await status('Not connected to Home Assistant');
  await frame.locator('#file-button').click();
  assert.equal(await frame.getByRole('menuitem', { name: 'Published versions' }).isVisible(), false, 'no Versions while not connected');
  await frame.getByRole('menuitem', { name: 'Small villa', exact: true }).click();
  await page.waitForFunction(() => (document.querySelector('iframe')!.contentWindow as any).studio.ed.raw.house === 'Small villa');
  await status('Not connected to Home Assistant');
  await frame.locator('.ha-publish').click();
  await toastSays('Not connected to Home Assistant: nothing was sent');
  await fileMenu('Save');
  await frame.locator('#toast').filter({ hasText: /^\s*Not connected to Home Assistant\s*$/ }).waitFor({ state: 'attached' });
  assert.deepEqual(downloads, [], 'nothing downloaded');
  assert.equal(studio.posts.length, posts, 'nothing published');
  assert.equal(nameIn(studio.draft.text), 'Sensor fixture');
  // Home Assistant is back (the panel speaks again): the house stays open, the draft there is offered, Save keeps it there
  ctl.down = false;
  await page.evaluate(() => (document.getElementById('f') as HTMLIFrameElement).contentWindow!.postMessage({ hs: 'host', narrow: true }, location.origin));
  await status('Home Assistant has a draft too', 5_000);
  assert.equal(await houseName(), 'Small villa', 'not replaced');
  assert(await frame.getByRole('button', { name: 'Reload draft' }).isVisible(), 'the draft is offered');
  await fileMenu('Save');
  await asked.locator('[data-ask=ok]').click();
  await status('Saved in Home Assistant · revision 2');
  assert.equal(nameIn(studio.draft.text), 'Small villa');
  assert.deepEqual(downloads, []);

  // --- #662: unsaved edits are offered back when the panel is opened again --------------------------------------------
  studio.draft = { text: sensorHouse(), revision: 7 };
  await openPanel();
  await status('Draft in Home Assistant · revision 7');
  await inFrame(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['house'], 'Edited on phone')); });
  const autosaved = () => inFrame(() => new Promise<string[]>((done, fail) => {
    const r = indexedDB.open('home-studio');
    r.onerror = () => fail(r.error);
    r.onsuccess = () => {
      const q = r.result.transaction('autosave').objectStore('autosave').getAll();
      q.onsuccess = () => { done(q.result.map((a: { text: string }) => a.text)); r.result.close(); };
      q.onerror = () => fail(q.error);
    };
  }));
  for (let i = 0; !(await autosaved()).some((text) => /^house: Edited on phone$/m.test(text)); i++) {   // the autosave in this browser
    assert(i < 80, 'the edit is autosaved');
    await page.waitForTimeout(250);
  }
  await openPanel();                 // the panel left and opened again, nothing saved
  await status('Draft in Home Assistant · revision 7');
  const offer = frame.locator('#draft-offer');
  await offer.waitFor();
  assert.match((await offer.textContent())!, /Unsaved changes found/);
  assert.equal(await houseName(), 'Sensor fixture', 'the draft is open until Restore');
  await offer.getByRole('button', { name: 'Restore' }).click();
  await page.waitForFunction(() => (document.querySelector('iframe')!.contentWindow as any).studio.ed.raw.house === 'Edited on phone');
  await fileMenu('Save');
  await status('Saved in Home Assistant · revision 8');
  assert.equal(await asked.count(), 0, 'the same draft: no question');
  assert.equal(nameIn(studio.draft.text), 'Edited on phone', 'Restore keeps Save going to Home Assistant');
  assert.deepEqual(downloads, []);
  // saved: nothing left to offer
  await openPanel();
  await status('Draft in Home Assistant · revision 8');
  await page.waitForTimeout(500);
  assert.equal(await offer.count(), 0);

  // --- #806: "Save automatically" keeps the draft, and never publishes ------------------------------------------------
  const change = (name: string) => page.frames().find((f) => f.url().includes('/studio/'))!.evaluate((name) => { (window as any).studio.ed.edit((d: any) => d.set(['house'], name)); }, name);
  const sent = studio.posts.length;
  await inFrame(() => { const box = document.querySelector<HTMLInputElement>('#save-automatically')!; if (box.checked) throw new Error('it is on by itself'); box.click(); });
  await change('By itself');
  await status('Saved in Home Assistant · revision 9');
  await homeSays(/^Saved as the draft in Home Assistant · /);
  assert.equal(nameIn(studio.draft.text), 'By itself');
  assert.equal(studio.posts.length, sent, 'a draft only: nothing is published');
  // an edit while a publish is under way waits, so that the draft stays the one being published
  ctl.slow = 6000;
  await frame.locator('.ha-publish').click();
  await status('Publishing…');
  await change('During a publish');
  await toastSays('Published: open dashboards show this house');      // the line beside the button goes on to the next save
  ctl.slow = 0;
  assert.deepEqual([nameIn(published()), studio.posts.length], ['By itself', sent + 1]);
  await status('Saved in Home Assistant · revision 10');
  assert.equal(nameIn(studio.draft.text), 'During a publish');
  // the draft was changed elsewhere: it is not replaced, and it is said
  const elsewhere = sensorHouse();
  studio.draft = { text: elsewhere, revision: 20 };
  await change('Mine');
  await homeSays(/^Not saved: the draft was changed somewhere else$/);
  assert.deepEqual([studio.draft.text, studio.draft.revision, await frame.locator('dialog[open]').count()], [elsewhere, 20, 0]);
  // another house opened over the draft, and a published house without a draft: the first Save is the person's own
  await fileMenu('Small villa');
  await asked.locator('[data-ask=ok]').click();
  await page.waitForFunction(() => (document.querySelector('iframe')!.contentWindow as any).studio.ed.raw.house === 'Small villa');
  await change('Another house');
  await page.waitForTimeout(5000);
  assert.deepEqual([studio.draft.text, await frame.locator('dialog[open]').count()], [elsewhere, 0]);
  studio.draft = { text: null, revision: 20 } as typeof studio.draft;
  page.once('dialog', (d) => void d.accept());
  await openPanel();
  await status('Opened the published house');
  await change('Only published');
  await page.waitForTimeout(5000);
  assert.deepEqual([studio.draft.revision, studio.posts.length, downloads], [20, sent + 1, []]);

  assert.deepEqual(errors, []);
  console.log('A house opened over the Home Assistant draft is saved and published as the draft, never another house; while Home Assistant does not answer the panel says so and tries again; unsaved edits are offered back');
} finally { await browser.close(); server.stop(true); ha.stop(); }

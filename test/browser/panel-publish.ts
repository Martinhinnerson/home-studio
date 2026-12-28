// Publish in the Home Assistant panel (#409, #490): the built editor in the panel's iframe, a stand-in for the
// panel page around it, and the fake HA behind it. The files sent are the ones `home-studio publish` makes.
// bun test/browser/panel-publish.ts (installed Chrome or CHROME_PATH). Never a real Home Assistant.
import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeDraft } from '../../src/cli/publish.ts';
import { HaTarget } from '../../src/io/publish-target.ts';
import { sensorHouse } from '../ha-files-fixture.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';
import { chromium, track } from './guard.ts';

const root = join(import.meta.dir, '../..');
const out = mkdtempSync(join(tmpdir(), 'hs-panel-'));
track(() => rmSync(out, { recursive: true, force: true }));
// the studio folder as release:viewer builds it (tools/viewer/release.ts)
const built = Bun.spawnSync([process.execPath, 'build', 'src/app/index.html', 'src/app/build-worker.ts', 'src/ha/panel-host.ts', '--outdir', join(out, 'studio'),
  '--target', 'browser', '--splitting', '--entry-naming', '[name].[ext]'], { cwd: root });
assert.equal(built.exitCode, 0, built.stderr.toString());

const ha = track(startFakeHa(FAKE_TOKEN, { studio: true }));
const target = new HaTarget({ url: ha.url, token: FAKE_TOKEN });
let drop: string | null = null;    // a file an older panel would not pass on

// the panel's side of the protocol: {hs: 'req', id, op, ...} answered with {hs: 'res', id, ok, result | error}
const PANEL = `<!doctype html><title>panel</title><iframe id="f" src="/studio/index.html?host=ha" style="width:1200px;height:800px"></iframe><script>
const f = document.getElementById('f');
addEventListener('message', async (e) => {
  const m = e.data;
  if (e.source !== f.contentWindow || m?.hs !== 'req') return;
  // what ha-home-studio's panel answers besides: 'hello' (Home Assistant is not narrow here) and 'menu'
  if (m.op === 'hello' || m.op === 'menu') { e.source.postMessage({ hs: 'res', id: m.id, ok: true, result: m.op === 'hello' ? { narrow: false } : null }, location.origin); return; }
  let r;
  if (m.op === 'publish') {
    const form = new FormData();
    for (const [name, blob] of Object.entries(m.files)) form.append(name, blob, name);
    for (const [k, v] of Object.entries(m.fields)) form.append(k, v);
    r = await fetch('/panel/publish', { method: 'POST', body: form });
  } else r = await fetch('/panel/ws', { method: 'POST', body: JSON.stringify(m.msg) });
  const body = await r.json();
  e.source.postMessage({ hs: 'res', id: m.id, ok: r.ok, ...(r.ok ? { result: body } : { error: { code: String(r.status), message: body.message } }) }, location.origin);
});
</script>`;

const server = track(Bun.serve({
  port: 0, hostname: '127.0.0.1',
  async fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname);
    if (path === '/') return new Response(PANEL, { headers: { 'content-type': 'text/html' } });
    if (path === '/panel/ws') {
      const msg = await req.json() as { type: string };
      if (msg.type === 'home_studio/studio/draft') return Response.json({ ...ha.studio.draft, saved_at: null, source: 'draft' });
      if (msg.type === 'home_studio/studio/versions') return Response.json(await target.versions());
      if (msg.type === 'home_studio/studio/context') return Response.json(await target.context());      // #761
      return Response.json({ message: `not faked: ${msg.type}` }, { status: 400 });
    }
    if (path === '/panel/publish') {
      const form = await req.formData();
      if (drop) form.delete(drop);
      return fetch(`${ha.url}/api/home_studio/publish`, { method: 'POST', body: form, headers: { authorization: `Bearer ${FAKE_TOKEN}` } });
    }
    if (path.includes('..') || !path.startsWith('/studio/')) return new Response('not found', { status: 404 });
    const file = Bun.file(join(out, path));
    if (!(await file.exists())) return new Response('not found', { status: 404 });
    // the integration loads panel-host.js beside the editor's bundle
    if (path === '/studio/index.html') return new Response((await file.text()).replace('</body>', '<script type="module" src="panel-host.js"></script></body>'), { headers: { 'content-type': 'text/html' } });
    return new Response(file);
  },
}));

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  const errors: string[] = [], warnings: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'warning') warnings.push(m.text()); });

  /** Opens `text` as the draft in the panel, publishes it, and returns what Home Assistant stored. */
  const publish = async (text: string, unbuilt = false, shown?: string) => {
    ha.studio.draft = { text, revision: ha.studio.draft.revision + 1 };
    await page.goto(`http://127.0.0.1:${server.port}/`);
    const frame = page.frameLocator('#f');
    await frame.locator('.ha-host-status', { hasText: 'Draft in Home Assistant' }).waitFor();
    const before = ha.studio.versions.size;
    const button = frame.getByRole('button', { name: 'Publish', exact: true });
    // `shown`: an alternative is on screen meanwhile (#388)
    if (shown) {
      await button.evaluate(async (_b, shown) => {
        const { ed } = (window as any).studio;
        while (!ed.ready) await new Promise((r) => setTimeout(r, 50));
        await ed.showAlternative('Other', shown);
      }, shown);
      await frame.locator('#alternative-shown').waitFor();
    }
    // `unbuilt`: pressed before the editor's first build, as right after opening
    if (unbuilt) await button.evaluate((b) => { (window as any).studio.ed.house = null; (b as HTMLButtonElement).click(); });
    else await button.click();
    const status = frame.locator('.ha-host-status', { hasText: /^Publish(ed|ing failed| failed)/ });
    await status.waitFor();
    const said = await status.textContent() ?? '';
    if (!said.startsWith('Published ')) assert.fail(`${said}: ${await frame.locator('#toast').textContent().catch(() => '')}`);
    assert.equal(ha.studio.versions.size, Math.min(before + 1, 3));
    const files = ha.studio.versions.get(ha.studio.active!.version)!.files;
    return { said, files, names: [...files.keys()].sort() };
  };
  const json = (b: Uint8Array) => JSON.parse(new TextDecoder().decode(b));
  const cli = async (text: string) => {
    const file = join(out, 'house.yaml');
    writeFileSync(file, text);
    return (await makeDraft(file)).files;
  };
  const timeless = ({ computed_at: _c, valid_until: _v, ...t }: Record<string, unknown>) => t;

  const all = await publish(sensorHouse());
  assert.deepEqual(all.names, ['building.json', 'derived-entities.json', 'house.glb', 'house.yaml', 'sun.json', 'twin.json']);
  const want = await cli(sensorHouse());
  assert.deepEqual(all.files.get('building.json'), new Uint8Array(want.get('building.json')!), 'building.json as the CLI sends it');
  assert.deepEqual(json(all.files.get('derived-entities.json')!), json(want.get('derived-entities.json')!));
  assert.deepEqual(timeless(json(all.files.get('sun.json')!)), timeless(json(want.get('sun.json')!)));
  assert.equal(json(all.files.get('sun.json')!).revision, json(all.files.get('twin.json')!).build.id);
  assert.equal(json(all.files.get('sun.json')!).available, true);
  assert(!all.said.includes('·'), all.said);

  // an alternative on show is not what is published: the same files as without it (#388)
  const meanwhile = await publish(sensorHouse(), false, sensorHouse({ geo: false }).replace(/^house: .*$/m, 'house: The other design').replaceAll('[8, 5]', '[8, 7]').replaceAll('[0, 5]', '[0, 7]').replace('[0, 0, 8, 5]', '[0, 0, 8, 7]'));
  assert.deepEqual(meanwhile.names, all.names);
  // but for when each was built
  const undated = (b: Uint8Array) => new TextDecoder('latin1').decode(b).replaceAll(/20\d\d-\d\d-\d\dT[\d:.]+Z/g, 'then');
  for (const n of ['house.yaml', 'house.glb', 'building.json']) assert(undated(meanwhile.files.get(n)!) === undated(all.files.get(n)!), `${n} while an alternative is shown`);

  const nowhere = await publish(sensorHouse({ geo: false }));
  assert.equal(json(nowhere.files.get('sun.json')!).available, false);
  assert(nowhere.said.includes('until the house has a location'), nowhere.said);

  const none = await publish(sensorHouse({ entities: '' }), true);
  assert.deepEqual(none.names, ['building.json', 'house.glb', 'house.yaml', 'twin.json'], 'nothing left over from the version before');

  // #761: the neighbours' file that site.context names is read from Home Assistant, so twin.json carries the neighbours
  // for the card, and the sun table counts their shade
  ha.studio.context = JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { height: 30 },
    geometry: { type: 'Polygon', coordinates: [[[18.1006, 59.2999], [18.1008, 59.2999], [18.1008, 59.3001], [18.1006, 59.3001], [18.1006, 59.2999]]] } }] });
  const near = await publish(sensorHouse({ context: true }));
  assert(!warnings.some((w) => w.includes('neighbours.geojson')), 'the editor read the neighbours too: ' + warnings.join('\n'));
  assert.equal(json(near.files.get('twin.json')!).site.context.length, 1, 'the neighbours in twin.json');
  assert(!near.said.includes('neighbours.geojson'), near.said);
  ha.studio.context = null;
  const alone = await publish(sensorHouse({ context: true }));
  assert.equal(json(alone.files.get('twin.json')!).site.context, undefined, 'no file in Home Assistant: no neighbours');
  assert(alone.said.includes('neighbours.geojson'), alone.said);

  drop = 'sun.json';
  const lost = await publish(sensorHouse());
  assert(lost.said.includes('Home Assistant did not store sun.json'), lost.said);

  // Home Assistant narrow (a phone, its sidebar hidden): its menu button in the editor's toolbar asks the panel to open it
  const frame = page.frameLocator('#f');
  assert.equal(await frame.locator('#ha-menu').isVisible(), false, 'no menu button while Home Assistant shows its sidebar');
  await page.evaluate(() => { const f = document.getElementById('f') as HTMLIFrameElement; f.contentWindow!.postMessage({ hs: 'host', narrow: true }, location.origin); });
  await frame.locator('#ha-menu').waitFor({ state: 'visible' });
  const asked = page.evaluate(() => new Promise<boolean>((done) => addEventListener('message', (e) => { if (e.data?.op === 'menu') done(true); })));
  await frame.locator('#ha-menu').click();
  assert.equal(await asked, true);

  assert(!warnings.some((w) => w.includes('on the page instead')), 'built in the worker: ' + warnings.join('\n'));
  assert.deepEqual(errors, []);
  console.log('Panel publish sends building.json and the sensor files the CLI makes');
} finally { await browser.close(); server.stop(true); ha.stop(); }

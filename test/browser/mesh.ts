// The radio map (#968) in Chrome: bun test/browser/mesh.ts [part]. The made-up maps of test/fixtures/mesh brought in
// through the study's own button, at 1440 px with a mouse and at 390 px with touch in Swedish: what the card says, what
// is drawn between the places, a device placed by the person, kept beside the house and never in it, a broken file, a
// name that is markup; then the network layer in Render, floors together and apart. No Home Assistant is contacted:
// its answers are made up here. Pictures go to MESH_SHOTS (a folder).
import { strict as assert } from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, stepTimeout, track, type Page } from './guard.ts';

deadline(240000);
stepTimeout(60000);
const fixture = (n: string) => join(import.meta.dir, '../fixtures/mesh', n), text = (n: string) => readFileSync(fixture(n), 'utf8');
/** The made-up maps as if they were made twelve and a half days ago: the page's clock runs, the viewer needs it. */
const made = Date.now() - 12.5 * 86400e3, late = Date.parse('2026-12-17T10:00:00Z');
function map(kind: 'z2m-networkmap' | 'zha-devices'): any {
  const v = JSON.parse(text(`${kind}.json`));
  for (const n of v.data?.value.nodes ?? []) if (n.lastSeen) n.lastSeen += made - late;
  for (const d of v.result ?? []) if (d.last_seen) d.last_seen = new Date(made).toISOString();
  return v;
}
const dir = await mkdtemp(join(tmpdir(), 'mesh-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.MESH_SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const houses = new Map<string, string>();
for (const n of ['desk', 'phone', 'plain']) { await mkdir(join(dir, n)); await copyFile(fixture('house.yaml'), join(dir, n, 'house.yaml')); houses.set(n, join(dir, n)); }
const side = (n: string) => join(dir, n, 'house.mesh.json');

const server = serveEditor(() => houses, 0, true, undefined, false), plain = serveEditor(() => houses);
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

async function open(house: string, o: { phone?: boolean; url?: URL; ha?: boolean } = {}): Promise<Page> {
  const context = await browser.newContext({ viewport: o.phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, ...(o.phone ? { hasTouch: true, isMobile: true } : {}) });
  await context.addInitScript((l) => { localStorage.setItem('home-studio:language', l); localStorage.setItem('home-studio:render-graphics', 'Low'); }, o.phone ? 'sv' : 'en');
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => { const p = new URL(r.request().url()).pathname;
    return !o.ha ? r.fulfill({ status: 404, body: '{}' }) : p.endsWith('/status') ? r.fulfill({ json: { configured: true } }) : p.endsWith('/snapshot') ? r.fulfill({ json: JSON.parse(text('ha.json')) }) : r.fulfill({ status: 404, body: '{}' }); });
  await page.goto(`${o.url ?? server.url}?example=${house}&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  return page;
}
const card = '.study-card[data-study=mesh]';
async function study(page: Page): Promise<void> {
  const more = page.locator('#display-toggle');
  if (!await page.locator('#studies-button').isVisible() && await more.isVisible()) await more.click();
  await page.locator('#studies-button').click();
  await page.locator('#studies-list [data-study=mesh]').click();
  await page.locator(`${card} [data-mesh=import]`).waitFor();
}
async function give(page: Page, name: string, body: string): Promise<void> {
  const [choose] = await Promise.all([page.waitForEvent('filechooser'), page.locator(`${card} [data-mesh=import]`).click()]);
  await choose.setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(body) });
}
const shot = async (page: Page, name: string) => { if (shots) { await page.waitForTimeout(1500); await page.screenshot({ path: join(shots, name + '.png') }); } };
const said = (page: Page) => page.locator(card).innerText();
const labels = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.label.radio-source')].map((e) => e.textContent!).sort());
const fits = (page: Page) => page.locator(card).evaluate((e) => { const r = e.getBoundingClientRect(); return e.scrollWidth <= e.clientWidth + 1 && r.left >= 0 && r.right <= innerWidth + 0.5; });
const drawn = (page: Page) => page.evaluate(() => (window as any).studio.ed.overlay.layers.has('mesh') as boolean);

async function render(page: Page): Promise<void> {
  await page.evaluate(() => (document.querySelector('#render-button') as HTMLElement).click());
  await page.waitForFunction(() => { const r = (window as any).studio.render; return r.active && r.shown && r.shown === r.draftId(); }, null, { timeout: 90_000 });
}
/** What the layer has made: pieces of line, their thinnest and thickest radius and heights, and its tags. */
const layer = (page: Page) => page.evaluate(() => {
  const c = (window as any).studio.render.viewer.core, m = c._network.mesh, radii: number[] = [], ys: number[] = [];
  for (let i = 0; i < (m?.count ?? 0); i++) { const e = m.instanceMatrix.array.slice(i * 16, i * 16 + 16); radii.push(Math.round(Math.hypot(e[0], e[1], e[2]) * 1000)); ys.push(e[13]); }
  return { pieces: m?.count ?? 0, radii: [...new Set(radii)].sort((a, b) => a - b), top: Math.max(...ys), tags: [...document.querySelectorAll<HTMLElement>('.hv-net')].map((e) => e.innerText.trim()).filter(Boolean).sort(), layers: c.layers() as string[] };
});

const PARTS: Record<string, () => Promise<void>> = {
  async desk() {
    const page = await open('desk', { ha: true }), before = text('house.yaml');
    await study(page);
    assert.match(await said(page), /zigbee2mqtt\/bridge\/request\/networkmap[\s\S]*never starts a scan itself/);
    assert.equal(await fits(page), true, 'the long topic breaks');
    await shot(page, 'desk-1-empty');
    // something else, a drawing, a broken one: said in words, and nothing is kept
    for (const [body, want] of [['{"nodes": [', /not a radio map/], ['digraph G {}', /drawing of the map/], ['{"nodes": [], "links": []}', /no devices/]] as const) {
      await give(page, 'x.json', body);
      await page.waitForFunction(([s, w]) => new RegExp(w!).test(document.querySelector(s!)?.textContent ?? ''), [`${card} [role=alert]`, want.source]);
    }
    assert.equal(existsSync(side('desk')), false);

    await give(page, 'map.json', JSON.stringify(map('z2m-networkmap')));
    await page.locator(`${card} .mesh-age`).waitFor();
    const words = await said(page);
    assert.match(words, /Radio map from 12 days ago · Zigbee2MQTT/);
    assert.match(words, /Only a weak way in: Hall motion\./);
    assert.equal(await page.locator(`${card} [role=alert]`).count(), 0);
    const rows = await page.locator(`${card} tr[data-node]`).evaluateAll((l) => l.map((e) => [...(e as HTMLTableRowElement).cells].map((c) => c.innerText).join(' | ')));
    assert.equal(rows.length, 7);
    assert.equal(rows[0], 'Hall motion | Hall plug | 30 weak', 'the weak one first, in words');
    assert.deepEqual(await page.locator(`${card} .mesh-unplaced li`).evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.node!.slice(-2))), ['c0', 'c7']);
    assert.match(await page.locator(`${card} li[data-node$=c7]`).innerText(), /Garage button\s+nothing in the house is bound to it/);
    assert.equal(await page.locator(`${card} li[data-node$=c7] button`).count(), 0, 'never placed by guess');
    assert.equal(await drawn(page), true);
    // the lamp upstairs is told by its floor
    assert.deepEqual(await labels(page), ['Hall plug', 'Upper floor: Bed lamp', '⚠ Hall motion'].sort());
    // the coordinator is where the person says it is
    await page.locator(`${card} li[data-node$=c0] button`).click();
    await page.waitForFunction((s) => document.querySelectorAll(s).length === 1, `${card} .mesh-places li`);
    assert.ok((await labels(page)).includes('Coordinator'));
    await page.locator(`${card} .mesh-all input`).check();
    assert.equal(await page.locator(`${card} .mesh-all input`).isChecked(), true);
    await shot(page, 'desk-2-every-link');
    await page.locator(`${card} .mesh-all input`).uncheck();
    assert.equal(await fits(page), true);
    await shot(page, 'desk-3-ground');
    await page.evaluate(() => (window as any).studio.setFloor(1));
    await page.waitForFunction(() => [...document.querySelectorAll('.label.radio-source')].some((e) => /^Ground floor: Hall plug$/.test(e.textContent!)));
    await shot(page, 'desk-4-upstairs');

    // kept beside the house, not in it; there again after a reload
    assert.deepEqual(JSON.parse(readFileSync(side('desk'), 'utf8')).places, { '00124b00000000c0': 'stick' });
    assert.equal(readFileSync(join(dir, 'desk/house.yaml'), 'utf8'), before);
    assert.equal(await page.evaluate(() => (window as any).studio.ed.history.canUndo), false);
    await page.reload();
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    await study(page);
    assert.match(await said(page), /Radio map from 12 days ago/);

    // Render: the layer is offered, off; on, the poor line is thinner and in dashes, and lines follow the floors
    await render(page);
    const button = page.locator('.render-layers [data-layer=network]');
    assert.equal(await button.getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('.render-network').isVisible(), false);
    assert.equal((await layer(page)).pieces, 0);
    await button.click();
    await page.waitForFunction(() => (window as any).studio.render.viewer.core._network.mesh?.count > 0);
    assert.match(await page.locator('.render-network').innerText(), /Radio map from 12 days ago · 1 device is not placed/);
    const whole = await layer(page);
    assert.deepEqual(whole.radii, [14, 26, 40]);
    assert.ok(whole.pieces > 6, 'the poor and the fair lines are cut into dashes');
    assert.deepEqual(whole.tags, ['Bed lamp', 'Coordinator', 'Hall plug', '⚠ Hall motion'].sort());
    assert.ok(whole.layers.includes('network'));
    await shot(page, 'desk-5-render');
    // (Render starts on the ground floor: the button lifts the floors apart)
    await page.click('.render-floors [data-floor=all]');
    await page.waitForFunction((top) => { const m = (window as any).studio.render.viewer.core._network.mesh; let y = -1; for (let i = 0; i < m.count; i++) y = Math.max(y, m.instanceMatrix.array[i * 16 + 13]); return y > top + 0.5; }, whole.top);
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLElement>('.hv-net')].some((e) => e.innerText.includes('Bed lamp') && e.style.display !== 'none'));
    await shot(page, 'desk-6-render-apart');
    await button.click();
    await page.waitForFunction(() => !(window as any).studio.render.viewer.core._network.mesh && !document.querySelector('.hv-net'));
    await page.context().close();
  },

  /** ZHA's answer, a name that is markup, on a phone in Swedish; then the map is taken away. */
  async phone() {
    const page = await open('phone', { phone: true }), zha = map('zha-devices');
    zha.result.find((d: any) => d.ieee.endsWith('c4')).user_given_name = '<img src=x onerror="window.pwned=1">';
    await study(page);
    await shot(page, 'phone-1-empty');
    await give(page, 'zha.json', JSON.stringify(zha));
    await page.locator(`${card} .mesh-age`).waitFor();
    assert.match(await said(page), /Radiokarta, 12 dagar gammal · ZHA/);
    assert.match(await said(page), /<img src=x/);
    assert.equal(await fits(page), true);
    await shot(page, 'phone-2-map');
    await render(page);
    await page.evaluate(() => (document.querySelector('.render-layers [data-layer=network]') as HTMLElement).click());
    await page.waitForFunction(() => (window as any).studio.render.viewer.core._network.mesh?.count > 0);
    assert.ok((await layer(page)).tags.some((x) => x.includes('<img src=x')));
    assert.equal(await page.evaluate(() => (window as any).pwned), undefined);
    assert.equal(await page.locator('.study-card img, .hv-net img').count(), 0);
    await shot(page, 'phone-3-render');
    // gone: the file, the lines and the button
    await page.evaluate(() => (document.querySelector('.study-card [data-mesh=remove]') as HTMLElement).click());
    await page.waitForFunction(() => (document.querySelector('.render-layers [data-layer=network]') as HTMLElement).hidden && !document.querySelector('.hv-net'));
    assert.equal(await page.locator('.render-layers [data-layer=network]').isVisible(), false);
    for (let i = 0; i < 50 && existsSync(side('phone')); i++) await page.waitForTimeout(100);
    assert.equal(existsSync(side('phone')), false);
    await page.context().close();
  },

  /** A server that keeps nothing (the published site): the map is there until the page is closed, and says so. */
  async unkept() {
    const page = await open('plain', { url: plain.url });
    await study(page);
    await give(page, 'map.json', JSON.stringify(map('z2m-networkmap')));
    await page.locator(`${card} .mesh-age`).waitFor();
    assert.match(await said(page), /Kept until this page is closed/);
    assert.equal(await page.locator(`${card} .mesh-places li`).count(), 8, 'without Home Assistant no address is known: all are listed');
    assert.equal(await page.locator(`${card} li[data-node$=c1] button`).innerText(), 'It is Hall plug');
    await shot(page, 'desk-7-unplaced');
    assert.equal(existsSync(side('plain')), false);
    await page.context().close();
  },
};
try {
  const asked = process.argv.slice(2);
  for (const [name, run] of Object.entries(PARTS)) if (!asked.length || asked.includes(name)) { await run(); console.log(`mesh: ${name} ok`); }
  assert.deepEqual(errors, []);
  console.log('mesh: ok');
} finally {
  await browser.close();
  server.stop(true);
  plain.stop(true);
}

// #693: Underlay ▸ From map. bun test/browser/underlay-map.ts (installed Chrome or CHROME_PATH; UNDERLAY_SHOTS=<dir>
// keeps screenshots). Every tile is answered here by a fake: nothing leaves the machine. A house opened as a folder (the
// browser's private file system): without site.geo the entry says to place the house first and goes to Place on map;
// while a design is shown it is refused before any tile is asked; the street map's note comes first, then the picture
// is stored beside the house, scaled, turned and placed by site.geo and locked, with its credit; an aerial photo from
// Esri is never stored and is fetched again when the house is opened again.
import { strict as assert } from 'node:assert';
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { chromium, serveEditor, type Page } from './guard.ts';
import { cutPlacement, cutTiles, mapCut } from '../../src/app/underlay-map-logic.ts';
import { closeSettings } from './sections.ts';

/** A 256 × 256 PNG tile of one colour. */
function tilePng(r: number, g: number, b: number): Buffer {
  const W = 256, H = 256, raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) raw.set([r, g, b], y * (W * 3 + 1) + 1 + x * 3);
  const crc = (buf: Buffer) => { let c = ~0; for (const v of buf) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4); data.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const TILE = tilePng(120, 170, 110);

const shots = process.env.UNDERLAY_SHOTS ?? mkdtempSync(join(tmpdir(), 'hs-umap-'));
mkdirSync(shots, { recursive: true });
const PLOT = [-6, -5, 14, 11] as [number, number, number, number];
const GEO = { lat: 59.32507, lon: 18.07078, north_deg: 20, anchor: [3, -2] as [number, number] };
const yaml = readFileSync(join(import.meta.dir, '../fixtures/editor/house.yaml'), 'utf8').replace('site: {ground: false}', `site: {ground: false, plot: [${PLOT.join(', ')}]}`);
const server = serveEditor(() => new Map());
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });

const underlay = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.floors[0].underlay ?? null);
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready);
const toast = (page: Page) => page.locator('#toast').innerText();
const openTool = async (page: Page) => { if (await page.isVisible('#tools-more')) await page.click('#tools-more'); await page.click('[data-tool=underlay]'); };
const onDisk = (page: Page, dir: string) => page.evaluate(async (dir) => {
  try {
    const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('house')).getDirectoryHandle(dir);
    const out: Record<string, number> = {};
    for await (const [name, h] of (d as any).entries()) out[name] = (await (h as FileSystemFileHandle).getFile()).size;
    return out;
  } catch { return {}; }
}, dir);
const openFolder = async (page: Page) => {
  await page.click('#file-button');
  await page.click('#open-folder');
  await page.waitForFunction(() => /house\/house\.yaml/.test((window as any).studio.ed.source?.label ?? ''));
  await ready(page);
  await page.click('#views [data-view=plan]');
};
const choose = async (page: Page, service: string) => {
  await page.waitForSelector('dialog[data-ask-dialog] [data-ask-choice]');
  await page.click(`[data-ask-choice=${service}]`);
  await page.click('dialog[data-ask-dialog] [data-ask=ok]');
};
const near = (a: number[], b: number[], tol: number, what: string) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]!) < tol, `${what}: ${a} vs ${b}`));

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript(() => { (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('house', { create: true }); });
  const origin = new URL(String(server.url)).origin;
  const away: string[] = [];
  await ctx.route((u) => !['blob:', 'data:'].includes(u.protocol) && u.origin !== origin, (route) => {
    away.push(route.request().url());
    // the aerial photo has nothing closer than zoom 17 here
    if (Number(/World_Imagery\/MapServer\/tile\/(\d+)\//.exec(route.request().url())?.[1] ?? 0) > 17)
      return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' } });
    return route.fulfill({ body: TILE, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } });
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(String(server.url));
  await page.evaluate(async (yaml) => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('house', { create: true });
    const w = await (await d.getFileHandle('house.yaml', { create: true })).createWritable();
    await w.write(yaml); await w.close();
  }, yaml);
  await openFolder(page);
  await openTool(page);

  // --- without site.geo: set the place first, and the button goes there
  await page.click('[data-underlay=map]');
  await page.waitForSelector('dialog[data-ask-dialog]');
  assert.match(await page.locator('dialog[data-ask-dialog]').innerText(), /Place on map/);
  await page.click('dialog[data-ask-dialog] [data-ask=ok]');
  await page.locator('#house-settings [data-place-map]').waitFor({ state: 'visible' });
  await closeSettings(page);
  assert.equal(await underlay(page), null);
  assert.equal(away.length, 0, 'nothing asked without a place');

  await page.evaluate((geo) => (window as any).studio.ed.edit((d: any) => d.set(['site', 'geo'], geo)), GEO);
  await ready(page);
  await openTool(page);

  // --- while a building design is shown: refused, before any tile
  await page.evaluate(() => { const ed = (window as any).studio.ed; ed.designs = { buildings: ['Cottage'], house: ed.doc }; });
  await page.click('[data-underlay=map]');
  await page.waitForFunction(() => /while a design is shown/.test(document.querySelector('#toast')?.textContent ?? ''));
  assert.equal(await page.locator('dialog[data-ask-dialog]').count(), 0);
  await page.evaluate(() => { (window as any).studio.ed.designs = null; });
  assert.equal(await underlay(page), null);
  assert.equal(away.length, 0, 'nothing asked while a design is shown');

  // --- the street map: the choice, the note, then the tiles
  await page.click('[data-underlay=map]');
  await page.waitForSelector('dialog[data-ask-dialog] [data-ask-choice]');
  assert.match(await page.locator('dialog[data-ask-dialog]').innerText(), /0\.1\d m a pixel/);
  await choose(page, 'osm');
  await page.locator('.map-note').waitFor();
  assert.match(await page.locator('.map-note').innerText(), /tile\.openstreetmap\.org.*IP address/s);
  assert.equal(away.length, 0, 'no tile before the note is answered');
  await page.click('[data-surround=agree]');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].underlay);
  await ready(page);

  const geo = { lat: GEO.lat, lon: GEO.lon, north: GEO.north_deg, anchor: GEO.anchor }, cut = mapCut(geo, PLOT), want = cutPlacement(geo, cut);
  let u = await underlay(page);
  assert.equal(u.image, 'references/map-openstreetmap.png');
  assert.equal(u.locked, true, 'locked from the start');
  assert.equal(u.credit, '© OpenStreetMap contributors');
  near(u.at, want.at, 0.002, 'centre');
  assert.ok(Math.abs(u.width - want.width) < 0.002, `width ${u.width} vs ${want.width}`);
  assert.equal(u.rot, 20, 'turned to north');
  // its scale and place against site.geo: about 0.15 m a pixel this far north, and the anchor's lat/lon on the anchor
  await page.waitForFunction(() => !!document.querySelector('#plan-paper .underlay-image'));      // drawn once it is decoded, which a busy computer does later
  const { w: pw, aspect } = await page.evaluate(async () => {
    const img = document.querySelector('#plan-paper .underlay-image') as SVGImageElement;
    const i = new Image(); i.src = img.href.baseVal; await i.decode();
    return { w: i.naturalWidth, aspect: i.naturalHeight / i.naturalWidth };
  });
  assert.equal(pw, cut.x1 - cut.x0, 'one picture pixel is one map pixel');
  const mpp = u.width / pw;
  assert.ok(mpp > 0.1 && mpp < 0.2, `metres a pixel: ${mpp}`);
  const [ax, ay] = (() => { const n = 2 ** cut.z, r = GEO.lat * Math.PI / 180; return [(GEO.lon + 180) / 360 * n * 256, (1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n * 256]; })();
  const fx = (ax - cut.x0) / pw, fy = (ay - cut.y0) / (cut.y1 - cut.y0), a = u.rot * Math.PI / 180;
  const lx = (fx - 0.5) * u.width, ly = (0.5 - fy) * u.width * aspect;
  near([u.at[0] + lx * Math.cos(a) - ly * Math.sin(a), u.at[1] + lx * Math.sin(a) + ly * Math.cos(a)], GEO.anchor, 0.08, 'the anchor');
  assert.equal(away.length, cutTiles(cut).length, 'each tile once');
  assert.ok(away.every((x) => x.startsWith(`https://tile.openstreetmap.org/${cut.z}/`)), away[0]);
  const files = await onDisk(page, 'references');
  assert.ok(files['map-openstreetmap.png']! > 0, `stored beside the house: ${JSON.stringify(files)}`);
  assert.equal(await page.locator('#plan-paper .underlay-credit').textContent(), '© OpenStreetMap contributors');
  assert.equal(await page.isDisabled('[data-underlay=move]'), true, 'locked: no moving');
  await page.screenshot({ path: join(shots, 'underlay-map-osm.png') });

  // --- the aerial photo: never stored, fetched again on opening
  const before = away.length;
  await page.click('[data-underlay=map]');
  await choose(page, 'esri');
  await page.locator('.map-note').waitFor();
  assert.match(await page.locator('.map-note').innerText(), /server\.arcgisonline\.com/);
  await page.click('[data-surround=agree]');
  await page.waitForSelector('dialog[data-ask-dialog]');
  assert.match(await page.locator('dialog[data-ask-dialog]').innerText(), /Replace the plan picture/);
  await page.click('dialog[data-ask-dialog] [data-ask=ok]');
  await page.waitForFunction(() => /^map:esri\//.test((window as any).studio.ed.raw.floors[0].underlay?.image ?? ''));
  await ready(page);
  u = await underlay(page);
  assert.match(u.credit, /Powered by Esri/);
  assert.match(u.image, /^map:esri\/17\//, 'a coarser zoom where the photo stops');
  assert.equal(u.locked, true);
  assert.ok(away.slice(before).every((x) => x.startsWith('https://server.arcgisonline.com/')) && away.length > before);
  assert.deepEqual(Object.keys(await onDisk(page, 'references')), ['map-openstreetmap.png'], 'the aerial photo is not stored');
  assert.match(await toast(page), /Not saved/);
  await page.click('#file-button');
  await page.click('#menu-save');
  await page.waitForFunction(() => !(window as any).studio.ed.dirty);

  const again = await ctx.newPage();
  again.on('pageerror', (e) => errors.push(e.message));
  await again.goto(String(server.url));
  const was = away.length;
  await openFolder(again);
  await again.waitForFunction(() => !!document.querySelector('#plan-paper .underlay-image'));
  assert.ok(away.length > was && away.slice(was).every((x) => x.startsWith('https://server.arcgisonline.com/')), 'fetched again, the note already answered');
  assert.match(await again.locator('#plan-paper .underlay-credit').textContent() ?? '', /Powered by Esri/);
  await again.screenshot({ path: join(shots, 'underlay-map-esri.png') });
  assert.deepEqual(errors, []);
  console.log('underlay-map: ok');
} finally {
  await browser.close();
  server.stop(true);
}

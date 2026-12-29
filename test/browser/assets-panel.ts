// The assets dialog (#350): inventory of synthetic files, a previewed bulk relink that is one undo step, and a cancel that changes nothing.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';
import { openSection } from './sections.ts';

const png = (w: number, h: number) => { const b = new Uint8Array(40); new DataView(b.buffer).setUint32(0, 0x89504e47); new DataView(b.buffer).setUint32(16, w); new DataView(b.buffer).setUint32(20, h); return b; };
function glb(json: object): Uint8Array {
  const j = new TextEncoder().encode(JSON.stringify(json)); const jp = new Uint8Array(Math.ceil(j.length / 4) * 4).fill(32); jp.set(j);
  const out = new Uint8Array(20 + jp.length); const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, jp.length, true); dv.setUint32(16, 0x4e4f534a, true); out.set(jp, 20);
  return out;
}
const chair = glb({ asset: { version: '2.0', copyright: 'CC0' }, meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }], accessors: [{ count: 8 }, { count: 36 }] });

const dir = mkdtempSync(join(tmpdir(), 'assets-panel-'));
mkdirSync(join(dir, 'models')); mkdirSync(join(dir, 'textures'));
writeFileSync(join(dir, 'models/chair.glb'), chair);
writeFileSync(join(dir, 'models/chair-copy.glb'), chair);
writeFileSync(join(dir, 'textures/oak.png'), png(64, 64));
writeFileSync(join(dir, 'house.yaml'), `house: Assets
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0]}
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]], floor: wood_floor}
    furniture:
      - {id: a, type: box, at: [1, 1], size: [1, 1, 1], datasheet: models/chair.glb} # keep
      - {id: b, type: box, at: [3, 1], size: [1, 1, 1], datasheet: models/chair.glb}
      - {id: c, type: box, at: [5, 1], size: [1, 1, 1], datasheet: models/gone.glb}
`);

const server = serveEditor(() => new Map([['assets', dir]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const shots = process.env.SHOTS;
try {
  for (const width of [1280, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 840 }, hasTouch: true });
    page.on('console', (m) => { if (process.env.DEBUG_PAGE) console.log(m.text()); }); page.on('pageerror', (e) => console.log('ERR', e.message));
    await page.goto(server.url + '?example=assets&view=plan');
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
    const original = await text();
    await openSection(page, 'files');
    await page.tap('#menu-assets');
    const d = page.locator('dialog.assets');
    await d.locator('tbody tr').nth(1).waitFor();
    const body = await d.innerText();
    assert.match(body, /models\/chair\.glb/);
    assert.match(body, /12/);                                   // triangles
    assert.match(body, /same as models\/chair-copy\.glb/);       // duplicate
    assert.match(body, /missing/);                              // gone.glb
    assert.match(body, /1 missing/);
    // preview, then cancel: nothing changes
    await d.getByLabel('Relink from').fill('models/chair.glb');
    await d.getByLabel('Relink to').fill('models/chair-copy.glb');
    await d.locator('.assets-preview li').first().waitFor();
    assert.equal(await d.locator('.assets-preview li').count(), 2);
    assert.equal(await text(), original);
    if (shots && width === 375) await page.screenshot({ path: `${shots}/assets-375-preview.png` });
    await d.locator('.assets-cancel').tap();
    assert.equal(await d.locator('.assets-preview li').count(), 0);
    assert.equal(await text(), original);
    assert.equal(await page.evaluate(() => (window as any).studio.ed.history.canUndo), false);
    // an unsafe target is refused
    await d.getByLabel('Relink from').fill('models/chair.glb');
    await d.getByLabel('Relink to').fill('../x.glb');
    await d.locator('.assets-preview .err').waitFor();
    assert.equal(await d.locator('.assets-apply').isDisabled(), true);
    // apply: both references change in one undo step, comments stay
    await d.getByLabel('Relink to').fill('models/chair-copy.glb');
    await d.locator('.assets-preview li').first().waitFor();
    if (shots && width === 1280) await page.screenshot({ path: `${shots}/assets-1280-preview.png` });
    await d.locator('.assets-apply').tap();
    await page.waitForFunction(() => !(window as any).studio.ed.doc.toString().includes('models/chair.glb'));
    const after = await text();
    assert.equal((after.match(/models\/chair-copy\.glb/g) ?? []).length, 2);
    assert.ok(after.includes('# keep'));
    await page.evaluate(() => (window as any).studio.ed.undo());
    assert.equal(await text(), original);
    assert.equal(await page.evaluate(() => (window as any).studio.ed.history.canUndo), false);
    if (shots && width === 1280) { await page.screenshot({ path: `${shots}/assets-1280.png` }); }
    await d.locator('header button').tap();
    await page.close();
  }
} finally {
  await browser.close();
  server.stop(true);
}

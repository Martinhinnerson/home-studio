// #188: the palette picker in the Paint tool: search (accent-folded), pick makes a material with `paint:` and arms the
// tool, a second pick reuses it, one undo removes it. Uses a temporary config folder and the made-up example palette.
import { strict as assert } from 'node:assert';
import { copyFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.SHOT_DIR;
const config = mkdtempSync(join(tmpdir(), 'hs-palpick-'));
mkdirSync(join(config, 'palettes'));
copyFileSync(join(import.meta.dir, '../fixtures/palettes/example.json'), join(config, 'palettes/example.json'));
process.env.HOME_STUDIO_CONFIG = config;
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  for (const width of [1280, 375]) {
    const page = await (await browser.newContext({ viewport: { width, height: width > 600 ? 900 : 800 } })).newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(server.url + '?example=workshop&view=floor');
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    const raw = () => page.evaluate(() => (window as any).studio.ed.raw);
    const settle = () => page.waitForFunction(() => (window as any).studio.ed.ready);
    await page.evaluate(() => document.querySelector<HTMLElement>('#tools [data-tool=paint]')!.click());
    await page.locator('.paint-picker').waitFor();
    await page.evaluate(() => { const line = document.querySelector<HTMLDetailsElement>('[data-fold=makers]')!; line.open = true; });      // folded at first (#1003)
    await page.waitForSelector('.palette-picker .pp-swatch');
    assert.ok(await page.locator('.palette-picker .pp-diff').isVisible(), 'the swatch-versus-3D note shows');
    const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}-${width}.png`) }); };
    await shot('01-picker');

    await page.fill('.pp-search', 'vagskum');
    assert.equal(await page.locator('.pp-grid .pp-swatch').count(), 1, 'an unaccented query finds Vågskum');
    assert.match(await page.locator('.pp-grid .pp-swatch').innerText(), /Vågskum[\s\S]*example 0101/);
    await page.fill('.pp-search', 's1002g');
    assert.equal(await page.locator('.pp-grid .pp-swatch').count(), 1, 'NCS without spaces finds it');
    await page.fill('.pp-search', 'nothing-like-this');
    assert.equal(await page.locator('.pp-grid .pp-swatch').count(), 0);
    await page.fill('.pp-search', 'vagskum');

    assert.equal((await raw()).materials?.example_0101, undefined);
    await page.click('.pp-grid .pp-swatch');
    await settle();
    const first = (await raw()).materials.example_0101;
    assert.equal(first.color, '#e4e7e2');
    assert.deepEqual(first.paint, { vendor: 'example', code: '0101', name: 'Vågskum', ncs: 'S 1002-G' });
    assert.equal(await page.evaluate(() => (window as any).studio.tools.paint?.material ?? (window as any).studio.tools.get?.('paint')?.material), 'example_0101', 'the tool is armed with it');
    assert.equal(await page.locator('.pp-house .pp-swatch').count(), 1, 'it shows in This house');
    await shot('02-picked');

    // a second pick reuses it
    await page.click('.pp-grid .pp-swatch');
    await settle();
    assert.deepEqual(Object.keys((await raw()).materials).filter(k => k.startsWith('example')), ['example_0101']);

    // one undo removes the material
    await page.evaluate(() => (window as any).studio.ed.undo());
    await settle();
    assert.equal((await raw()).materials?.example_0101, undefined, 'one undo step removes the paint material');
    // drift: a house material whose colour differs from the palette offers "Update colour", one undo step
    await page.evaluate(() => { const ed = (window as any).studio.ed; ed.edit((d: any) => { d.set(['materials'], { drifty: { name: 'Drifty', color: '#101010', paint: { vendor: 'example', code: '0102' } } }); }); });
    await settle();
    await page.waitForSelector('.pp-drift .pp-update');
    assert.match(await page.locator('.pp-drift-row').innerText(), /example 0102[\s\S]*#efece4/);
    assert.equal((await raw()).materials.drifty.color, '#101010', 'never changed silently');
    await shot('03-drift');
    await page.click('.pp-drift .pp-update');
    await settle();
    assert.equal((await raw()).materials.drifty.color, '#efece4');
    assert.equal(await page.locator('.pp-drift .pp-update').count(), 0, 'the notice goes away');
    await page.evaluate(() => (window as any).studio.ed.undo());
    await settle();
    assert.equal((await raw()).materials.drifty.color, '#101010', 'one undo restores the colour');
    await page.waitForSelector('.pp-drift .pp-update');
    await page.context().close();
  }
  assert.deepEqual(errors, []);
  console.log('palette-picker: ok');
} finally {
  await browser.close();
  server.stop(true);
}

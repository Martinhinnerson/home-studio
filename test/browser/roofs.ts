// The Roof tool (#117): K picks it; a click inside the outer walls puts a gable roof on them (roof.add),
// Properties changes its pitch (roof.set), the tool bar adds a dormer and a chimney, dragging the ridge
// marker changes the pitch, undo takes a step back, and the Outside view builds the roof.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync, readFileSync } from 'node:fs';
import type { Page } from 'playwright-core';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.ROOF_SHOTS ?? join(import.meta.dir, '../../out/roofs-shots');
mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=plan');
  const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready);
  await ready();
  // outer walls, 25 cm, for the roof to rest on
  await page.evaluate(() => {
    const { ed } = (window as any).studio;
    ed.load(ed.doc.toString().replace(/\{from: (\[[^\]]*\]), to: (\[[^\]]*\])\}/g, '{from: $1, to: $2, outer: true, thickness: 0.25}'), ed.source);
  });
  await ready();
  const roofs = () => page.evaluate(() => (window as any).studio.ed.raw.site?.roofs ?? []);
  /** The page point of a house point on the viewed floor. */
  const at = (p: [number, number, number]) => page.evaluate((p) => {
    const { vp } = (window as any).studio;
    const [x, y] = vp.toScreen(p);
    const b = vp.el.getBoundingClientRect();
    return [b.left + x, b.top + y] as [number, number];
  }, p);

  await page.keyboard.press('k');
  await page.waitForFunction(() => document.querySelector('#tools [data-tool=roof]')?.classList.contains('on'));
  assert(await page.locator('#tool-options select[aria-label="Roof type"]').isVisible(), 'the tool bar has the roof type');

  // hover shows the preview, a click puts the roof on the outer walls and selects it
  const mid = await at([3, 2, 0]);
  await page.mouse.move(mid[0], mid[1]);
  await page.mouse.move(mid[0] + 3, mid[1] + 2);
  assert(await page.evaluate(() => !!(window as any).studio.vp.overlay.children.length), 'a preview is drawn');
  await page.mouse.click(mid[0], mid[1]);
  await page.waitForFunction(() => (window as any).studio.ed.raw.site?.roofs?.length === 1);
  assert.deepEqual(await roofs(), [{ name: 'Roof', floor: 'main', type: 'gable', pitch: 35, overhang: 0.4 }]);
  await page.waitForFunction(() => (window as any).studio.ed.selection?.kind === 'roof');
  await ready();

  // Properties: the pitch through roof.set
  const panel = page.locator('#properties');
  await page.click('[role=tab][data-tab=properties]');
  await page.waitForFunction(() => /Roof · Roof/.test(document.querySelector('#properties')?.textContent ?? ''));
  const pitch = panel.getByLabel('Pitch', { exact: true });
  await pitch.fill('30');
  await pitch.press('Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.roofs[0].pitch === 30);
  await ready();

  // #739: the heights say what they are above; the tag stays inside the view; the roof type's label is not the tool's name
  const heights = await panel.locator('[data-roof=heights]').innerText();
  assert(/Ridge.* above /.test(heights) && /Eaves.* above /.test(heights), `heights say above what: ${heights}`);
  const tag = await page.evaluate(() => { const e = [...document.querySelectorAll('.tool-tag')].find((x) => /ridge/.test(x.textContent ?? '')); const r = e?.getBoundingClientRect(), v = (window as any).studio.vp.el.getBoundingClientRect(); return r ? { l: r.left - v.left, r: v.right - r.right } : null; });
  assert(tag && tag.l >= 0 && tag.r >= 0, `the roof tag is whole in the view: ${JSON.stringify(tag)}`);
  assert.equal(await page.locator('#tool-options label:has(select[aria-label="Roof type"])').innerText().then((x) => x.split('\n')[0]), 'Type');

  // drag the ridge marker up: a steeper roof, one undo step
  const handle = await at([3, 2, 0.05]);
  await page.mouse.move(handle[0], handle[1]);
  await page.mouse.down();
  await page.mouse.move(handle[0] + 20, handle[1] - 40, { steps: 5 });
  await page.mouse.up();
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.roofs[0].pitch === 40);   // 40 px up: 10°
  await ready();
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.roofs[0].pitch === 30);
  await ready();
  // the eave marker dragged out: a wider overhang
  await page.click('#zoom-out');   // the floating tool bar covers the bottom edge of the view
  await page.waitForTimeout(300);
  const eave = await at([3, -0.525, 0.05]);
  await page.mouse.move(eave[0], eave[1]);
  await page.mouse.down();
  const px = await page.evaluate(() => 1 / (window as any).studio.vp.metresPerPixel());
  await page.mouse.move(eave[0], eave[1] + 0.2 * px, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() => Math.abs((window as any).studio.ed.raw.site.roofs[0].overhang - 0.6) < 0.03);
  await ready();
  // the tool bar: a dormer and a chimney
  await page.click('#tool-options [data-act=dormer]');
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.roofs[0].dormers?.length === 1);
  await page.click('#tool-options [data-act=chimney]');
  await page.waitForFunction(() => !!(window as any).studio.ed.raw.site.roofs[0].chimney);
  await ready();
  const r = (await roofs())[0];
  assert.equal(r.dormers.length, 1);
  assert.deepEqual([r.dormers[0].side, r.dormers[0].at], ['s', 3]);   // the default made smaller to fit this small roof
  assert.deepEqual(r.chimney, { at: [3, 2] });

  await page.screenshot({ path: join(shots, 'roof-plan.png') });

  // the Outside view builds it: the roof, the dormer and the chimney
  await page.keyboard.press('1');
  await page.waitForFunction(() => (window as any).studio.vp.site);
  await ready();
  await page.waitForFunction(() => (window as any).studio.vp.objectsWhere((x: any) => String(x.src ?? '').startsWith('site.roofs[0]')).length > 0);
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(shots, 'roof-outside.png') });

  // #749: on a phone the tool bar floats over the bottom of the view; framing the roof leaves it clear
  const wall = (a: string, b: string) => `      - {from: ${a}, to: ${b}, outer: true, thickness: 0.25}`;
  const walls = [wall('[0, 0]', '[5, 0]'), wall('[5, 0]', '[5, 14]'), wall('[5, 14]', '[0, 14]'), wall('[0, 14]', '[0, 0]')].join('\n');
  const house = `house: Phone\nsite: {ground: false}\nfloors:\n  - id: ground\n    z: 0\n    walls:\n${walls}\n  - id: roof\n    name: Roof\n    kind: roof\n    roofs:\n      - {name: Main, type: gable, pitch: 35, overhang: 0.4}\n`;
  const phone = await browser.newPage({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  phone.on('pageerror', (e) => errors.push(e.message));
  await phone.goto(server.url + '?example=workshop&view=plan');
  await phone.waitForFunction(() => (window as any).studio?.ed.ready);
  await phone.evaluate((t) => { const { ed } = (window as any).studio; ed.load(t, ed.source); }, house);
  await phone.waitForFunction(() => (window as any).studio.ed.ready);
  await phone.evaluate(() => (document.querySelector('#floors [data-roof]') as HTMLElement).click());
  await phone.waitForFunction(() => (window as any).studio.vp.roof);
  await phone.evaluate(() => (document.querySelector('#tools [data-tool=roof]') as HTMLElement).click());
  await phone.waitForFunction(() => document.querySelector('#tools [data-tool=roof]')?.classList.contains('on'));
  await phone.waitForTimeout(400);
  await phone.evaluate(() => (window as any).studio.vp.frame());
  await phone.waitForTimeout(300);
  const clear = await phone.evaluate(() => {
    const { vp } = (window as any).studio;
    const box = vp.roofFocus?.() ?? vp.modelBox(true);
    const v = vp.el.getBoundingClientRect(), bar = document.querySelector('#context-bar')!.getBoundingClientRect();
    const ys: number[] = [], xs: number[] = [];
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const [px, py] = vp.toScreen([x, y, z]);
      xs.push(v.left + px); ys.push(v.top + py);
    }
    return { bar: { top: bar.top, bottom: bar.bottom }, view: { left: v.left, right: v.right, top: v.top }, top: Math.min(...ys), bottom: Math.max(...ys), left: Math.min(...xs), right: Math.max(...xs) };
  });
  assert(clear.bottom <= clear.bar.top, `the roof clears the tool bar: ${JSON.stringify(clear)}`);
  assert(clear.top >= clear.view.top && clear.left >= clear.view.left - 1 && clear.right <= clear.view.right + 1, `the roof is in view: ${JSON.stringify(clear)}`);
  await phone.screenshot({ path: join(shots, 'roof-phone.png') });

  // #881: a flat roof's edge is an overhang or a parapet, in Properties and in Search; one undo step each
  const flat = (parapet: string) => readFileSync(join(import.meta.dir, '../fixtures/parapet/house.yaml'), 'utf8').replace('parapet: {height: 0.5, cap: black}', parapet);
  const roofState = (p: Page) => p.evaluate(() => (window as any).studio.ed.raw.floors.at(-1).roofs[0]);
  const openFlat = async (p: Page, text: string) => {
    await p.goto(server.url + '?example=workshop&view=plan');
    await p.waitForFunction(() => (window as any).studio?.ed.ready);
    await p.evaluate((t) => { const { ed } = (window as any).studio; ed.load(t, ed.source); }, text);
    await p.waitForFunction(() => (window as any).studio.ed.ready && (window as any).studio.ed.raw.house === 'L-house');
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'roof.roofs[0]' })); });
    await p.waitForFunction(() => (window as any).studio.ed.selection?.kind === 'roof');
  };
  await openFlat(page, flat('overhang: 0.4'));
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('parapet');
  await page.waitForFunction(() => /Edge of a flat roof/.test([...document.querySelectorAll('.cmd-row')].find((b) => (b as HTMLElement).dataset.command === 'roof-edge' && !b.querySelector('.cmd-why'))?.textContent ?? ''));
  await page.locator('.cmd-row[data-command="roof-edge"]').press('Enter');
  const edge = page.locator('#panel-body [data-roof="edge"] select');
  await edge.waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.activeElement?.closest('[data-roof="edge"]'));
  await page.keyboard.type('parapet');                                     // by keyboard alone
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors.at(-1).roofs[0].parapet?.height === 0.4);
  const height = page.locator('#panel-body').getByLabel('Parapet height', { exact: true });
  await height.fill('0.6');
  await height.press('Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors.at(-1).roofs[0].parapet?.height === 0.6);
  assert.equal(await page.locator('#panel-body').getByLabel('Overhang', { exact: true }).count(), 0, 'no overhang beside a parapet');
  assert.ok(await page.locator('#panel-body').getByText('Capping', { exact: true }).count(), 'the capping is under Look');
  assert.equal((await roofState(page)).overhang, 0.4, 'the overhang waits in the file');
  await page.screenshot({ path: join(shots, 'parapet-panel.png') });
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press('1');
  await page.waitForFunction(() => (window as any).studio.vp.site && (window as any).studio.ed.ready);
  await page.waitForFunction(() => (window as any).studio.vp.objectsWhere((x: any) => String(x.src ?? '').startsWith('roof.roofs[0]')).length > 0);
  await page.screenshot({ path: join(shots, 'parapet-outside.png') });
  await page.evaluate(() => (window as any).studio.ed.undo());
  assert.deepEqual((await roofState(page)).parapet, { height: 0.4 }, 'one step back: the height');
  await page.evaluate(() => (window as any).studio.ed.undo());
  assert.equal((await roofState(page)).parapet, undefined, 'one more: the overhang');

  // on a phone, in Swedish, dark, in feet and inches
  const small = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  await small.addInitScript(() => { localStorage.setItem('home-studio:language', 'sv'); localStorage.setItem('home-studio:theme', 'dark'); localStorage.setItem('home-studio:units', 'ft-in'); });
  const sv = await small.newPage();
  sv.on('pageerror', (e) => errors.push(e.message));
  await openFlat(sv, flat('parapet: {height: 0.6096}'));
  await sv.evaluate(() => (document.querySelector('[role=tab][data-tab=properties]') as HTMLElement).click());
  const high = sv.locator('#panel-body').getByLabel('Sarghöjd', { exact: true });
  await high.waitFor({ state: 'visible' });
  assert.match(await high.inputValue(), /2['′]/, 'two feet');
  await high.fill('1\' 6"');
  await high.press('Enter');
  await sv.waitForFunction(() => Math.abs((window as any).studio.ed.raw.floors.at(-1).roofs[0].parapet?.height - 0.4572) < 0.001);
  assert.ok(await sv.locator('#panel-body').getByText('Krönbeslag', { exact: true }).count());
  const wide = await sv.evaluate(() => { const b = document.querySelector('#panel-body')!; return [b.scrollWidth, b.clientWidth]; });
  assert.ok(wide[0]! <= wide[1]! + 1, `the panel fits 390 px: ${wide}`);
  await high.scrollIntoViewIfNeeded();
  await sv.screenshot({ path: join(shots, 'parapet-phone-sv.png') });

  assert.deepEqual(errors, []);
  console.log('roofs: ok');
} finally {
  await browser.close();
  server.stop(true);
}


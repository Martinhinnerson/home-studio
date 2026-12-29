// The Roof entry of the floor list (#423), with the roofs on a roof level (#368) and the old way
// (site.roofs): the roof plan and 3D, selecting a roof, dormer and roof window, the Roof tool, the
// inspector, delete and one undo each, and ordinary tools going back to the top floor.
// And solar panels on the slopes (#878). Screenshots: ROOFLEVEL_SHOTS (default out/roof-level-shots).
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium, serveEditor } from './guard.ts';
import { pressInShow } from './show-open.ts';
import { thisFloor } from './sections.ts';

const shots = process.env.ROOFLEVEL_SHOTS ?? join(import.meta.dir, '../../out/roof-level-shots');
mkdirSync(shots, { recursive: true });
const wall = (a: string, b: string) => `      - {from: ${a}, to: ${b}, outer: true, thickness: 0.25}`;
const walls = [wall('[0, 0]', '[7, 0]'), wall('[7, 0]', '[7, 7]'), wall('[7, 7]', '[0, 7]'), wall('[0, 7]', '[0, 0]')].join('\n');
const roof = `{name: Main, type: gable, pitch: 35, overhang: 0.4, dormers: [{side: s, at: 2, width: 1.4}], windows: [{side: n, at: 5, up: 0.6, width: 0.8, height: 1}]}`;
const floors = ['ground', 'upper'].map((id, i) => `  - id: ${id}\n    z: ${i * 2.8}\n    walls:\n${walls}\n    rooms:\n      - {key: ${id}_room, name: Room ${i + 1}, rects: [[0, 0, 7, 7]], floor: wood_floor}`).join('\n');
const houses = {
  level: `house: Level\nsite: {ground: false}\nfloors:\n${floors}\n  - id: roof\n    name: Roof\n    kind: roof\n    roofs:\n      - ${roof}\n`,
  old: `house: Old\nsite:\n  ground: false\n  roofs:\n    - ${roof}\nfloors:\n${floors}\n`,
};

const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  for (const [form, text] of Object.entries(houses)) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(server.url + '?example=workshop&view=plan');
    const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready, null, { timeout: 15000 });
    await ready();
    await page.evaluate((t) => { const { ed } = (window as any).studio; ed.load(t, ed.source); }, text);
    await ready();
    const shot = (name: string) => page.screenshot({ path: join(shots, `${form}-${name}.png`) });
    const state = () => page.evaluate(() => {
      const { ed, vp } = (window as any).studio, raw = ed.raw;
      const level = raw.floors.find((f: any) => f.kind === 'roof');
      return { roof: vp.roof, floor: vp.floor, site: vp.site, roofs: (level ? level.roofs : raw.site.roofs) ?? [], floors: raw.floors.map((f: any) => f.id),
        old: raw.site?.roofs?.length ?? 0, sel: ed.selection ? { kind: ed.selection.kind, path: ed.selection.path.join('/') } : null, error: ed.error ?? null };
    });
    const until = (fn: string) => page.waitForFunction(fn, null, { timeout: 8000 }).catch(async (e) => { await shot('fail'); console.log(await state()); throw e; });
    const roofsJs = `(window.studio.ed.raw.floors.find(f => f.kind === 'roof')?.roofs ?? window.studio.ed.raw.site.roofs ?? [])`;
    const at = (p: [number, number, number]) => page.evaluate((p) => {
      const { vp } = (window as any).studio;
      const [x, y] = vp.toScreen(p);
      const b = vp.el.getBoundingClientRect();
      return [b.left + x, b.top + y] as [number, number];
    }, p);
    const fz = () => page.evaluate(() => (window as any).studio.vp.floorZ());
    const click = async (x: number, y: number) => { const p = await at([x, y, await fz()]); await page.mouse.click(p[0], p[1]); };
    const undo = async (fn: string) => { await page.keyboard.press('Control+z'); await until(fn); await ready(); };
    const base = form === 'level' ? 'floors/2/roofs/0' : 'site/roofs/0';

    // the floor list has Roof on top; the floor under it shows the roof dashed
    assert.deepEqual(await page.locator('#floors button').allTextContents(), ['Roof', 'Upper', 'Ground', 'Whole plot']);
    await page.click('#floors button[title^="upper ·"]');
    await until(`document.querySelectorAll('[data-roof-outline]').length === 1`);
    await shot('top-floor');
    await page.click('#floors [data-roof]');
    await until(`window.studio.vp.roof && document.querySelector('[data-roof] [data-roof-part]')`);
    await ready();
    assert.equal((await state()).floor, 1);
    await shot('roof-plan');

    // Select: the roof, then the inspector's pitch; one undo
    await click(5.5, 1);
    await until(`window.studio.ed.selection?.kind === 'roof'`);
    assert.equal((await state()).sel!.path, base);
    await page.click('[role=tab][data-tab=properties]');
    const pitch = page.locator('#properties').getByLabel('Pitch', { exact: true });
    await pitch.fill('40');
    await pitch.press('Enter');
    await until(`${roofsJs}[0].pitch === 40`);
    await ready();
    await shot('roof-selected');
    await undo(`${roofsJs}[0].pitch === 35`);

    // a roof window: pick it, move it from the inspector, delete it, undo each
    const cos = Math.cos((35 * Math.PI) / 180);
    await click(5, 7 - 1.1 * cos);
    await until(`window.studio.ed.selection?.path.join('/') === '${base}/windows/0'`);
    const mid = page.locator('#properties').getByLabel('Middle at', { exact: true });
    await mid.fill('4');
    await mid.press('Enter');
    await until(`${roofsJs}[0].windows[0].at === 4`);
    await ready();
    await undo(`${roofsJs}[0].windows[0].at === 5`);
    await click(5, 7 - 1.1 * cos);
    await until(`window.studio.ed.selection?.path.join('/') === '${base}/windows/0'`);
    await page.keyboard.press('Delete');
    await until(`!${roofsJs}[0].windows?.length`);
    await ready();
    await undo(`${roofsJs}[0].windows?.length === 1`);

    // a dormer: pick, delete, undo
    await click(2, 1.6);
    await until(`window.studio.ed.selection?.path.join('/') === '${base}/dormers/0'`);
    assert.match(await page.locator('#panel').innerText(), /Delete dormer/, 'the button says what goes');
    await page.keyboard.press('Delete');
    await until(`!${roofsJs}[0].dormers?.length`);
    await ready();
    await undo(`${roofsJs}[0].dormers?.length === 1`);

    // the roof: delete, undo
    await click(5.5, 1);
    await until(`window.studio.ed.selection?.path.join('/') === '${base}'`);
    await page.keyboard.press('Delete');
    await until(`${roofsJs}.length === 0`);
    await ready();
    assert.equal(await page.locator('#floors [data-roof]').count(), 1, 'the Roof entry stays while it is chosen');
    await undo(`${roofsJs}.length === 1`);

    // #872: with Select the selected roof has its handles: a side sizes it, a drag on the roof moves it, R turns it
    await click(5.5, 1);
    await until(`window.studio.ed.selection?.path.join('/') === '${base}'`);
    await until(`document.querySelectorAll('.roof-handle:not([hidden])').length >= 6`);
    await shot('roof-handles');
    const pull = async (x: number, y: number, dx: number, dy: number) => {
      const z = await fz(), a = await at([x, y, z]), b = await at([x + dx, y + dy, z]);
      await page.mouse.move(a[0], a[1]);
      await page.mouse.down();
      await page.mouse.move(b[0], b[1], { steps: 5 });
      await page.mouse.up();
    };
    await pull(7.525, 3.5, 1, 0);                                       // the east side: the gable's overhang past the walls
    await until(`Math.abs((${roofsJs}[0].rect?.[2] ?? 0) - 8.125) < 0.08 && ${roofsJs}[0].rect[0] === -0.125`);
    await ready();
    await undo(`!${roofsJs}[0].rect`);
    await click(5.5, 1);
    await until(`window.studio.ed.selection?.path.join('/') === '${base}'`);
    await pull(5.5, 1, 1, 0);
    await until(`Math.abs((${roofsJs}[0].rect?.[0] ?? 0) - 0.875) < 0.08 && Math.abs(${roofsJs}[0].dormers[0].at - 3) < 0.08`);
    await ready();
    await undo(`!${roofsJs}[0].rect`);
    await click(5.5, 1);
    await until(`window.studio.ed.selection?.path.join('/') === '${base}'`);
    await page.keyboard.press('r');
    await until(`${roofsJs}[0].dormers[0].side === 'e'`);
    await ready();
    await undo(`${roofsJs}[0].dormers[0].side === 's'`);

    // the Roof tool stays on the roof level: drag the ridge marker, add a roof window, undo each
    await page.keyboard.press('k');
    await until(`window.studio.vp.roof && document.querySelector('#tools [data-tool=roof]').classList.contains('on')`);
    await click(5.5, 1);
    await until(`window.studio.ed.selection?.path.join('/') === '${base}'`);
    const h = await at([3.5, 3.5, await fz() + 0.05]);
    await page.mouse.move(h[0], h[1]);
    await page.mouse.down();
    await page.mouse.move(h[0], h[1] - 40, { steps: 5 });
    await page.mouse.up();
    await until(`${roofsJs}[0].pitch === 45`);
    await ready();
    await shot('roof-tool');
    await undo(`${roofsJs}[0].pitch === 35`);
    await click(5.5, 1);
    await page.click('#tool-options [data-act=window]');
    await until(`${roofsJs}[0].windows.length === 2`);
    await ready();
    await undo(`${roofsJs}[0].windows.length === 1`);
    assert.equal((await state()).old, form === 'old' ? 1 : 0, 'the file keeps its roofs where it had them');

    // a second roof over an outline, resting on the lower floor; undo
    await page.selectOption('#tool-options select[aria-label="Rests on"]', 'ground');
    await page.selectOption('#tool-options select[aria-label="Roof outline"]', 'outline');
    await click(8, 1);
    await click(10, 4);
    await until(`${roofsJs}.length === 2 && ${roofsJs}[1].floor === 'ground'`);
    await until(`window.studio.ed.selection?.path.join('/') === '${base.replace(/0$/, '1')}'`);
    await ready();
    await undo(`${roofsJs}.length === 1`);

    // 3D: the house whole with its roofs; a click takes the roof
    await page.keyboard.press('v');
    await page.keyboard.press('3');
    await until(`window.studio.vp.mode === 'floor' && window.studio.vp.roof`);
    await ready();
    await page.waitForFunction(() => (window as any).studio.vp.objectsWhere((x: any) => /roofs\[0\]/.test(String(x.src ?? ''))).length > 0);
    await page.keyboard.press('Home');
    await page.waitForTimeout(400);
    const box = (await page.locator('#viewport canvas').first().boundingBox())!;
    let picked = false;
    for (const [fx, fy] of [[0.5, 0.45], [0.5, 0.38], [0.45, 0.5], [0.55, 0.35], [0.5, 0.55]]) {
      await page.mouse.click(box.x + box.width * fx!, box.y + box.height * fy!);
      picked = await page.evaluate(() => (window as any).studio.ed.selection?.kind === 'roof');
      if (picked) break;
    }
    assert.ok(picked, 'a click in 3D takes the roof');
    await shot('roof-3d');
    await page.keyboard.press('2');
    await until(`window.studio.vp.mode === 'plan'`);

    // ordinary tools need a floor: the walls tool goes to the top floor; PageUp and PageDown
    await page.locator('#tools [data-tool=walls]').evaluate((e: HTMLElement) => e.click());
    await until(`!window.studio.vp.roof && window.studio.vp.floor === 1 && document.querySelector('#tools [data-tool=walls]').classList.contains('on')`);
    await page.keyboard.press('Escape');
    await page.keyboard.press('v');
    await page.keyboard.press('PageUp');
    await until(`window.studio.vp.roof`);
    await page.keyboard.press('PageDown');
    await until(`!window.studio.vp.roof && window.studio.vp.floor === 1`);

    // a floor added above goes under the roof level, which stays last
    await page.evaluate(() => (window as any).studio.ed.select(null));
    await thisFloor(page);
    await page.locator('[data-floor-above=empty]').click();
    await until(`window.studio.ed.raw.floors.length === ${form === 'level' ? 4 : 3}`);
    await ready();
    assert.deepEqual((await state()).floors, form === 'level' ? ['ground', 'upper', 'floor3', 'roof'] : ['ground', 'upper', 'floor3']);
    assert.equal((await state()).error, null);
    await page.click('#floors [data-roof]');
    await until(`window.studio.vp.roof && window.studio.vp.floor === 2`);
    await undo(`window.studio.ed.raw.floors.length === ${form === 'level' ? 3 : 2}`);
    await until(`window.studio.vp.floor === 1`);

    // the Site level and back; a narrow screen
    await page.keyboard.press('1');
    await until(`window.studio.vp.site && !window.studio.vp.roof`);
    await page.click('#floors [data-roof]');
    await until(`window.studio.vp.roof && !window.studio.vp.site`);
    await page.setViewportSize({ width: 390, height: 760 });
    await page.keyboard.press('Home');
    await page.waitForTimeout(400);
    await shot('phone');

    assert.deepEqual(errors, []);
    await page.close();
    console.log(`roof-level (${form}): ok`);
  }

  // a round end (#546): the hip roof runs along it, can cover the box instead; a curved wall gets a roof of its own
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(server.url + '?example=workshop&view=plan');
    const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready, null, { timeout: 15000 });
    await ready();
    const text = `house: Round\nsite: {ground: false}\nfloors:\n  - id: ground\n    z: 0\n    walls:\n${walls.replace(/{from: \[0, 7\], /, '{from: [0, 7], bulge: -3.5, ')}\n  - {id: roof, kind: roof, roofs: [{name: Main, type: hip, pitch: 35}]}\n`;
    await page.evaluate((t) => { const { ed } = (window as any).studio; ed.load(t, ed.source); }, text);
    await ready();
    const outline = () => page.evaluate(() => (window as any).studio.ed.house.site.roofs.map((r: any) => r.outline?.points.length ?? 0));
    assert((await outline())[0] > 8);
    const until = (fn: string) => page.waitForFunction(`(() => { const r = window.studio.ed.house.site.roofs.map((r) => r.outline?.points.length ?? 0); return ${fn}; })()`, null, { timeout: 8000 });
    const select = (src: string) => page.evaluate((src) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src })); }, src);
    await page.click('#floors [data-roof]');
    await page.waitForFunction(() => (window as any).studio.vp.roof, null, { timeout: 8000 });
    await page.click('[role=tab][data-tab=properties]');
    await select('roof.roofs[0]');
    await page.screenshot({ path: join(shots, 'round-plan.png') });
    assert.equal(await page.getByRole('button', { name: '+ Dormer' }).count(), 0);
    await page.locator('#properties').getByLabel('Covers').selectOption('box');
    await until('r.length === 1 && r[0] === 0');
    await ready();
    await select('ground.walls[3]');
    await page.click('[data-act=bay-roof]');
    await until('r[0] === 0 && r[1] > 8');
    await ready();
    assert.equal(await page.locator('[data-act=bay-roof]').count(), 0);
    await page.keyboard.press('3');
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(shots, 'round-3d.png') });
    assert.deepEqual(errors, []);
    await page.close();
    console.log('roof-level (round end): ok');
  }
  // #858: the Look section, and a lean-to ticked to continue the roof it leans on follows that roof's pitch
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(server.url + '?example=workshop&view=plan');
    await page.waitForFunction(() => (window as any).studio?.ed?.house, null, { timeout: 15000 });
    const text = `house: Lean\nsite: {ground: false}\nfloors:\n  - id: ground\n    z: 0\n    walls:\n${walls}\n  - {id: roof, kind: roof, roofs: [{name: Main, type: gable, ridge: x, pitch: 30}, {name: Lean, type: shed, rect: [0, -1.5, 7, -0.125]}]}\n`;
    await page.evaluate((t) => { const { ed } = (window as any).studio; ed.load(t, ed.source); }, text);
    const until = (fn: string) => page.waitForFunction(`(() => { const [main, lean] = window.studio.ed.doc.house().site.roofs; return ${fn}; })()`, null, { timeout: 8000 });
    await until(`lean?.name === 'Lean'`);
    const select = (i: number) => page.evaluate((i) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: `roof.roofs[${i}]` })); }, i);
    await page.click('[role=tab][data-tab=properties]');
    await select(1);
    await page.click('#properties #roof-continues');
    await until(`lean.continues === 'Main' && Math.abs(lean.pitch - 30) < 1e-6`);
    await page.waitForFunction(() => (document.querySelector('#roof-continues') as HTMLInputElement | null)?.checked, null, { timeout: 8000 });
    assert.equal(await page.locator('#properties').getByLabel('Pitch', { exact: true }).count(), 0, 'its pitch is not a field while it follows');
    await select(0);
    const pitch = page.locator('#properties').getByLabel('Pitch', { exact: true });
    await pitch.fill('24');
    await pitch.press('Enter');
    await until(`main.pitch === 24 && Math.abs(lean.pitch - 24) < 1e-6`);
    await page.click('#properties #roof-gutters');
    await until(`main.gutters === null`);
    await page.click('#properties #roof-gutters');
    await until(`main.gutters === 'roof_metal'`);
    await page.screenshot({ path: join(shots, 'lean-to.png') });
    assert.deepEqual(errors, []);
    await page.close();
    console.log('roof-level (lean-to, #858): ok');
  }
  // #889: a hip wing runs into the main roof from its Properties (offered as it overlaps), and a side against a wall
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(server.url + '?example=workshop&view=plan');
    await page.waitForFunction(() => (window as any).studio?.ed?.house, null, { timeout: 15000 });
    const text = `house: Ell\nsite: {ground: false}\nfloors:\n  - id: ground\n    z: 0\n    walls:\n${walls}\n  - {id: roof, kind: roof, roofs: [{name: Main, type: gable, ridge: x, pitch: 35}, {name: Wing, type: hip, pitch: 35, rect: [2, -3, 5, -0.125]}]}\n`;
    await page.evaluate((t) => { const { ed } = (window as any).studio; ed.load(t, ed.source); }, text);
    const until = (fn: string) => page.waitForFunction(`(() => { const [main, wing] = window.studio.ed.doc.house().site.roofs; return ${fn}; })()`, null, { timeout: 8000 });
    await until(`wing?.name === 'Wing'`);
    const select = (i: number) => page.evaluate((i) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: `roof.roofs[${i}]` })); }, i);
    await page.click('[role=tab][data-tab=properties]');
    await select(1);
    const runs = page.locator('#properties #roof-joins');
    assert.deepEqual(await runs.locator('option').allTextContents(), ['none', 'Main']);
    assert.equal(await page.locator('#properties [data-roof=against]').count(), 0, 'a hip roof has no sides against a wall');
    await runs.selectOption('Main');
    await until(`wing.joins === 'Main' && wing.ridge === 'y'`);
    await page.keyboard.press('3');
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(shots, 'hip-wing.png') });
    await page.keyboard.press('1');
    await select(0);
    await page.waitForSelector('#properties [data-roof=against]');
    assert.equal(await page.locator('#properties #roof-joins').count(), 0, 'nothing higher for the main roof to run into');
    await page.click('#properties [data-roof=against] [data-side=e]');
    await until(`JSON.stringify(main.against) === '["e"]'`);
    assert.deepEqual(errors, []);
    await page.close();
    console.log('roof-level (runs into, #889): ok');
  }
  // #744: a house opened as a person opens one is whole, walls and roof; going down to a floor keeps whole walls, H cuts
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(server.url + '?example=workshop&view=plan');
    await page.waitForFunction(() => (window as any).studio.ed.ready, null, { timeout: 15000 });
    await page.evaluate((t) => { const { ed } = (window as any).studio; (window as any).studio.open?.(t, ed.source); }, houses.level);
    await page.waitForFunction(() => (window as any).studio.ed.ready, null, { timeout: 15000 });
    const state = () => page.evaluate(() => { const { vp } = (window as any).studio; return { roof: vp.roof, whole: vp.wholeWalls, mode: vp.mode }; });
    assert.deepEqual(await state(), { roof: true, whole: true, mode: 'floor' }, 'a fresh house is whole with its roof');
    await page.locator('#floors button').nth(1).click();           // a floor
    assert.deepEqual(await state(), { roof: false, whole: true, mode: 'floor' }, 'whole walls on the floor');
    await pressInShow(page, '#whole');
    assert.equal((await state()).whole, false, 'the Whole walls button cuts down');
    await page.close();
    console.log('roof-level (open whole, #744): ok');
  }
  // #878: solar panels: placed on the slope under the pointer or by Enter, dragged, changed and removed, one undo each
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(server.url + '?example=workshop&view=plan');
    const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready, null, { timeout: 15000 });
    const until = (fn: string) => page.waitForFunction(fn, null, { timeout: 8000 }).catch(async (e) => { await page.screenshot({ path: join(shots, 'solar-fail.png') }); console.log('waited for', fn); throw e; });
    await ready();
    await page.evaluate((t) => { const { ed } = (window as any).studio; ed.load(t, ed.source); }, readFileSync(join(import.meta.dir, '../fixtures/model/solar.yaml'), 'utf8'));
    await ready();
    const bar = () => page.evaluate(() => document.querySelector('#context-bar')!.getBoundingClientRect().height);
    const at = async (x: number, y: number) => page.evaluate(([x, y]) => { const { vp } = (window as any).studio, b = vp.el.getBoundingClientRect(), [a, c] = vp.toScreen([x, y, vp.floorZ()]); return [b.left + a, b.top + c] as [number, number]; }, [x, y] as const);
    const solar = (i: number) => `(window.studio.ed.raw.floors.at(-1).roofs[${i}].solar ?? [])`;
    const undo = async (fn: string) => { await page.keyboard.press('Control+z'); await until(fn); await ready(); };
    await page.click('#floors [data-roof]');
    await until(`window.studio.vp.roof && document.querySelectorAll('[data-roof-part=solar]').length === 6`);
    await page.screenshot({ path: join(shots, 'solar-plan.png') });
    await page.locator('#tools [data-tool=roof]').first().evaluate((e: HTMLElement) => e.click());
    const low = await bar();

    // a click takes a group; Properties counts it, and fields and the handle change it
    let p = await at(6, 1.5);
    await page.mouse.click(p[0], p[1]);
    await until(`window.studio.ed.selection?.src === 'roof.roofs[0].solar[0]'`);
    await page.click('[role=tab][data-tab=properties]');
    assert.equal(await page.locator('#properties [data-solar=sum]').innerText(), '10 · 19.53 m²');
    await page.screenshot({ path: join(shots, 'solar-properties.png') });
    await page.locator('#properties').getByLabel('Columns', { exact: true }).fill('4');
    await page.locator('#properties').getByLabel('Columns', { exact: true }).press('Enter');
    await until(`${solar(0)}[0].columns === 4`);
    await ready();
    await until(`document.querySelector('#properties [data-solar=sum]').textContent === '8 · 15.62 m²'`);
    const foot = { d0: 0.6 * Math.cos(35 * Math.PI / 180), d1: (0.6 + 3.464) * Math.cos(35 * Math.PI / 180) }, y = (foot.d0 + foot.d1) / 2;
    p = await at(6, y);
    const to = await at(7, y);
    await page.mouse.move(p[0], p[1]);
    await page.mouse.down();
    await page.mouse.move(to[0], to[1], { steps: 5 });
    await page.mouse.up();
    await until(`Math.abs(${solar(0)}[0].at - 7) < 0.08`);
    await ready();
    await undo(`${solar(0)}[0].at === 6`);
    await undo(`${solar(0)}[0].columns === 5`);

    // Properties of the roof: how many there are, and more of them; Escape leaves it, a click on a slope lays them
    p = await at(16.2, 4.5);
    await page.mouse.click(p[0], p[1]);
    await until(`window.studio.ed.selection?.src === 'roof.roofs[1]'`);
    await page.click('#properties [data-act=add-solar]');
    await until(`/Click a roof slope/.test(document.body.innerText)`);
    assert.equal(await bar(), low, 'the tool bar is no taller while placing');
    await page.keyboard.press('Escape');
    await until(`!/Click a roof slope/.test(document.body.innerText)`);
    await page.click('#properties [data-act=add-solar]');
    p = await at(20, 7.5);
    await page.mouse.move(p[0] - 10, p[1]);
    await page.mouse.move(p[0], p[1]);
    await until(`[...document.querySelectorAll('.tool-tag')].some((e) => /Solar panels · Hip · 2 × 4/.test(e.textContent))`);
    await page.screenshot({ path: join(shots, 'solar-ghost.png') });
    await page.mouse.click(p[0], p[1]);
    await until(`${solar(1)}.length === 3 && window.studio.ed.selection?.src === 'roof.roofs[1].solar[2]'`);
    await ready();
    assert.equal(await page.evaluate(`${solar(1)}[2].side`), 'n');
    await page.keyboard.press('Delete');
    await until(`${solar(1)}.length === 2`);
    await ready();
    await undo(`${solar(1)}.length === 3`);
    await undo(`${solar(1)}.length === 2`);
    p = await at(16.2, 4.5);
    await page.mouse.click(p[0], p[1]);
    await until(`window.studio.ed.selection?.src === 'roof.roofs[1]'`);
    await page.click('#properties [data-act=add-solar]');
    await page.keyboard.press('Enter');                       // for the drawing, not the button again: on the selected roof
    await until(`${solar(1)}.length === 3`);
    await ready();
    await undo(`${solar(1)}.length === 2`);

    // by keyboard, from Search on a floor: the roof level opens and Enter lays them where there is most sun
    await page.locator('#floors button[title^="ground ·"]').click();
    await until(`!window.studio.vp.roof`);
    await page.keyboard.press('Control+k');
    await page.keyboard.type('solceller');
    await until(`document.querySelector('#find .cmd-row')?.dataset.command === 'roof-solar'`);
    await page.keyboard.press('Enter');
    await until(`window.studio.vp.roof && /Click a roof slope/.test(document.body.innerText)`);
    const before = await page.evaluate(`[0,1,2,3].reduce((n, i) => n + window.studio.ed.raw.floors.at(-1).roofs[i].solar.length, 0)`) as number;
    await page.keyboard.press('Enter');
    await until(`[0,1,2,3].reduce((n, i) => n + window.studio.ed.raw.floors.at(-1).roofs[i].solar.length, 0) === ${before + 1} && window.studio.ed.selection?.path.includes('solar')`);
    await ready();

    // in 3D the built panels are taken by a click
    await page.keyboard.press('3');
    await ready();
    await until(`window.studio.vp.objectsWhere((x) => x.part === 'solar').length >= 7`);
    await page.screenshot({ path: join(shots, 'solar-3d.png') });
    assert.deepEqual(errors, []);
    await page.close();
    console.log('roof-level (solar panels, #878): ok');
  }
} finally {
  await browser.close();
  server.stop(true);
}

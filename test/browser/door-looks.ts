// A part of the door-leaves suite: the looks put together in the panel (#883: glazing bars on one, two and three panes,
// side lights, folding doors, the fields under "More about the look" and in the House tab's styles) and the Shape row
// (#884), each one undo step, in plan and 3D, light and dark, on a phone, in Swedish and in feet. A made-up house.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { answerAsks } from './ask.ts';
import type { Browser, Page } from './guard.ts';
import { openSection } from './sections.ts';

export const LOOKS_HOUSE = `# A made-up house for looks
house: Looks
opening_styles:
  cottage: {like: casement}
  entry: {like: panel}
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {from: [0, 0], to: [9, 0], thickness: 0.3, outer: true, openings: [{type: window, offset: 0.6, width: 1.8}, {type: window, offset: 3, width: 1.2, style: two-pane, covering: {type: roller}}, {type: door, offset: 5.2, width: 1.1, door: {name: Front, hinge: start, opens: s, entity: binary_sensor.front}}, {type: window, offset: 7.4, width: 1, sill: 1, head: 2}]}
      - {from: [9, 0], to: [9, 6], thickness: 0.3, outer: true}
      - {from: [9, 6], to: [0, 6], thickness: 0.3, outer: true}
      - {from: [0, 6], to: [0, 0], thickness: 0.3, outer: true}
      - {from: [0, 3], to: [9, 3], thickness: 0.15, openings: [{type: open, offset: 1, width: 1.4}, {type: door, offset: 4, width: 1.6, door: {name: Hall, hinge: start, opens: s, entity: binary_sensor.hall}}]}
    rooms:
      - {key: south, name: South, rects: [[0.15, 0.15, 8.85, 2.92]], floor: oak}
      - {key: north, name: North, rects: [[0.15, 3.08, 8.85, 5.85]], floor: oak}
`;

export async function looks(browser: Browser, url: string, shots: string, errors: string[]): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'en' });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of (401|404|503)/.test(m.text())) errors.push(m.text()); });
  const ask = await answerAsks(page, true);
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.building);
  const open = async () => { await page.goto(`${url}?example=looks&view=plan&floor=main`); await ready(); };
  const select = (wall: number, ...at: number[]) => page.evaluate(([wall, at]) => { const { ed } = (window as any).studio; const s = (at as number[]).map((i) => ed.openingSel(`main.walls[${wall}]`, i)); if (s.length === 1) ed.select(s[0]); else ed.select(s[0], s.slice(1)); }, [wall, at] as const);
  const has = (wall: number, i: number, key: string) => page.evaluate(([w, i, k]) => (window as any).studio.ed.raw.floors[0].walls[w as number].openings[i as number][k as string] ?? null, [wall, i, key] as const);
  const becomes = (wall: number, i: number, key: string, v: unknown) => page.waitForFunction(([w, i, k, v]) => JSON.stringify((window as any).studio.ed.raw.floors[0].walls[w as number].openings[i as number][k as string] ?? null) === v, [wall, i, key, JSON.stringify(v)] as const);
  const steps = () => page.evaluate(() => (window as any).studio.ed.history.undoStack.length as number);
  const undo = () => page.evaluate(() => (window as any).studio.ed.undo());
  /** Shown and in the middle of the panel, also in a closed fold or a phone's closed sheet. */
  const at = async (selector: string) => {
    const b = page.locator(selector).first();
    await b.waitFor({ state: 'attached' });
    await b.evaluate((e) => { for (let p: any = e; p; p = p.parentElement) { if (p.hidden) p.hidden = false; if (p.tagName === 'DETAILS') p.open = true; } e.scrollIntoView({ block: 'center' }); });
    return b;
  };
  const press = async (selector: string) => (await at(`#panel-body ${selector}`)).click();
  const type = async (selector: string, text: string) => { const f = await at(selector); await f.fill(text); await f.press('Enter'); };
  const look = (id: string) => press(`[data-style-picture="${id}"]`);
  const pressed = () => page.locator('#panel-body [data-style-picture][aria-pressed="true"]').evaluateAll((bs) => bs.map((b) => (b as HTMLElement).dataset.stylePicture));
  const shot = (name: string) => page.screenshot({ path: join(shots, `looks-${name}.png`) });

  await open();
  // glazing bars on one, two and three panes: a picture of their own that goes on and off, one step each
  await select(0, 0);
  const before = await steps();
  await look('glazing-bars');
  await becomes(0, 0, 'style', 'glazing-bars');
  assert.equal(await steps(), before + 1);
  await look('three-pane');
  await becomes(0, 0, 'style', { like: 'three-pane', bars: { cols: 2, rows: 3 } });
  assert.deepEqual((await pressed()).sort(), ['glazing-bars', 'three-pane']);
  await type('#panel-body [data-bars="cols"]', '1');
  await becomes(0, 0, 'style', { like: 'three-pane', bars: { cols: 1, rows: 3 } });
  await type('#panel-body [data-bars="rows"]', '2');
  await becomes(0, 0, 'style', { like: 'three-pane', bars: { cols: 1, rows: 2 } });
  await at('#panel-body [data-style-picture="three-pane"]');
  await shot('bars');
  await look('glazing-bars');
  await becomes(0, 0, 'style', 'three-pane');
  await undo();
  await becomes(0, 0, 'style', { like: 'three-pane', bars: { cols: 1, rows: 2 } });
  // the sill board and the casing as fields, nobody writes keys
  await select(0, 0);
  await type('#panel-body [data-look-key="casing"] [data-sub="width"] input', '0.1');
  await becomes(0, 0, 'style', { like: 'three-pane', bars: { cols: 1, rows: 2 }, casing: { width: 0.1 } });
  await press('[data-look-key="sill_board"] input[type="checkbox"]');
  await becomes(0, 0, 'style', { like: 'three-pane', bars: { cols: 1, rows: 2 }, casing: { width: 0.1 }, sill_board: false });
  await at('#panel-body [data-look-key="casing"]');
  await shot('fields');

  // a side light in a door 1.10 m wide: asked before the opening gets wider; no is no
  await select(0, 2);
  ask.answer = false;
  await look('side-light');
  await ask.until(1);
  assert.match(ask.last(), /0\.70 m for the door.*0\.80 m.*1\.20 m wide/);
  assert.deepEqual([await has(0, 2, 'style'), await has(0, 2, 'width')], [null, 1.1]);
  ask.answer = true;
  const was = await steps();
  await look('side-light');
  await becomes(0, 2, 'style', 'side-light');
  assert.deepEqual([await has(0, 2, 'width'), await steps()], [1.2, was + 1]);
  await look('panel');
  await becomes(0, 2, 'style', { like: 'panel', side_light: { side: 'handle' } });
  const freeText = () => page.locator('#panel-body [data-free-width] .ro').textContent();
  assert.match((await freeText())!, /0\.80 m/);
  // the other side, and both (which needs more room: asked again)
  const other = await page.locator('#panel-body [data-side-light][aria-pressed="false"]').first().getAttribute('data-side-light');
  await press(`[data-side-light="${other}"]`);
  await becomes(0, 2, 'style', { like: 'panel', side_light: { side: 'hinge' } });
  await press('[data-side-light="both"]');
  await becomes(0, 2, 'style', { like: 'panel', side_light: { side: 'both' } });
  assert.equal(await has(0, 2, 'width'), 1.6);
  await at('#panel-body [data-side-light="both"]');
  await ready();
  assert.equal(await page.locator('.plan-side-light').count() >= 2, true);
  await shot('side-light');

  // a folding door
  await select(4, 1);
  await look('folding');
  await becomes(4, 1, 'style', 'folding');
  await press('[data-fold="4"]');
  await becomes(4, 1, 'style', { like: 'folding', fold: 4 });
  assert.equal(await page.locator('#panel-body [data-way="folding"]').getAttribute('aria-pressed'), 'true');
  await ready();
  await page.locator('.plan-door-fold').first().waitFor({ state: 'attached' });
  await shot('folding');

  // the Shape row: a passage alone, then two windows at once (one with a look and a blind, which are asked about)
  await select(4, 0);
  await press('[data-shape="arch"]');
  await becomes(4, 0, 'shape', 'arch');
  assert.equal(await has(4, 0, 'sill'), 0);
  await select(0, 1, 3);
  const n = await steps(), asked = ask.asked.length;
  await press('[data-shape="round"]');
  await becomes(0, 1, 'shape', 'round');
  await becomes(0, 3, 'shape', 'round');
  assert.deepEqual([await steps(), ask.asked.length, await has(0, 1, 'style'), await has(0, 1, 'covering')], [n + 1, asked + 1, null, null]);
  await page.locator('#panel-body [data-shape="round"][aria-pressed="true"]').waitFor({ state: 'attached' });
  await at('#panel-body .shape-pictures');
  await shot('shapes');
  await undo();
  await becomes(0, 1, 'style', 'two-pane');
  await page.evaluate(() => (window as any).studio.ed.redo());
  await becomes(0, 3, 'shape', 'round');
  await select(0, 0, 2);                     // a door has no shape: no row
  assert.equal(await page.locator('#panel-body .shape-pictures').count(), 0);

  // Search finds them
  for (const [words, row] of [['spröjs', 'How the door or window looks'], ['glazing bars', 'How the door or window looks'], ['sidoljus', 'How the door or window looks'], ['vikdörr', 'How the door or window looks'], ['round window', 'Shape of the window'], ['runt fönster', 'Shape of the window']] as const) {
    await select(0, 3);
    await page.keyboard.press('ControlOrMeta+k');
    await page.keyboard.type(words);
    const hit = page.getByText(row, { exact: false }).first();
    await hit.waitFor();
    if (words === 'runt fönster') {
      await hit.click();
      await page.waitForFunction(() => !!document.activeElement?.closest('.shape-pictures'));
    } else await page.keyboard.press('Escape');
  }

  // 3D: every part stands, and the doors open and close from their sensors
  await page.click('#render-button');
  await page.waitForFunction(() => { const r = (window as any).studio.render; return r.active && r.shown && r.shown === r.draftId() && r.viewer?.core?._doors?.length; }, null, { timeout: 90_000 });
  await page.evaluate(() => (window as any).studio.render.viewer.core._setFullWalls(true));
  const view = async (name: string, target: number[], azimuth: number, distance: number) => {
    await page.evaluate((v) => (window as any).studio.render.viewer.setCamera({ floor: 'main', polar: 72, ...v }), { target, azimuth, distance });
    await page.evaluate(() => new Promise<void>((res) => { let i = 0; const f = () => (++i > 5 ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
    await shot(name);
  };
  const turn = async (on: boolean) => {
    for (const e of ['front', 'hall']) await page.evaluate(([e, on]) => (window as any).studio.render.sim.toggle(`binary_sensor.${e}`, on), [e, on] as const);
    await page.waitForFunction((on) => (window as any).studio.render.viewer.core._doors.every((d: any) => Math.abs(d.cur - (on ? 1 : 0)) < 0.002), on, { timeout: 60_000 });
  };
  const doors = await page.evaluate(() => (window as any).studio.render.viewer.core._doors.map((d: any) => [d.kind, d.entity]));
  assert.deepEqual(doors.filter((d: any) => d[1] === 'binary_sensor.hall').length, 4);
  await view('3d-front-shut', [6.6, 0, 1.2], 180, 7);
  await view('3d-bars', [1.5, 0, 1.4], 180, 5);
  await view('3d-hall-shut', [4.2, 3, 1.1], 200, 5);
  await turn(true);
  await view('3d-front-open', [6.6, 0, 1.2], 180, 7);
  await view('3d-front-inside', [6.2, 0.2, 1.1], 0, 5);
  await view('3d-hall-open', [4.2, 3, 1.1], 200, 5);
  // the last folding panel has come back to the wall's line, near the hinge jamb
  const end = await page.evaluate(() => { const { viewer } = (window as any).studio.render, d = viewer.core._doors.filter((d: any) => d.entity === 'binary_sensor.hall').at(-1).node; d.updateWorldMatrix(true, true); const p = d.matrixWorld.elements; return [p[12], -p[14]]; });
  assert.ok(end[0]! > 4 && end[0]! < 4.5 && end[1]! < 3 && end[1]! > 2.4, `folded up at its hinge (${end})`);
  await turn(false);
  await page.evaluate(() => { const k = (window as any).studio.render.viewer.core; k._toggleDoor(k._doors.filter((d: any) => d.entity === 'binary_sensor.hall').at(-1)); });
  assert.ok(await page.evaluate(() => (window as any).studio.render.viewer.core._doors.filter((d: any) => d.entity === 'binary_sensor.hall').every((d: any) => d.to === 1)), 'a tap on one panel folds them all');
  await page.click('.render-back');
  await page.waitForFunction(() => !(window as any).studio.render.active);

  // the styles in House settings show the same fields without a key written
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await openSection(page, 'components');
  await at('[data-style-def="cottage"]');
  const field = (id: string, key: string) => `[data-style-def="${id}"] [data-style-field="${key}"]`;
  await type(`${field('cottage', 'cols')} input`, '3');
  await page.waitForFunction(() => (window as any).studio.ed.raw.opening_styles.cottage.cols === 3);
  await (await at(`${field('entry', 'threshold')} [data-part="threshold"]`)).click();
  await page.waitForFunction(() => JSON.stringify((window as any).studio.ed.raw.opening_styles.entry.threshold) === '{}');
  await (await at(`${field('entry', 'side_light')} [data-part="side_light"]`)).click();
  await page.waitForFunction(() => (window as any).studio.ed.raw.opening_styles.entry.side_light?.side === 'handle');
  await at('[data-style-def="entry"]');
  await shot('house-styles');

  // dark, on a phone, in Swedish and in feet: nothing outside the screen
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => { localStorage.setItem('home-studio:language', 'sv'); localStorage.setItem('home-studio:units', 'ft-in'); });
  for (const [name, wall, i, find] of [['side-light', 0, 2, '[data-side-light="both"]'], ['bars', 0, 0, '[data-bars="cols"]'], ['shape', 0, 3, '.shape-pictures']] as const) {
    await open();
    await select(wall, i);
    if (name === 'side-light' && !await page.locator('#panel-body [data-side-light]').count()) await look('side-light');
    if (name === 'bars' && !await page.locator('#panel-body [data-bars]').count()) await look('glazing-bars');
    await at(`#panel-body ${find}`);
    const out = await page.locator('#panel-body .style-pictures button, #panel-body .seg button, #panel-body .look-more input, #panel-body [data-look] input').evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect()).filter((r) => r.width > 0 && (r.left < 0 || r.right > 390)).length);
    assert.equal(out, 0, `${name}: nothing outside the screen`);
    await shot(`phone-${name}`);
  }
  await context.close();
}

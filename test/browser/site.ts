// The Site level in the normal viewer (task #45): Site in the floor switcher, the site plan and the garden in
// 3D, the Paths / Areas / Fences tools, handles, Alt insert and remove, gates, the inspector and undo.
import { chromium } from 'playwright-core';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { serveEditor } from '../../src/app/server.ts';

const shots = process.env.SITE_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
try {
  const b = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
    p.setDefaultTimeout(5000);
    const errors: string[] = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.goto(server.url + '?example=workshop&view=plan');
    await p.waitForFunction(() => (window as any).studio.ed.ready);
    const shot = async (name: string) => { if (shots) await p.screenshot({ path: join(shots, name + '.png') }); };

    // the old separate editor is gone from the File menu; the drawing export stays
    await p.click('#file-button');
    assert.equal(await p.locator('#site-editor').count(), 0);
    await p.click('#export-drawing');
    const download = p.waitForEvent('download');
    await p.click('.sheet-dialog button[type=submit]');
    assert.match((await download).suggestedFilename(), /\.pdf$/);

    // Site is the last entry of the floor switcher
    const names = await p.locator('#floors button').allTextContents();
    assert.equal(names[names.length - 1], 'Site');
    assert.ok(await p.locator('#tools [data-tool=walls]').isVisible());
    assert.ok(!(await p.locator('#tools [data-tool=paths]').isVisible()));
    await p.click('#floors [data-site]');
    await p.waitForFunction(() => (window as any).studio.vp.site);
    await p.click('#frame');      // #91: the Site level keeps the camera; fit the garden
    assert.ok(await p.locator('#tools [data-tool=paths]').isVisible());
    assert.ok(await p.locator('#tools [data-tool=areas]').isVisible());
    assert.ok(await p.locator('#tools [data-tool=fences]').isVisible());
    assert.ok(!(await p.locator('#tools [data-tool=walls]').isVisible()));
    assert.ok(await p.locator('#tools [data-tool=select]').isVisible());
    assert.ok(await p.locator('#tools [data-tool=move]').isVisible());
    // the plan draws the plot and the house
    assert.ok(await p.locator('#plan-paper path[data-room]').count() > 0, 'house rooms in the site plan');
    assert.ok(await p.locator('#plan-paper rect').count() > 0, 'the plot');
    await p.waitForTimeout(300);
    await shot('site-plan-empty');

    const at = (x: number, y: number) => p.evaluate(([x, y]) => {
      const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = vp.toScreen([x, y, vp.floorZ()]);
      return [r.left + s[0], r.top + s[1]];
    }, [x, y]);
    const features = () => p.evaluate(() => (window as any).studio.ed.raw.site?.features ?? []);
    const tap = async (x: number, y: number, mods: ('Alt' | 'Shift')[] = []) => { const [cx, cy] = await at(x, y); await p.keyboard.down('Shift'); await p.keyboard.up('Shift'); for (const m of mods) await p.keyboard.down(m); await p.mouse.click(cx, cy); for (const m of mods) await p.keyboard.up(m); };
    const bounds = await p.evaluate(() => (window as any).studio.ed.house.site.plot);
    const [x0, y0, x1, y1] = bounds as number[];
    const px = (t: number) => Math.round((x0 + (x1 - x0) * t) * 2) / 2, py = (t: number) => Math.round((y0 + (y1 - y0) * t) * 2) / 2;

    // a path: three clicks and Enter, one step of undo
    const history = () => p.evaluate(() => (window as any).studio.ed.history.canUndo);
    await p.click('#tools [data-tool=paths]');
    await tap(px(0.15), py(0.1)); await tap(px(0.3), py(0.1)); await tap(px(0.5), py(0.1));
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site?.features?.length === 1 && (window as any).studio.ed.ready);
    assert.equal((await features())[0].type, 'path');
    assert.equal((await features())[0].points.length, 3);
    // it is selected and the Properties tab shows its type, width, material
    await p.waitForFunction(() => (window as any).studio.ed.selection?.path.join('.') === 'site.features.0');
    const props = p.locator('#properties');
    await props.getByText('Path', { exact: false }).first().waitFor();
    assert.ok(await props.getByText('Width', { exact: true }).count() > 0);
    assert.ok(await props.getByText('Material', { exact: true }).count() > 0);
    await shot('site-plan-path');

    // Alt-click the middle point removes it
    await tap(px(0.3), py(0.1), ['Alt']);
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].points.length === 2);
    // Alt-click on the segment inserts one
    await tap(px(0.3), py(0.1), ['Alt']);
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].points.length === 3);
    // drag the last handle: one edit
    const [fx, fy] = await at(px(0.5), py(0.1)), [tx, ty] = await at(px(0.5), py(0.3));
    await p.mouse.move(fx, fy); await p.mouse.down(); await p.mouse.move((fx + tx) / 2, (fy + ty) / 2, { steps: 4 }); await p.mouse.move(tx, ty, { steps: 4 }); await p.mouse.up();
    await p.waitForFunction((y) => Math.abs((window as any).studio.ed.raw.site.features[0].points[2][1] - y) < 0.3, py(0.3));
    // the width in the inspector
    const width = props.locator('.f', { hasText: 'Width' }).locator('input');
    await width.fill('1.6'); await width.press('Enter');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].width === 1.6);

    // an area and a fence with a gate
    await p.click('#tools [data-tool=areas]');
    await p.selectOption('#site-type', 'lawn');
    await tap(px(0.2), py(0.5)); await tap(px(0.5), py(0.5)); await tap(px(0.5), py(0.8)); await tap(px(0.2), py(0.8));
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features.length === 2);
    assert.equal((await features())[1].type, 'lawn');
    await p.click('#tools [data-tool=fences]');
    await tap(px(0.6), py(0.5)); await tap(px(0.9), py(0.5));
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features.length === 3);
    await p.check('#site-gate');
    await tap(px(0.75), py(0.5));
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[2].gates?.length === 1);
    await p.waitForFunction(() => (window as any).studio.ed.ready);
    await shot('site-plan-features');

    // 3D: the whole house and the garden
    await p.click('#views [data-view=floor]');
    await p.waitForFunction(() => (window as any).studio.vp.mode === 'floor' && (window as any).studio.vp.site);
    assert.ok(await p.locator('#tools [data-tool=paths]').isVisible());
    await p.waitForTimeout(500);
    await shot('site-3d');
    const garden = await p.evaluate(() => (window as any).studio.vp.objectsWhere((x: any) => x.role === 'ground_item' && String(x.uid).startsWith('site:')).length);
    assert.ok(garden > 0, 'the garden features are built');
    await p.click('#views [data-view=plan]');

    // back to a floor: the building tools return
    await p.locator('#floors button').first().click();
    await p.waitForFunction(() => !(window as any).studio.vp.site);
    assert.ok(await p.locator('#tools [data-tool=walls]').isVisible());
    assert.ok(!(await p.locator('#tools [data-tool=paths]').isVisible()));

    // undo takes the edits back one by one: gate, fence, lawn, width, drag, insert, remove, path
    for (let i = 0; i < 8; i++) await p.click('#undo');
    assert.equal((await features()).length, 0);
    assert.equal(await history(), false);
    assert.deepEqual(errors, []);
    console.log('Site level: path, area, fence and gate drawing, handles, inspector and undo passed');
  } finally { await b.close(); }
} finally { server.stop(true); }

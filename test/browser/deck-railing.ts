// #150: a deck's railing: a deck drawn with the Areas tool, the railing switched on and its style
// chosen in Properties (feature.set), drawn in the plan and built in 3D, switched off again.
// #847: a deck at the main floor's level, taken by a click on it, its railing and its steps in the whole house, on the
// whole plot and on its floor; its railing side by side, an opening added, typed and dragged; a railing per side; a phone.
// Run with bun test/browser/deck-railing.ts. Screenshots: DECKRAIL_SHOTS (a folder).
import { chromium, serveEditor } from './guard.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';

const shots = process.env.DECKRAIL_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')], ['deck', join(import.meta.dir, '../fixtures/deck')]]));
try {
  const b = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
    const errors: string[] = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.goto(server.url + '?example=workshop&view=plan');
    await p.waitForFunction(() => (window as any).studio.ed.ready);
    const shot = async (name: string) => { if (shots) await p.screenshot({ path: join(shots, name + '.png') }); };
    await p.click('#floors [data-site]');
    await p.waitForFunction(() => (window as any).studio.vp.site);
    await p.click('#frame');
    const at = (x: number, y: number) => p.evaluate(([x, y]) => {
      const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = vp.toScreen([x, y, vp.floorZ()]);
      return [r.left + s[0], r.top + s[1]];
    }, [x, y]);
    const tap = async (x: number, y: number) => { const [cx, cy] = await at(x, y); await p.keyboard.down('Shift'); await p.mouse.click(cx, cy); await p.keyboard.up('Shift'); };
    const [x0, y0, x1, y1] = await p.evaluate(() => (window as any).studio.ed.house.site.plot) as number[];
    const px = (t: number) => Math.round((x0 + (x1 - x0) * t) * 2) / 2, py = (t: number) => Math.round((y0 + (y1 - y0) * t) * 2) / 2;
    const feat = () => p.evaluate(() => (window as any).studio.ed.raw.site?.features?.[0]);

    await p.click('#tools [data-tool=areas]');
    await p.selectOption('#site-type', 'deck');
    for (const [x, y] of [[0.3, 0.3], [0.6, 0.3], [0.6, 0.6], [0.3, 0.6]]) await tap(px(x), py(y));
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => ((window as any).studio.ed.raw.site?.features ?? []).length === 1 && (window as any).studio.ed.ready);
    assert.equal((await feat()).railing, undefined);
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'site:deck:deck' })); });
    const props = p.locator('#properties');
    const tris = () => p.evaluate(() => {
      const { vp } = (window as any).studio;
      const n = vp.objectsWhere((x: any) => x.uid === 'site:deck:deck')[0];
      let t = 0; if (n) n.traverse((o: any) => { if (o.isMesh) t += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; });
      return t;
    });
    const view = async (v: string) => { await p.click(`#views [data-view=${v}]`); await p.waitForFunction((v) => (window as any).studio.vp.mode === v, v); await p.waitForTimeout(500); };
    await view('floor');
    const bare = await tris();
    assert.ok(bare > 0, 'the deck is built');
    await view('plan');

    await props.getByRole('button', { name: 'On', exact: true }).click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].railing === true);
    await props.getByRole('button', { name: 'Glass', exact: true }).click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].railing?.style === 'glass');
    await p.evaluate(() => (window as any).studio.ed.select(null));
    await p.waitForTimeout(200);
    await shot('deck-railing-plan');
    await view('floor');
    assert.ok(await tris() > bare, 'the railing adds geometry in 3D');
    await p.evaluate(() => { const { vp } = (window as any).studio; const n = vp.objectsWhere((x: any) => x.uid === 'site:deck:deck')[0]; vp.frameObject?.(n); });
    await p.waitForTimeout(300);
    await shot('deck-railing-3d');
    await view('plan');

    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'site:deck:deck' })); });
    await props.locator('[data-deck-railing]').getByRole('button', { name: 'None', exact: true }).click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].railing === undefined);
    // #847: the house opens whole (the roof level), where the deck is drawn
    await p.goto(server.url + '?example=deck');
    await p.waitForFunction(() => (window as any).studio.ed.ready && (window as any).studio.vp.roof);
    const DECK = 'site:deck:deck';
    /** A click in 3D on a point of the deck that nothing stands in front of; what is selected then. */
    const click3d = async (q: [number, number, number]) => {
      await p.evaluate(() => { const { ed, vp } = (window as any).studio; ed.select(null);
        vp.persp.position.set(9, 7, 17); vp.controls.target.set(4.5, 0, 2.5); vp.controls.update(); vp.requestRender(); });
      await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));      // drawn from there
      const [x, y] = await p.evaluate((q) => { const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = vp.toScreen(q); return [r.left + s[0], r.top + s[1]]; }, q);
      await p.mouse.click(x, y);
      return p.evaluate(() => (window as any).studio.ed.selection?.uid ?? null);
    };
    const parts: Record<string, [number, number, number]> = { top: [3, -2.5, -0.02], railing: [7, -3.6, 0.4], steps: [7.45, -1.2, -0.3] };
    const everyPart = async (where: string) => { for (const [part, q] of Object.entries(parts)) assert.equal(await click3d(q), DECK, `${part}, ${where}`); };
    await everyPart('the whole house');
    await props.locator('[data-railing-sides]').waitFor({ timeout: 5000 });
    await shot('whole-house');
    await p.click('#floors [data-site]');
    await p.waitForFunction(() => (window as any).studio.vp.site);
    await everyPart('the whole plot');

    // its sides: the two short ones have a railing, the east one open at the steps by itself; the south side added
    const rail = () => p.evaluate(() => (window as any).studio.ed.raw.site.features[1].railing);
    const side = (k: string) => props.locator(`[data-rail-side=${k}]`);
    assert.equal(await side('e').locator('[data-auto-opening=steps]').count(), 1);
    assert.match(String(await side('n').textContent()), /towards the house/);
    assert.match(String(await side('s').textContent()), /away from the house/);
    await side('s').hover();
    await p.waitForFunction(() => (window as any).studio.ed.overlay.layers.has('rail-side'));
    await side('s').getByRole('button', { name: 'Railing', exact: true }).click();
    await p.waitForFunction(() => JSON.stringify((window as any).studio.ed.raw.site.features[1].railing.sides) === '["e","s","w"]');

    // an opening on the west side, typed: 0.5 m from the left (south, looking out), 1 m wide
    await side('w').locator('[data-add-opening]').click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[1].railing.gaps?.length === 1);
    await p.fill('#railing-gap-w0-width', '1');
    await p.press('#railing-gap-w0-width', 'Enter');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[1].railing.gaps[0].width === 1);
    await p.fill('#railing-gap-w0-left', '0.5');
    await p.press('#railing-gap-w0-left', 'Enter');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[1].railing.gaps[0].offset === 1);
    // and dragged on the plan by its middle, 1 m north: one undo step
    await view('plan');
    await p.click('#frame');
    await p.waitForFunction(() => (window as any).studio.ed.ready);
    const mid = p.locator('.railing-gap[data-gap="0-mid"]');
    await mid.waitFor({ timeout: 5000 });
    const box = (await mid.boundingBox())!, perMetre = await p.evaluate(() => 1 / (window as any).studio.vp.metresPerPixel());
    const [mx, my] = [box.x + box.width / 2, box.y + box.height / 2];
    await p.mouse.move(mx, my); await p.mouse.down();
    await p.mouse.move(mx, my - perMetre / 2, { steps: 4 }); await p.mouse.move(mx, my - perMetre, { steps: 4 }); await p.mouse.up();
    await p.waitForFunction(() => Math.abs((window as any).studio.ed.raw.site.features[1].railing.gaps[0].offset) < 0.11, null, { timeout: 5000 })
      .catch(async () => { throw new Error('the opening drag gave ' + JSON.stringify(await rail())); });
    await shot('opening-dragged');
    await p.evaluate(() => (window as any).studio.ed.undo());
    assert.equal((await rail()).gaps[0].offset, 1);

    // one railing per side: the south one glass; the deck lists them
    await props.locator('[data-make-editable]').click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[1].railing === undefined);
    const own = await p.evaluate(() => (window as any).studio.ed.raw.site.features.filter((x: any) => x.type === 'railing').length);
    assert.equal(own, 5, 'the east side in two beside the steps, the west in two beside its opening, the south');
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'site:deck:deck' })); });
    assert.equal(await props.locator('[data-deck-railings] button').count(), own);

    // the deck's own floor
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.undo(); });
    await view('floor');
    await p.click('#floors [data-key="floor main"]');
    await p.waitForFunction(() => { const { vp } = (window as any).studio; return !vp.site && !vp.roof && vp.floor === 1; });
    await everyPart('its own floor');

    // a phone: the side rows fit the panel
    await p.setViewportSize({ width: 390, height: 844 });
    await p.waitForFunction(() => { const e = document.querySelector('[data-railing-sides]'); return !!e && e.scrollWidth <= e.clientWidth + 1; }, null, { timeout: 5000 });
    await side('w').scrollIntoViewIfNeeded();
    await shot('phone');
    assert.deepEqual(errors, []);
    console.log('Deck railing: deck drawn, railing on and style in Properties (plan and 3D), off again; taken by a click on every level; sides, openings typed and dragged, a railing per side passed');
  } finally { await b.close(); }
} finally { server.stop(true); }

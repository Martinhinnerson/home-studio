// #762: railings of their own, drawn and edited like walls: the Railings tool draws one on the floor (Enter ends it),
// the Select tool drags its end, Properties changes its style, and a deck's attached railing is made editable (one
// step, undone in one). Run with bun test/browser/railings.ts. Screenshots: RAILINGS_SHOTS (a folder).
import { chromium, serveEditor } from './guard.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';

const shots = process.env.RAILINGS_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
try {
  const b = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(server.url + '?example=workshop&view=plan');
    await p.waitForFunction(() => (window as any).studio.ed.ready);
    const shot = async (name: string) => { if (shots) await p.screenshot({ path: join(shots, name + '.png') }); };
    const at = (x: number, y: number) => p.evaluate(([x, y]) => {
      const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = vp.toScreen([x, y, vp.floorZ() + 0.02]);
      return [r.left + s[0], r.top + s[1]];
    }, [x, y]);
    const click = async (x: number, y: number) => { const [sx, sy] = await at(x, y); await p.mouse.click(sx, sy); };
    const drag = async (from: [number, number], to: [number, number]) => {
      const [fx, fy] = await at(...from), [tx, ty] = await at(...to);
      await p.mouse.move(fx, fy); await p.mouse.down();
      await p.mouse.move((fx + tx) / 2, (fy + ty) / 2, { steps: 4 }); await p.mouse.move(tx, ty, { steps: 4 }); await p.mouse.up();
    };
    const feats = () => p.evaluate(() => (window as any).studio.ed.raw.site?.features ?? []);
    const props = p.locator('#properties');
    await p.click('#frame');

    // draw: three points along the room's south wall and out; the first two snap onto the wall's face
    // Railings is a mode of the Walls tool at a floor (no rail button of its own)
    assert.equal(await p.locator('#tools [data-tool=railings]').count(), 0);
    await p.click('#tools [data-tool=walls]');
    await p.locator('#tool-options').getByRole('button', { name: 'Railing', exact: true }).click();
    await p.waitForFunction(() => !!document.querySelector('#railing-height'));
    assert.equal(await p.locator('#tools [data-tool=walls]').getAttribute('aria-pressed'), 'true');
    await click(1, -0.12);
    await click(4, -0.12);
    await click(4, -2);
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site?.features?.length === 1, null, { timeout: 5000 });
    let f = (await feats())[0];
    assert.equal(f.type, 'railing');
    assert.equal(f.level, 'main');
    assert.equal(f.points.length, 3);
    const face = await p.evaluate(() => Math.min(...(window as any).studio.ed.house.floors[0].walls[0].rect.filter((_: number, i: number) => i % 2)));
    assert.equal(f.points[0][1], face, 'the first point snaps onto the wall\'s outside face');
    await shot('drawn');

    // its end dragged with the Select tool (it stays selected)
    await p.click('#tools [data-tool=select]');
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'site:railing:railing' })); });
    await p.waitForTimeout(300);
    const end = f.points[2] as [number, number];
    await drag(end, [5, -2]);
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].points[2][0] === 5, null, { timeout: 5000 })
      .catch(async () => { throw new Error('the end drag gave ' + JSON.stringify((await feats())[0].points)); });

    // its style in Properties
    await shot('dragged');
    await props.locator('[data-railing-stands]').waitFor({ state: 'attached', timeout: 5000 });
    await props.getByRole('button', { name: 'Glass', exact: true }).first().click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].style === 'glass');
    await shot('glass');

    // a deck with a railing: Make each side its own railing gives one per side on the deck, in one step
    await p.evaluate(() => {
      const { ed } = (window as any).studio;
      ed.edit((d: any) => d.insert(['site', 'features'], 1, { type: 'deck', name: 'Deck', points: [[8, 0], [11, 0], [11, 3], [8, 3]], height: 0.5, railing: { style: 'bars' } }));
    });
    await p.waitForFunction(() => (window as any).studio.ed.house?.site.features?.length === 2 && (window as any).studio.ed.ready);
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'site:deck:deck' })); });
    await props.locator('[data-make-editable]').click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features.length === 6, null, { timeout: 5000 });
    f = await feats();
    assert.equal(f[1].railing, undefined);
    assert.equal(f[2].type, 'railing');
    assert.equal(f[2].on, 'site:deck:deck');
    assert.equal(await p.evaluate(() => (window as any).studio.ed.selection?.path.join('.')), 'site.features.2');
    assert.match(String(await props.locator('[data-railing-stands]').textContent()), /On Deck/);
    await shot('made-editable');

    // one undo puts the deck's own railing back
    await p.evaluate(() => (window as any).studio.ed.undo());
    f = await feats();
    assert.equal(f.length, 2);
    assert.deepEqual(f[1].railing, { style: 'bars' });
    // #764: a stair's railing made editable follows the flight; its top end drags along it; undo step by step
    await p.evaluate(() => {
      const { ed } = (window as any).studio;
      ed.edit((d: any) => d.set(['floors', 0, 'stairs'], [{ rect: [1, 0.5, 2, 3.5], up: 'n', railing: 'left' }]));
    });
    await p.waitForFunction(() => (window as any).studio.ed.house?.floors[0].stairs.length === 1 && (window as any).studio.ed.ready);
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'main.stairs[0]' })); });
    await props.locator('[data-make-editable]').click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features.some((x: any) => x.stair), null, { timeout: 5000 });
    f = await feats();
    const sr = f.find((x: any) => x.stair);
    assert.deepEqual({ stair: sr.stair, side: sr.side, points: sr.points }, { stair: 'stair-1', side: 'left', points: undefined });
    assert.equal(await p.evaluate(() => (window as any).studio.ed.raw.floors[0].stairs[0].railing), undefined);
    await p.waitForFunction(() => (window as any).studio.ed.house?.site.features?.some((x: any) => x.stair && x.points.length > 1));
    assert.match(String(await props.locator('[data-railing-stands]').textContent()), /stair/i);
    const top = await p.evaluate(() => (window as any).studio.ed.house.site.features.find((x: any) => x.stair).points.at(-1));
    await drag(top as [number, number], [top[0], 2]);
    await p.waitForFunction(() => { const r = (window as any).studio.ed.raw.site.features.find((x: any) => x.stair); return r && r.to > 0 && r.to < 0.9; }, null, { timeout: 5000 })
      .catch(async () => { throw new Error('the stair railing\'s end drag gave ' + JSON.stringify((await feats()).find((x: any) => x.stair))); });
    await shot('stair-railing');
    await p.evaluate(() => (window as any).studio.ed.undo());
    assert.equal((await feats()).find((x: any) => x.stair).to, undefined);
    await p.evaluate(() => (window as any).studio.ed.undo());
    assert.equal((await feats()).some((x: any) => x.stair), false);
    assert.equal(await p.evaluate(() => (window as any).studio.ed.raw.floors[0].stairs[0].railing), 'left');

    // back to Walls from the Railing mode, on the site to Fences & hedges and back
    await p.click('#tools [data-tool=walls]');
    await p.locator('#tool-options').getByRole('button', { name: 'Railing', exact: true }).click();
    await p.locator('#tool-options').getByRole('button', { name: 'Walls', exact: true }).click();
    await p.waitForFunction(() => !document.querySelector('#railing-height'));
    await p.click('#floors [data-site]');
    await p.waitForFunction(() => (window as any).studio.vp.site);
    await p.click('#tools [data-tool=fences]');
    await p.locator('#tool-options').getByRole('button', { name: 'Railing', exact: true }).click();
    await p.waitForFunction(() => !!document.querySelector('#railing-height'));
    assert.equal(await p.locator('#tools [data-tool=fences]').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(errors, []);
    console.log('Railings: drawn with the tool on the wall face, end dragged, style changed, deck railing made editable and undone, stair railing made editable, its end dragged along the flight and undone passed');
  } finally { await b.close(); }
} finally { server.stop(true); }

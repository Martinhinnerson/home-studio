// #747: a deck and a fence edited after the fact with the Select tool: the deck grows by dragging the
// handle in the middle of an edge (feature.push), its railing gets sides and a height in Properties, and the
// fence's last run is dragged across and restyled. Run with bun test/browser/deck-extend.ts.
// Screenshots: DECKEXT_SHOTS (a folder).
import { chromium, serveEditor } from './guard.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';

const shots = process.env.DECKEXT_SHOTS;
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
    await p.click('#floors [data-site]');
    await p.waitForFunction(() => (window as any).studio.vp.site);
    await p.evaluate(() => {
      const { ed } = (window as any).studio;
      ed.edit((d: any) => d.set(['site', 'features'], [
        { type: 'deck', name: 'Deck', points: [[8, 0], [11, 0], [11, 3], [8, 3]], height: 0.5 },
        { type: 'fence', name: 'Fence', points: [[8, 5], [12, 5], [12, 8]] },
      ]));
    });
    await p.waitForFunction(() => (window as any).studio.ed.house?.site.features?.length === 2 && (window as any).studio.ed.ready);
    await p.click('#frame');
    await p.click('#tools [data-tool=select]');
    const at = (x: number, y: number) => p.evaluate(([x, y]) => {
      const { vp, ed } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = vp.toScreen([x, y, (ed.house.site.grade ?? 0) + 0.1]);
      return [r.left + s[0], r.top + s[1]];
    }, [x, y]);
    const drag = async (from: [number, number], to: [number, number]) => {
      const [fx, fy] = await at(...from), [tx, ty] = await at(...to);
      await p.mouse.move(fx, fy); await p.mouse.down();
      await p.mouse.move((fx + tx) / 2, (fy + ty) / 2, { steps: 4 }); await p.mouse.move(tx, ty, { steps: 4 }); await p.mouse.up();
    };
    const feat = (i: number) => p.evaluate((i) => (window as any).studio.ed.raw.site.features[i], i);
    const select = (uid: string) => p.evaluate((uid) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid })); }, uid);
    const props = p.locator('#properties');

    // the deck: the handle in the middle of its east edge dragged 1.5 m out makes it 1.5 m wider, one undo step
    await select('site:deck:deck');
    await p.waitForTimeout(300);
    await drag([11, 1.5], [12.5, 1.5]);
    await p.waitForFunction(() => JSON.stringify((window as any).studio.ed.raw.site.features[0].points) === '[[8,0],[12.5,0],[12.5,3],[8,3]]', null, { timeout: 5000 })
      .catch(async () => { throw new Error('the edge drag gave ' + JSON.stringify((await feat(0)).points)); });
    await shot('deck-extended');

    // its railing: on, along the south side only, 0.9 m high
    await props.getByRole('button', { name: 'On', exact: true }).click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].railing === true);
    await props.locator('[data-railing-sides] [data-side=s]').click();
    await p.waitForFunction(() => JSON.stringify((window as any).studio.ed.raw.site.features[0].railing?.sides) === '["s"]');
    await p.fill('#feature-railing-height', '0.9');
    await p.press('#feature-railing-height', 'Enter');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].railing?.height === 0.9);
    // steps down on the north side, 1.6 m wide
    await props.getByRole('button', { name: 'North', exact: true }).first().click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].steps === 'n');
    await p.fill('#feature-steps-width', '1.6');
    await p.press('#feature-steps-width', 'Enter');
    await p.waitForFunction(() => JSON.stringify((window as any).studio.ed.raw.site.features[0].steps) === '{"side":"n","width":1.6}');
    await props.locator('[data-railing-sides] button', { hasText: 'Free sides' }).click();
    await p.waitForFunction(() => JSON.stringify((window as any).studio.ed.raw.site.features[0].railing) === '{"height":0.9}');

    // the fence: its last run dragged 1 m east (the run before it follows), then restyled
    await select('site:fence:fence');
    await p.waitForTimeout(300);
    await drag([12, 6.5], [13, 6.5]);
    await p.waitForFunction(() => JSON.stringify((window as any).studio.ed.raw.site.features[1].points) === '[[8,5],[13,5],[13,8]]', null, { timeout: 5000 })
      .catch(async () => { throw new Error('the fence drag gave ' + JSON.stringify((await feat(1)).points)); });
    await props.getByRole('button', { name: 'Board', exact: true }).click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[1].style === 'board');
    await shot('fence-restyled');

    // undo takes the restyle, then the drag, back
    await p.evaluate(() => (window as any).studio.ed.undo());
    await p.evaluate(() => (window as any).studio.ed.undo());
    assert.deepEqual((await feat(1)).points, [[8, 5], [12, 5], [12, 8]]);
    assert.deepEqual(errors, []);
    console.log('Deck extend: edge dragged out, railing sides and height, steps width, fence run dragged and restyled, undo passed');
  } finally { await b.close(); }
} finally { server.stop(true); }

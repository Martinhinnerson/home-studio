// #747: a deck and a fence edited after the fact with the Select tool: the deck grows by dragging the
// handle in the middle of an edge (feature.push), its railing gets sides and a height in Properties, and the
// fence's last run is dragged across and restyled. Points chosen, added and removed (#848), Shift (#849), turning (#850). Run with bun test/browser/deck-extend.ts.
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
    for (const side of ['n', 'e', 'w']) {
      await props.locator(`[data-rail-side=${side}]`).getByRole('button', { name: 'None', exact: true }).click();
      await p.waitForFunction((side) => !document.querySelector(`[data-rail-side=${side}] [data-add-opening]`), side);
    }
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

    // #848: a click on a point chooses it and Delete removes that point, not the fence; a click on a + adds one
    const pointsAre = (i: number, want: number[][], what: string) => p.waitForFunction(([i, w]) => JSON.stringify((window as any).studio.ed.raw.site.features[i as number]?.points) === w, [i, JSON.stringify(want)], { timeout: 5000 })
      .catch(async () => { throw new Error(`${what} gave ${JSON.stringify((await feat(i))?.points)}`); });
    const click = async (x: number, y: number) => { const [cx, cy] = await at(x, y); await p.mouse.move(cx, cy); await p.mouse.click(cx, cy); };
    const ready = () => p.waitForFunction(() => { const { ed } = (window as any).studio; return ed.ready && !ed.building; }, null, { timeout: 8000 });
    const chosen = (text: RegExp) => props.locator('[data-point-count]', { hasText: text }).waitFor({ timeout: 5000 });
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['site', 'features'], [
      { type: 'deck', name: 'Deck', points: [[8, 0], [11, 0], [11, 3], [8, 3]], height: 0.5, steps: 's' },
      { type: 'fence', name: 'Fence', points: [[8, 5], [12, 5], [12, 8]] },
      { type: 'railing', name: 'Rail', points: [[11, 0], [11, 3]], on: 'site:deck:deck' }])); });
    await ready();
    await select('site:fence:fence');
    await click(12, 5);
    await chosen(/^2 /);
    await p.keyboard.press('Delete');
    await pointsAre(1, [[8, 5], [12, 8]], 'Delete on the chosen point');
    await ready();
    await p.keyboard.press('Delete');      // the fewest it can have: refused, and the fence stays
    await pointsAre(1, [[8, 5], [12, 8]], 'Delete at two points');
    await p.click('#undo');
    await pointsAre(1, [[8, 5], [12, 5], [12, 8]], 'undo');
    await ready();
    await click(10, 5);
    await pointsAre(1, [[8, 5], [10, 5], [12, 5], [12, 8]], 'a click on the +');
    await chosen(/^2 /);
    await shot('point-chosen');
    await props.locator('[data-act=remove-point]').click();
    await pointsAre(1, [[8, 5], [12, 5], [12, 8]], 'Remove point in Properties');
    await ready();

    // the right-click menu on an edge
    { const [x, y] = await at(9, 5); await p.mouse.click(x, y, { button: 'right' }); }
    await p.getByRole('menuitem', { name: 'Add a point here' }).click();
    await pointsAre(1, [[8, 5], [9, 5], [12, 5], [12, 8]], 'Add a point here');
    await p.click('#undo');
    await pointsAre(1, [[8, 5], [12, 5], [12, 8]], 'undo');
    await ready();

    // #849: with Shift a dragged point makes the edges beside it straight: here straight above (12, 5)
    await p.keyboard.down('Shift');
    await drag([12, 8], [12.4, 9]);
    await p.keyboard.up('Shift');
    await p.waitForFunction(() => { const q = (window as any).studio.ed.raw.site.features[1].points[2]; return q[0] === 12 && Math.abs(q[1] - 9) < 0.11; }, null, { timeout: 5000 })
      .catch(async () => { throw new Error('the Shift drag gave ' + JSON.stringify((await feat(1)).points)); });
    await p.click('#undo');
    await pointsAre(1, [[8, 5], [12, 5], [12, 8]], 'undo');
    await ready();

    // #850: the deck turned by R, by the field and by the ring's knob: its steps and the railing on it go along, one undo each
    await select('site:deck:deck');
    await props.locator('#turn-by').waitFor();
    await p.locator('#viewport').hover();
    await p.keyboard.press('r');
    await pointsAre(0, [[11, 0], [11, 3], [8, 3], [8, 0]], 'R');
    assert.equal((await feat(0)).steps, 'e');
    assert.deepEqual((await feat(2)).points, [[11, 3], [8, 3]]);
    await p.click('#undo');
    await pointsAre(0, [[8, 0], [11, 0], [11, 3], [8, 3]], 'undo');
    await ready();
    await props.locator('#turn-by').fill('30');
    await props.locator('#turn-by').press('Enter');
    await pointsAre(0, [[8.951, -0.549], [11.549, 0.951], [10.049, 3.549], [7.451, 2.049]], 'Turn by 30');
    await p.click('#undo');
    await pointsAre(0, [[8, 0], [11, 0], [11, 3], [8, 3]], 'undo');
    await ready();
    const knob = await p.evaluate(() => {
      const { vp } = (window as any).studio; let k: any;
      vp.overlay.updateMatrixWorld(true);
      vp.overlay.traverse((o: any) => { if (o.parent?.name === 'site-turn' && o.geometry?.type === 'SphereGeometry') k = o; });
      const w = k.getWorldPosition(new (vp.root.position.constructor)()); return [w.x, -w.z] as [number, number];
    });
    const a = Math.atan2(knob[1] - 1.5, knob[0] - 9.5) + Math.PI / 6, R = Math.hypot(knob[0] - 9.5, knob[1] - 1.5);
    await drag(knob, [9.5 + R * Math.cos(a), 1.5 + R * Math.sin(a)]);
    await pointsAre(0, [[8.951, -0.549], [11.549, 0.951], [10.049, 3.549], [7.451, 2.049]], 'the knob dragged 30 degrees');
    await shot('deck-turned');
    await p.click('#undo');
    await pointsAre(0, [[8, 0], [11, 0], [11, 3], [8, 3]], 'undo');

    // the railing on the deck goes along when the deck is dragged whole, in the same step of undo
    await ready();
    await select('site:deck:deck');
    await drag([8.7, 0.8], [9.7, 0.8]);
    await pointsAre(0, [[9, 0], [12, 0], [12, 3], [9, 3]], 'the deck dragged whole');
    await pointsAre(2, [[12, 0], [12, 3]], 'the railing on the dragged deck');
    await p.click('#undo');
    await pointsAre(0, [[8, 0], [11, 0], [11, 3], [8, 3]], 'undo');
    await pointsAre(2, [[11, 0], [11, 3]], 'the railing after undo');

    // in 3D a raised deck's handles are at its top, and a corner dragged there stays under the pointer
    await ready();
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['site', 'features', 0, 'height'], 1.5)); });
    await p.locator('[data-view=floor]').first().click();
    await p.waitForFunction(() => (window as any).studio.vp.mode !== 'plan');
    await ready();
    await select('site:deck:deck');
    await p.evaluate(() => (window as any).studio.vp.focusItem('site:deck:deck'));
    const top = (x: number, y: number) => p.evaluate(([x, y]) => {
      const { vp, ed } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = vp.toScreen([x, y, (ed.house.site.grade ?? 0) + 1.55]);
      return [r.left + s[0], r.top + s[1]];
    }, [x, y]);
    // the camera glides there: wait until the corner has been in one place for a few frames
    await p.waitForFunction(() => {
      const w = window as any, s = w.studio.vp.toScreen([11, 3, 1.5]).map(Math.round).join();
      w.still = w.stillAt === s ? (w.still ?? 0) + 1 : 0; w.stillAt = s;
      return w.still > 10;
    }, null, { timeout: 8000 });
    { const [ax, ay] = await top(11, 3), [bx, by] = await top(11.5, 3.5);
      await p.mouse.move(ax, ay); await p.mouse.down(); await p.mouse.move((ax + bx) / 2, (ay + by) / 2, { steps: 4 }); await p.mouse.move(bx, by, { steps: 4 }); await p.mouse.up(); }
    await p.waitForFunction(() => { const q = (window as any).studio.ed.raw.site.features[0].points[2]; return Math.abs(q[0] - 11.5) < 0.11 && Math.abs(q[1] - 3.5) < 0.11; }, null, { timeout: 5000 })
      .catch(async () => { throw new Error('3D: the corner drag gave ' + JSON.stringify((await feat(0)).points)); });
    assert.deepEqual((await feat(2)).points[1], (await feat(0)).points[2], 'the railing\'s end follows the deck\'s corner');
    await shot('deck-3d');
    assert.deepEqual(errors, []);
    console.log('Deck extend: edge dragged out, railing sides and height, steps width, fence run dragged and restyled, points chosen, added and removed, Shift straight, deck turned, undo passed');
  } finally { await b.close(); }
} finally { server.stop(true); }

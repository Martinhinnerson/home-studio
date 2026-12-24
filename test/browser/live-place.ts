// What a click would place is drawn in the plan and in 3D as it would stand there (#495): furniture, doors, lamps and
// wall points under the pointer, devices while they are dragged. The file changes only on the click.
// Run with bun run test:live-place (installed Chrome or CHROME_PATH). SHOTS=<folder> saves screenshots.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor } from './guard.ts';

deadline(90_000);
const dir = mkdtempSync(join(tmpdir(), 'live-place-'));
writeFileSync(join(dir, 'house.yaml'), `house: Place # kept
site: {ground: false}
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 5], outer: true}
      - {from: [8, 5], to: [0, 5], outer: true}
      - {from: [0, 5], to: [0, 0], outer: true}
    rooms: [{key: a, name: A, rects: [[0, 0, 8, 5]], floor: wood_floor}]
    lamps:
      - {id: old-lamp, kind: pendant, at: [6.5, 3.5], name: Old lamp}
`);
if (process.env.SHOTS) mkdirSync(process.env.SHOTS, { recursive: true });
const server = serveEditor(() => new Map([['place', dir]]), 0);
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  for (const view of ['plan', 'floor'] as const) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }), errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${server.url}?example=place&view=${view}&floor=main`);
    const ready = () => page.waitForFunction(() => { const s = (window as any).studio; return s?.ed.ready && !s.ed.building && !s.ed.rebuildTimer; });
    await ready();
    const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${name}-${view}.png`) }); };
    const yaml = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
    const to = async (x: number, y: number) => {
      const [u, v] = await page.evaluate(([x, y]) => {
        const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
        return [u + r.left, v + r.top] as [number, number];
      }, [x, y]);
      await page.mouse.move(u!, v!, { steps: 3 });
    };
    const click = async () => { await page.mouse.down(); await page.mouse.up(); await ready(); };
    /** How many `list` entries (walls: openings) the drawing shows, and in 3D whether the last one's model is there. */
    const drawn = (list: string, n: number) => page.waitForFunction(([list, n, d3]) => {
      const { ed, vp } = (window as any).studio, f = ed.drawnHouse?.floors[0];
      const all = list === 'openings' ? f.walls.flatMap((w: any) => w.ops ?? w.openings ?? []) : f[list as string];
      if (all?.length !== n) return false;
      if (!d3 || list === 'openings' || !n) return true;
      const uid = all.at(-1).uid;
      return !ed.building && vp.objectsWhere((x: any) => x.uid === uid).length > 0;
    }, [list, n, view === 'floor'] as const, { timeout: 8000 });
    const text = await yaml();
    const choose = async (type: string) => { await page.click('#panel-tabs [data-tab=furniture]'); await page.click(`[data-place="${type}"]`); };

    // furniture: there under the pointer, gone when the pointer leaves the drawing, one undo step when placed
    await choose('sofa');
    await to(2, 2.5);
    await drawn('furniture', 1);
    await shot('sofa');
    await page.keyboard.press('r');
    await page.waitForFunction(() => (window as any).studio.ed.drawnHouse.floors[0].furniture[0].rot === 90);
    await page.mouse.move(1200, 400);
    await drawn('furniture', 0);
    assert.equal(await yaml(), text);
    await to(2.5, 2.5);
    await drawn('furniture', 1);
    await click();
    assert.match(await yaml(), /type: sofa/);
    await drawn('furniture', 1);
    await page.keyboard.press('Control+z');
    await ready();
    assert.equal(await yaml(), text);

    // Escape while a piece is under the pointer leaves nothing behind
    await choose('armchair');
    await to(3, 2);
    await drawn('furniture', 1);
    await page.keyboard.press('Escape');
    await drawn('furniture', 0);
    assert.equal(await yaml(), text);

    // a lamp; over one that is there already a click selects that one, so none is shown
    await page.click('#tools [data-tool=devices]');
    await page.locator('#tool-options select').nth(1).selectOption('floor');
    await to(4, 2);
    await drawn('lamps', 2);
    await shot('lamp');
    if (view === 'plan') { await to(6.5, 3.5); await drawn('lamps', 1); }       // in 3D it hangs higher up
    await to(4, 2);
    await drawn('lamps', 2);
    await click();
    assert.equal((await yaml()).match(/kind: floor/g)?.length, 1, 'the click places it, it does not select the preview');
    // and dragged: it follows before the release
    await page.mouse.down();
    await to(4.6, 2.6);
    await to(5, 3);
    await page.waitForFunction(() => { const l = (window as any).studio.ed.drawnHouse.floors[0].lamps[1]; return Math.abs((l.at ?? l.points[0])[0] - 5) < 0.2; }, null, { timeout: 8000 });
    assert.match(await yaml(), /at: \[4, 2\]/);
    await page.mouse.up();
    await ready();
    assert.doesNotMatch(await yaml(), /at: \[4, 2\]/);
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await ready();
    assert.equal(await yaml(), text);

    // a door in the plan's wall; in 3D the outline stays the preview
    if (view === 'plan') {
      await page.click('#tools [data-tool=openings]');
      await to(3, 0);
      await drawn('openings', 1);
      await shot('door');
      await to(3, 2.5);
      await drawn('openings', 0);
      assert.equal(await yaml(), text);
    }
    // another tool: nothing left
    await page.click('#tools [data-tool=select]');
    assert.equal(await page.evaluate(() => (window as any).studio.ed.trial), null);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('What a click would place is drawn where it would stand, in the plan and in 3D');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(dir, { recursive: true, force: true });
}

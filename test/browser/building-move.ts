// #601: a detached building is one thing on the site plan. A drag moves it (Escape cancels, one undo step),
// the bar turns, copies and deletes it, and a plain click moves nothing. At 1440 px and 390 px.
// Run with bun test/browser/building-move.ts (installed Chrome or CHROME_PATH). Screenshots: BUILDINGMOVE_SHOTS.
import { chromium, serveEditor } from './guard.ts';
import { answerAsks } from './ask.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { cpSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

const shots = process.env.BUILDINGMOVE_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'building-move-'));
const server = serveEditor(() => new Map([['cottage', dir]]));
type XY = [number, number];
try {
  const b = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
  try {
    for (const width of [1440, 390]) {
      cpSync(join(import.meta.dir, '../fixtures/building/cottage.yaml'), join(dir, 'house.yaml'));
      const p = await b.newPage({ viewport: { width, height: width > 600 ? 900 : 800 } });
      const errors: string[] = [];
      p.on('pageerror', (e) => { errors.push(e.message); console.error(e.message); });
      await p.goto(server.url + '?example=cottage&view=plan');
      await p.waitForFunction(() => (window as any).studio?.ed.house);
      const shot = async (name: string) => { if (shots) await p.screenshot({ path: join(shots, `${name}-${width}.png`) }); };
      await p.locator('#floors [data-site]').first().evaluate((e: HTMLElement) => e.click());
      await p.waitForFunction(() => (window as any).studio.vp.site);
      await p.locator('[data-tool=select]').first().evaluate((e: HTMLElement) => e.click());
      await p.keyboard.press('f');
      const at = (x: number, y: number) => p.evaluate(([x, y]) => {
        const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = vp.toScreen([x, y, vp.floorZ()]);
        return [r.left + s[0], r.top + s[1]] as [number, number];
      }, [x, y]);
      // the camera glides to the fit: wait until a point stays put
      await p.waitForFunction(() => {
        const w = window as any, s = String(w.studio.vp.toScreen([0, 0, 0]).map(Math.round));
        const same = w.__at === s; w.__n = same ? (w.__n ?? 0) + 1 : 0; w.__at = s;
        return w.__n > 8;
      }, null, { polling: 'raf' });

      const raw = () => p.evaluate(() => (window as any).studio.ed.raw);
      const cottage = async () => (await raw()).floors.find((f: any) => f.id === 'cottage');
      const from = async () => (await cottage()).walls[0].from as XY;
      const waitFrom = (want: (x: number, y: number) => boolean, what: string) => p.waitForFunction(([src]) => {
        const f = (window as any).studio.ed.raw.floors.find((f: any) => f.id === 'cottage');
        return !!f && new Function('x', 'y', `return (${src})(x, y)`)(f.walls[0].from[0], f.walls[0].from[1]);
      }, [want.toString()], { timeout: 6000 }).catch(async () => { throw new Error(`${width} px: ${what}; the south wall starts at ${await from()}`); });
      const floors = (n: number) => p.waitForFunction((n) => (window as any).studio.ed.raw.floors.length === n, n, { timeout: 6000 });
      const undo = () => p.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
      const bar = p.locator('.site-building-bar');
      const act = (name: string) => bar.locator(`[data-building-action=${name}]`).click();
      const press = async (a: XY, c: XY) => {
        const [fx, fy] = await at(...a), [tx, ty] = await at(...c);
        await p.mouse.move(fx, fy); await p.mouse.down();
        await p.mouse.move((fx + tx) / 2, (fy + ty) / 2, { steps: 4 }); await p.mouse.move(tx, ty, { steps: 4 });
      };

      // a plain click moves nothing and brings no bar
      const [cx, cy] = await at(13, 2.5);
      await p.mouse.click(cx, cy);
      assert.deepEqual(await from(), [12, 1]);
      assert.equal(await bar.isVisible(), false);

      // Escape while dragging: nothing changes
      await press([13, 2.5], [13, 12.5]);
      await shot('1-ghost');
      await p.keyboard.press('Escape');
      await p.mouse.up();
      assert.deepEqual(await from(), [12, 1], 'Escape cancels the drag');
      assert.equal(await bar.isVisible(), false);

      // a drag moves the whole cottage, both floors, in one undo step
      await press([13, 2.5], [13, 12.5]);
      await p.mouse.up();
      await waitFrom((x, y) => Math.abs(x - 12) < 0.3 && Math.abs(y - 11) < 0.3, 'the drag did not move it');
      const moved = await raw(), up = moved.floors.find((f: any) => f.id === 'cottage_up');
      assert.ok(Math.abs(up.walls[0].from[1] - (await from())[1]) < 1e-6, 'the upper floor came along');
      await bar.waitFor({ state: 'visible' });
      await shot('2-moved');
      const box = (await bar.boundingBox())!;
      assert.ok(box.x >= 0 && box.x + box.width <= width, `${width} px: the bar fits (${box.x}, ${box.width})`);
      await undo();
      await waitFrom((x, y) => x === 12 && y === 1, 'one undo puts it back');

      // turn: a quarter turn and back
      await act('right');
      await waitFrom((x, y) => x !== 12 || y !== 1, 'turn right did nothing');
      await p.waitForFunction(() => (window as any).studio.ed.ready && !(window as any).studio.ed.building);
      await p.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
      await shot('3-turned');
      await act('left');
      await waitFrom((x, y) => Math.abs(x - 12) < 0.01 && Math.abs(y - 1) < 0.01, 'turn left did not turn it back');

      // copy, then delete the copy (it has no links, so nothing is asked)
      const n = (await raw()).floors.length;
      await act('copy');
      await floors(n + 2);
      await p.waitForFunction(() => document.querySelector('.site-building-bar strong')?.textContent === 'Cottage 2');
      await shot('4-copied');
      await act('delete');
      await floors(n);
      assert.equal(await bar.isVisible(), false);

      // the Site tab's list chooses one; Delete asks before links are lost
      if (width > 600) {
        await p.locator('button[data-building=Cottage]').click();
        await bar.waitFor({ state: 'visible' });
        const ask = await answerAsks(p, false);
        await act('delete');
        await ask.until(1);
        assert.match(ask.last(), /Home Assistant/);
        assert.equal((await raw()).floors.length, n);
        await act('done');
        assert.equal(await bar.isVisible(), false);
      }
      assert.deepEqual(errors, []);
      await p.close();
    }
  } finally { await b.close(); }
  console.log('A building on the site plan: drag (Escape cancels, one undo), turn, copy and delete as one thing, at 1440 and 390 px');
} finally { server.stop(true); }

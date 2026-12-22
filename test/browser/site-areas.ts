// #355: areas in the Site plan can be edited one at a time. A click on paving, a bed or a pond that lies on
// the lawn selects that area, not the lawn under it; the lawn itself is picked where it shows. The
// selected area's corner drags (one change, one undo), a drag on the area moves it whole (one undo) and
// Delete removes it (undo brings it back). At 1280 px and 375 px. Run with bun test/browser/site-areas.ts
// (installed Chrome or CHROME_PATH). Screenshots: SITEAREAS_SHOTS.
import { chromium, serveEditor } from './guard.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { cpSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

const shots = process.env.SITEAREAS_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'site-areas-'));
cpSync(join(import.meta.dir, '../fixtures/site/garden.yaml'), join(dir, 'house.yaml'));
const server = serveEditor(() => new Map([['garden', dir]]));
type XY = [number, number];
try {
  const b = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
  try {
    for (const width of [1280, 375]) {
      const p = await b.newPage({ viewport: { width, height: width > 600 ? 800 : 780 } });
      const errors: string[] = [];
      p.on('pageerror', (e) => { errors.push(e.message); console.error(e.message); });
      await p.goto(server.url + '?example=garden&view=plan');
      await p.waitForFunction(() => (window as any).studio.ed.ready);
      const shot = async (name: string) => { if (shots) await p.screenshot({ path: join(shots, `${name}-${width}.png`) }); };
      const settle = async () => {
        await p.waitForFunction(() => (window as any).studio.ed.ready && !(window as any).studio.ed.building, null, { timeout: 8000 });
        await p.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
      };
      // the Site level and the Select tool (by script: at 375 px the buttons may sit in a menu)
      await p.locator('#floors [data-site]').first().evaluate((e: HTMLElement) => e.click());
      await p.waitForFunction(() => (window as any).studio.vp.site);
      await p.locator('[data-tool=select]').first().evaluate((e: HTMLElement) => e.click());
      await p.evaluate(() => (window as any).studio.vp.focusItem('patio'));
      await p.waitForTimeout(400);
      await settle();
      const at = (x: number, y: number) => p.evaluate(([x, y]) => {
        const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = vp.toScreen([x, y, vp.floorZ()]);
        return [r.left + s[0], r.top + s[1]] as [number, number];
      }, [x, y]);
      const feature = (id: string) => p.evaluate((id) => (window as any).studio.ed.raw.site.features.find((f: any) => f.id === id), id);
      const points = async (id: string) => ((await feature(id))?.points ?? null) as XY[] | null;
      const selected = () => p.evaluate(() => (window as any).studio.ed.selection?.uid ?? null);
      const clickAt = async (x: number, y: number) => { const [cx, cy] = await at(x, y); await p.mouse.click(cx, cy); };
      const drag = async (a: XY, c: XY) => {
        const [fx, fy] = await at(...a), [tx, ty] = await at(...c);
        await p.mouse.move(fx, fy); await p.mouse.down();
        await p.mouse.move((fx + tx) / 2, (fy + ty) / 2, { steps: 4 }); await p.mouse.move(tx, ty, { steps: 4 }); await p.mouse.up();
      };
      const undo = () => p.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
      const same = (id: string, want: XY[] | null) => p.waitForFunction(([id, w]) => JSON.stringify((window as any).studio.ed.raw.site.features.find((f: any) => f.id === id)?.points ?? null) === w, [id, JSON.stringify(want)], { timeout: 4000 });
      const changed = (id: string, was: XY[] | null, what: string) => p.waitForFunction(([id, w]) => JSON.stringify((window as any).studio.ed.raw.site.features.find((f: any) => f.id === id)?.points ?? null) !== w, [id, JSON.stringify(was)], { timeout: 4000 })
        .catch(async () => { throw new Error(`${width} px: ${what} changed nothing (selection ${await selected()})`); });
      // the viewport must show what the test clicks
      const box = (await p.locator('#viewport').boundingBox())!;
      for (const q of [[11, 6], [15, 9]] as XY[]) {
        const [x, y] = await at(...q);
        assert.ok(x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height, `${width} px: ${q} is on screen (${x}, ${y})`);
      }

      // one click, one area: the paving on the lawn, not the lawn under it; the lawn where it shows
      const lawn0 = await points('lawn');
      for (const [id, x, y] of [['patio', 13, 7.5], ['patio', 11.6, 8.4]] as [string, number, number][]) {
        await p.evaluate(() => (window as any).studio.ed.select(null));
        await clickAt(x, y);
        await p.waitForFunction((u) => (window as any).studio.ed.selection?.uid === u, id, { timeout: 4000 })
          .catch(async () => { throw new Error(`${width} px: clicking ${id} at ${x},${y} selected ${await selected()}`); });
      }
      await p.evaluate(() => (window as any).studio.ed.select(null));
      await clickAt(15.7, 7.5);
      await p.waitForFunction(() => (window as any).studio.ed.selection?.uid === 'lawn', null, { timeout: 4000 })
        .catch(async () => { throw new Error(`${width} px: clicking the lawn selected ${await selected()}`); });
      await settle();
      await shot('site-areas-lawn');

      // the patio's corner drags: one change of the file, one undo; the lawn under it stays
      await clickAt(13, 7.5);
      await p.waitForFunction(() => (window as any).studio.ed.selection?.uid === 'patio');
      await settle();
      await shot('site-areas-selected');
      const before = await points('patio');
      await drag([15, 9], [16, 9.5]);
      await changed('patio', before, 'dragging the corner');
      assert.deepEqual((await points('patio'))![2], [16, 9.5], `${width} px: the corner moved to 16, 9.5`);
      assert.deepEqual(await points('lawn'), lawn0, `${width} px: the lawn stays`);
      await settle();
      await shot('site-areas-corner');
      await undo();
      await same('patio', before);

      // a drag on the selected area moves it whole: every point by the same offset, one undo
      await drag([13, 7.5], [14, 7]);
      await changed('patio', before, 'dragging the area');
      const moved = (await points('patio'))!;
      const [dx, dy] = [moved[0][0] - before![0][0], moved[0][1] - before![0][1]];
      assert.ok(Math.abs(dx - 1) < 0.11 && Math.abs(dy + 0.5) < 0.11, `${width} px: moved by about 1, -0.5 (got ${dx}, ${dy})`);
      moved.forEach((q, i) => assert.ok(Math.abs(q[0] - before![i][0] - dx) < 1e-6 && Math.abs(q[1] - before![i][1] - dy) < 1e-6, `${width} px: point ${i} moved with the rest`));
      assert.deepEqual(await points('lawn'), lawn0, `${width} px: the lawn stays`);
      assert.equal(await selected(), 'patio', `${width} px: the patio stays selected`);
      await settle();
      await shot('site-areas-moved');
      await undo();
      await same('patio', before);

      // with Shift a press on the selected area is the selection's (#209): a drag draws the box, a click adds
      await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'patio' })); });
      await p.keyboard.down('Shift');
      await drag([13, 7.5], [13.6, 8]);
      assert.deepEqual(await points('patio'), before, `${width} px: Shift-drag moves nothing`);
      await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'lawn' })); });
      await clickAt(13, 7.5);
      await clickAt(15.7, 7.5);
      await p.keyboard.up('Shift');
      assert.deepEqual(await p.evaluate(() => (window as any).studio.ed.selected.map((x: any) => x.uid)), ['patio'], `${width} px: Shift-click added the patio, then took the lawn out`);
      // the outline is the area's own shape, not its mesh's strips
      assert.equal(await p.evaluate(() => {
        const { ed, vp } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'lawn' }));
        let n = 0; vp.root.parent.traverse((o: any) => { if (o.name === 'selection-area') n++; }); return n;
      }), 1, `${width} px: the lawn has one outline`);

      // Delete removes it; undo brings it back
      await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'patio' })); });
      await p.locator('#viewport').focus().catch(() => {});
      await p.keyboard.press('Delete');
      await same('patio', null);
      await undo();
      await same('patio', before);
      assert.deepEqual(await points('lawn'), lawn0, `${width} px: the lawn never changed`);
      assert.deepEqual(errors, [], `${width} px: no page errors`);
      await p.close();
    }
    console.log('Site areas: one click selects one area (not the lawn under it), its corner drags, it moves whole and deletes, each one undo step, at 1280 and 375 px');
  } finally { await b.close(); }
} finally { server.stop(true); }

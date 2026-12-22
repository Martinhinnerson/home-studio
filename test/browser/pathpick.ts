// #173: clicking a garden path, road or driveway selects it (Site plan and 3D), Properties opens and its
// points drag like a wall's. Run with bun test/browser/pathpick.ts (installed Chrome or CHROME_PATH).
// Screenshots: PATHPICK_SHOTS.
import { chromium, serveEditor } from './guard.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { cpSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

const shots = process.env.PATHPICK_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'pathpick-'));
cpSync(join(import.meta.dir, '../fixtures/site/garden.yaml'), join(dir, 'house.yaml'));
const server = serveEditor(() => new Map([['garden', dir]]));
try {
  const b = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
    const errors: string[] = [];
    p.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
    await p.goto(server.url + '?example=garden&view=plan');
    await p.waitForFunction(() => (window as any).studio.ed.ready);
    const shot = async (name: string) => { if (shots) await p.screenshot({ path: join(shots, name + '.png') }); };
    await p.click('#floors [data-site]');
    await p.waitForFunction(() => (window as any).studio.vp.site);
    await p.click('#frame');
    await p.click('#tools [data-tool=select]');
    const at = (x: number, y: number) => p.evaluate(([x, y]) => {
      const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = vp.toScreen([x, y, vp.floorZ()]);
      return [r.left + s[0], r.top + s[1]];
    }, [x, y]);
    const feature = (id: string) => p.evaluate((id) => (window as any).studio.ed.raw.site.features.find((f: any) => f.id === id), id);
    const selected = () => p.evaluate(() => (window as any).studio.ed.selection?.uid ?? null);
    const clickAt = async (x: number, y: number) => { const [cx, cy] = await at(x, y); await p.mouse.click(cx, cy); };

    // (id, a point on the line, off-centre by this much, still inside the width)
    const cases: [string, number, number][] = [['front-path', 4, -3.5], ['drive', 13, -7.5], ['road', 5, -11.5], ['road', 5, -10.2]];
    for (const [id, x, y] of cases) {
      await p.evaluate(() => (window as any).studio.ed.select(null));
      await clickAt(x, y);
      await p.waitForFunction((u) => (window as any).studio.ed.selection?.uid === u, await p.evaluate((id) => (window as any).studio.ed.house.site.features.find((f: any) => f.uid === id || f.uid.endsWith(':' + id))?.uid ?? id, id), { timeout: 4000 }).catch(async () => {
        throw new Error(`clicking ${id} at ${x},${y} selected ${await selected()}`);
      });
      assert.ok(await p.locator('#properties').innerText().then(t => t.length > 10), 'Properties shows');
    }
    await shot('pathpick-plan');

    // a point drag in the Select tool: one change of the file, one undo
    for (const [id, i, to] of [['front-path', 2, [6.5, -2]], ['road', 1, [22, -12.5]], ['drive', 3, [16.5, 1]]] as [string, number, [number, number]][]) {
      const uid = await p.evaluate((id) => (window as any).studio.ed.house.site.features.find((f: any) => f.uid === id || f.uid.endsWith(':' + id)).uid, id);
      await p.evaluate((uid) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid })); }, uid);
      const before = JSON.stringify((await feature(id)).points);
      const pts = (await feature(id)).points as [number, number][];
      const [fx, fy] = await at(pts[i][0], pts[i][1]), [tx, ty] = await at(to[0], to[1]);
      await p.mouse.move(fx, fy); await p.mouse.down(); await p.mouse.move((fx + tx) / 2, (fy + ty) / 2, { steps: 4 }); await p.mouse.move(tx, ty, { steps: 4 }); await p.mouse.up();
      await p.waitForFunction(([id, b]) => JSON.stringify((window as any).studio.ed.raw.site.features.find((f: any) => f.id === id).points) !== b, [id, before], { timeout: 4000 }).catch(async () => {
        throw new Error(`dragging point ${i} of ${id} changed nothing`);
      });
      assert.deepEqual((await feature(id)).points[i], to);
      await p.click('#undo');
      await p.waitForFunction(([id, b]) => JSON.stringify((window as any).studio.ed.raw.site.features.find((f: any) => f.id === id).points) === b, [id, before]);
    }

    // the same in 3D: a click on the ground picks the path, the road and the driveway, and a point drags
    await p.click('#views [data-view=floor]');
    await p.waitForFunction(() => (window as any).studio.vp.mode === 'floor' && (window as any).studio.vp.site);
    await p.click('#frame');
    await p.waitForTimeout(500);
    const at3 = (x: number, y: number) => p.evaluate(([x, y]) => {
      const { vp, ed } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = vp.toScreen([x, y, ed.house.site.grade ?? 0]);
      return [r.left + s[0], r.top + s[1]];
    }, [x, y]);
    for (const [id, x, y] of cases) {
      await p.evaluate(() => (window as any).studio.ed.select(null));
      const [cx, cy] = await at3(x, y);
      await p.mouse.click(cx, cy);
      const uid = await p.evaluate((id) => (window as any).studio.ed.house.site.features.find((f: any) => f.uid === id || f.uid.endsWith(':' + id)).uid, id);
      await p.waitForFunction((u) => (window as any).studio.ed.selection?.uid === u, uid, { timeout: 4000 }).catch(async () => {
        throw new Error(`3D: clicking ${id} at ${x},${y} selected ${await selected()}`);
      });
    }
    await p.waitForTimeout(300);
    await shot('pathpick-3d');
    {
      const id = 'front-path', i = 2, to: [number, number] = [6.5, -2];
      await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: ed.house.site.features.find((f: any) => f.uid === 'front-path' || f.uid.endsWith(':front-path')).uid })); });
      const before = JSON.stringify((await feature(id)).points), pts = (await feature(id)).points as [number, number][];
      const [fx, fy] = await at3(pts[i][0], pts[i][1]), [tx, ty] = await at3(to[0], to[1]);
      await p.mouse.move(fx, fy); await p.mouse.down(); await p.mouse.move((fx + tx) / 2, (fy + ty) / 2, { steps: 4 }); await p.mouse.move(tx, ty, { steps: 4 }); await p.mouse.up();
      await p.waitForFunction(([id, b]) => JSON.stringify((window as any).studio.ed.raw.site.features.find((f: any) => f.id === id).points) !== b, [id, before], { timeout: 4000 }).catch(() => {
        throw new Error('3D: dragging a path point changed nothing');
      });
      await p.click('#undo');
      await p.waitForFunction(([id, b]) => JSON.stringify((window as any).studio.ed.raw.site.features.find((f: any) => f.id === id).points) === b, [id, before]);
    }
    assert.deepEqual(errors, []);
    console.log('Path pick: path, road and driveway select in the plan and in 3D, Properties opens, a point drag changes the file and undoes');
  } finally { await b.close(); }
} finally { server.stop(true); }

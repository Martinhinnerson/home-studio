// #173: clicking a garden path, road or driveway selects it (Site plan and 3D), Properties opens and its
// points drag like a wall's. Run with bun test/browser/pathpick.ts (installed Chrome or CHROME_PATH).
// Screenshots: PATHPICK_SHOTS.
import { chromium, serveEditor } from './guard.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

const shots = process.env.PATHPICK_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'pathpick-'));
cpSync(join(import.meta.dir, '../fixtures/site/garden.yaml'), join(dir, 'house.yaml'));
const slope = mkdtempSync(join(tmpdir(), 'pathpick-slope-'));
writeFileSync(join(slope, 'house.yaml'), readFileSync(join(dir, 'house.yaml'), 'utf8').replace('  ground: grass\n', '  ground: grass\n  terrain: {corners: [-1.2, -1.5, 1.0, 0.8], step: 0.5, tension: 0.35}\n'));
const server = serveEditor(() => new Map([['garden', dir], ['slope', slope]]));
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

    // #183: an L-shaped paving selected from a floor view (the ground floor, not the Site level): its point handles
    // sit on the outline's corners, on the flat ground and on a slope, and Properties has the material picker.
    const lPoints = (await feature('l-paving')).points as [number, number][];
    const corners = async (uid: string) => p.evaluate((uid) => {
      const { vp } = (window as any).studio;
      vp.root.updateMatrixWorld(true);
      const world = (o: any, i: number, geo: any) => { const v = new (vp.root.position.constructor)().fromBufferAttribute(geo.attributes.position, i); return v.applyMatrix4(o.matrixWorld); };
      const handles: number[][] = [];
      vp.overlay.updateMatrixWorld(true);
      vp.overlay.traverse((o: any) => { if (o.geometry?.type === 'SphereGeometry' && !['site-edges', 'site-turn'].includes(o.parent?.name)) {   // the corners, not the edges' middles (#747) or the ring's knob (#850)
 const w = o.getWorldPosition(new (vp.root.position.constructor)()); handles.push([w.x, -w.z, w.y]); } });
      const tops: number[][] = [];
      for (const o of vp.objectsWhere((x: any) => x.uid === uid)) o.traverse((m: any) => {
        if (!m.geometry?.attributes?.position) return;
        for (let i = 0; i < m.geometry.attributes.position.count; i++) { const w = world(m, i, m.geometry); tops.push([w.x, -w.z, w.y]); }
      });
      return { handles, tops, shown: vp.mode };
    }, uid);
    const onCorners = async (label: string) => {
      const uid = 'l-paving';
      await p.evaluate((uid) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid })); }, uid);
      await p.waitForTimeout(300);
      const { handles, tops } = await corners(uid);
      assert.equal(handles.length, lPoints.length, `${label}: one handle for each of the ${lPoints.length} corners, got ${handles.length}`);
      for (const [x, y] of lPoints) {
        const h = handles.find((q) => Math.hypot(q[0] - x, q[1] - y) < 0.02);
        assert.ok(h, `${label}: a handle on the corner ${x},${y} (handles at ${JSON.stringify(handles.map((q) => q.map((v) => +v.toFixed(2))))})`);
        const top = Math.max(...tops.filter((q) => Math.hypot(q[0] - x, q[1] - y) < 0.02).map((q) => q[2]));
        assert.ok(Number.isFinite(top), `${label}: paving surface at ${x},${y}`);
        assert.ok(h![2] - top > -0.02 && h![2] - top < 0.2, `${label}: handle at ${h![2].toFixed(2)} m, the paving surface at ${top.toFixed(2)} m, corner ${x},${y}`);
      }
    };
    await p.click('#floors button:not([data-site])');   // the ground floor, in 3D
    await p.waitForFunction(() => !(window as any).studio.vp.site);
    await p.click('#frame');
    await onCorners('flat ground, floor view');
    await p.evaluate(() => (window as any).studio.vp.focusItem('l-paving'));
    await p.waitForTimeout(500);
    await shot('paving-handles-flat');

    // Properties: the material, with its swatch, the library list and a colour; one change, one undo
    const mat = p.locator('#properties .f', { has: p.locator('label', { hasText: /^Material$/ }) });
    assert.equal(await mat.count(), 1, 'Properties has a Material row');
    assert.ok(await mat.locator('.swatch').count(), 'the material row has a swatch');
    assert.equal(await mat.locator('input[role=combobox]').count(), 1, 'the material row has the material menu');
    await mat.locator('input[role=combobox]').click();
    assert.ok((await mat.locator('[role=option]').count()) > 5, 'the menu lists the library');
    await p.keyboard.press('Escape');
    const was = (await feature('l-paving')).material;
    await mat.locator('input[role=combobox]').fill('slabs');
    await mat.locator('input[role=combobox]').press('Enter');
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features.find((f: any) => f.id === 'l-paving').material === 'slabs', null, { timeout: 4000 });
    await p.click('#undo');
    await p.waitForFunction((was) => (window as any).studio.ed.raw.site.features.find((f: any) => f.id === 'l-paving').material === was, was, { timeout: 4000 });

    // a corner drag in that floor view edits the paving (one command, one undo)
    {
      await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'l-paving' })); });
      await p.evaluate(() => (window as any).studio.vp.focusItem('l-paving'));
      await p.waitForTimeout(500);
      const [fx, fy] = await p.evaluate(([x, y]) => { const { vp, ed } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = vp.toScreen([x, y, ed.house.site.grade + 0.1]); return [r.left + s[0], r.top + s[1]]; }, lPoints[0]);
      const before = JSON.stringify((await feature('l-paving')).points);
      await p.mouse.move(fx, fy); await p.mouse.down(); await p.mouse.move(fx - 30, fy + 20, { steps: 5 }); await p.mouse.up();
      await p.waitForFunction((b) => JSON.stringify((window as any).studio.ed.raw.site.features.find((f: any) => f.id === 'l-paving').points) !== b, before, { timeout: 4000 }).catch(async () => { throw new Error('dragging a handle of the paving changed nothing: ' + await p.evaluate(() => JSON.stringify({ sel: (window as any).studio.ed.selection?.uid, notes: [...document.querySelectorAll('.note, .labels *, #toast')].map((e) => e.textContent) }))); });
      await p.click('#undo');
      await p.waitForFunction((b) => JSON.stringify((window as any).studio.ed.raw.site.features.find((f: any) => f.id === 'l-paving').points) === b, before);
    }

    // the same on a slope: the paving is draped, the handles lie on it
    await p.goto(server.url + '?example=slope&view=floor');
    await p.waitForFunction(() => (window as any).studio.ed.ready);
    await p.click('#frame');
    await onCorners('slope, floor view');
    await p.evaluate(() => (window as any).studio.vp.focusItem('l-paving'));
    await p.waitForTimeout(500);
    await shot('paving-handles-slope');
    assert.deepEqual(errors, []);
    console.log('Path pick: path, road and driveway select in the plan and in 3D, Properties opens, a point drag changes the file and undoes');
  } finally { await b.close(); }
} finally { server.stop(true); }

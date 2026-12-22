// #149: a path's kerbs: drawn a path, switched on in Properties (feature.set), thin strips along both
// edges in the plan and in 3D, material changed, switched off again. Run with bun test/browser/kerbs.ts.
// Screenshots: KERBS_SHOTS (a folder).
import { chromium, serveEditor } from './guard.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';

const shots = process.env.KERBS_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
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

    // a curved path
    await p.click('#tools [data-tool=paths]');
    await p.selectOption('#site-type', 'path');
    for (const [x, y] of [[0.1, 0.3], [0.5, 0.3], [0.7, 0.6]]) await tap(px(x), py(y));
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => ((window as any).studio.ed.raw.site?.features ?? []).length === 1 && (window as any).studio.ed.ready);
    assert.equal((await feat()).kerbs, undefined);
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'site:path:path' })); });
    const props = p.locator('#properties');
    const tris = () => p.evaluate(() => {
      const { vp } = (window as any).studio;
      const n = vp.objectsWhere((x: any) => x.uid === 'site:path:path')[0];
      let t = 0; if (n) n.traverse((o: any) => { if (o.isMesh) t += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; });
      return t;
    });
    await p.click('#views [data-view=floor]');
    await p.waitForFunction(() => (window as any).studio.vp.mode === 'floor' && (window as any).studio.vp.site);
    await p.waitForTimeout(500);
    const bare = await tris();
    assert.ok(bare > 0, 'the path is built');
    await p.click('#views [data-view=plan]');
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'site:path:path' })); });

    await props.getByRole('button', { name: 'Kerbs', exact: true }).click();
    await p.waitForFunction(() => { const k = (window as any).studio.ed.raw.site.features[0].kerbs; return k && typeof k === 'object'; });
    await p.waitForSelector('[data-kerbs]');
    // chunkier, dark kerbs so the picture shows them
    await p.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['site', 'features', 0, 'kerbs'], { material: 'asphalt', width: 0.12, height: 0.06 })));
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].kerbs.width === 0.12 && (window as any).studio.ed.ready);
    await p.evaluate(() => (window as any).studio.ed.select(null));
    await p.waitForTimeout(200);
    await shot('kerbs-plan');
    await p.click('#views [data-view=floor]');
    await p.waitForFunction(() => (window as any).studio.vp.mode === 'floor');
    await p.waitForTimeout(500);
    assert.ok(await tris() > bare, 'kerbs add geometry in 3D');
    await p.evaluate(() => { const { vp } = (window as any).studio; const n = vp.objectsWhere((x: any) => x.uid === 'site:path:path')[0]; vp.frameObject?.(n); });
    await p.waitForTimeout(300);
    await p.evaluate(() => (window as any).studio.ed.select(null));
    await p.waitForTimeout(200);
    await shot('kerbs-3d');
    await p.click('#views [data-view=plan]');
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'site:path:path' })); });

    await props.getByRole('button', { name: 'None', exact: true }).first().click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].kerbs === undefined);
    assert.deepEqual(errors, []);
    console.log('Kerbs: path drawn, kerbs on in Properties (plan and 3D), off again passed');
  } finally { await b.close(); }
} finally { server.stop(true); }

// #150: a deck's railing: a deck drawn with the Areas tool, the railing switched on and its style
// chosen in Properties (feature.set), drawn in the plan and built in 3D, switched off again.
// Run with bun test/browser/deck-railing.ts. Screenshots: DECKRAIL_SHOTS (a folder).
import { chromium, serveEditor } from './guard.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';

const shots = process.env.DECKRAIL_SHOTS;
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
    await props.getByRole('button', { name: 'None', exact: true }).last().click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].railing === undefined);
    assert.deepEqual(errors, []);
    console.log('Deck railing: deck drawn, railing on and style in Properties (plan and 3D), off again passed');
  } finally { await b.close(); }
} finally { server.stop(true); }

// #738: the roof level and the floors of a second building, however they are reached, show that building in 3D
// and in the plan, turned or not. Other buildings' roofs are dimmed there and not taken by a click.
// Run with bun test/browser/roof-view.ts. Screenshots: ROOFVIEW_SHOTS.
import { closeShow, openShow } from './show-open.ts';
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, deadline, stepTimeout } from './guard.ts';

deadline(280000);
stepTimeout(60000);                                                    // software-rendered frames under load
const shots = process.env.ROOFVIEW_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'roof-view-'));
const yard = readFileSync(join(import.meta.dir, '../fixtures/roof-view/yard.yaml'), 'utf8');
const server = serveEditor(() => new Map([['yard', dir]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
// each roof's middle and eaves box, in its building's own metres
const ROOFS = { main: [-0.4, -0.4, 8.4, 6.4], shed: [19.7, -0.3, 24.3, 4.3] } as const;
type Of = keyof typeof ROOFS;
try {
  const errors: string[] = [];
  for (const turned of [true, false]) for (const width of [1440, 390]) {
    writeFileSync(join(dir, 'house.yaml'), turned ? yard : yard.replace(/^buildings:\n.*\n/m, ''));
    const what = `${turned ? 'turned' : 'square'} at ${width}`;
    const context = await browser.newContext({ viewport: { width, height: width > 600 ? 900 : 800 }, reducedMotion: 'reduce' });   // no glide between 3D and plan
    const p = await context.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('dialog', (d) => void d.accept());                              // leaving an edited house for the next part
    const open = async (query: string) => {
      await p.goto(server.url + '?example=yard&' + query);
      await p.waitForFunction(() => (window as any).studio?.ed.ready && (window as any).studio.vp.floors.length === 2);
    };
    const shot = async (name: string) => { if (shots) await p.screenshot({ path: join(shots, `${turned ? 'turned' : 'square'}-${name}-${width}.png`) }); };
    /** 'site', 'roof:<building>' or a floor's id */
    const at = (want: string) => p.waitForFunction((want) => {
      const { vp } = (window as any).studio;
      return (vp.site ? 'site' : vp.roof ? `roof:${vp.roofBuilding ?? ''}` : vp.floors[vp.floor]?.id) === want;
    }, want);
    /** That building is what the view shows: its roof box is on screen, in the middle, and not a speck. */
    const shows = async (of: Of, step: string) => {
      const seen = () => p.evaluate(([x0, y0, x1, y1]) => {
        const { vp } = (window as any).studio, z = vp.floorZ() + 2.5;
        const s = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => vp.toScreen([x, y, z]));
        const xs = s.map((q: number[]) => q[0]!), ys = s.map((q: number[]) => q[1]!), W = vp.el.clientWidth, H = vp.el.clientHeight;
        const mid = [(Math.min(...xs) + Math.max(...xs)) / 2 / W, (Math.min(...ys) + Math.max(...ys)) / 2 / H];
        const size = Math.max((Math.max(...xs) - Math.min(...xs)) / W, (Math.max(...ys) - Math.min(...ys)) / H);
        return { ok: Math.abs(mid[0]! - 0.5) < 0.2 && Math.abs(mid[1]! - 0.5) < 0.25 && size > 0.27 && size < 1.2, mid, size };
      }, [...ROOFS[of]]);
      // the projection follows at the next drawn frame: wait for the view itself, not a number of frames
      let got = await seen();
      for (const end = Date.now() + 8000; !got.ok && Date.now() < end; got = await seen()) await p.waitForTimeout(100);
      assert.ok(got.ok, `${what}, ${step}: the ${of} building is not what is shown (middle ${got.mid.map((v) => v.toFixed(2))}, size ${got.size.toFixed(2)})`);
    };
    const view = async (mode: 'floor' | 'plan') => {
      await p.locator(`#views [data-view=${mode}]`).click();
      await p.waitForFunction((mode) => (window as any).studio.vp.mode === mode, mode);
    };
    /** A button of the floor list: behind the chip on the phone. */
    const list = async (building: 'Main house' | 'Shed', entry: 'roof' | string) => {
      if (width < 600) await p.locator('#floor-current').click();
      const group = p.locator(`#floors [role=group][aria-label="${building}"]`);
      await (entry === 'roof' ? group.locator('[data-roof]') : group.locator('button', { hasText: entry })).click();
    };
    const command = async (text: string) => {
      await p.keyboard.press(`${mod}+k`);
      await p.keyboard.type(text);
      await p.keyboard.press('Enter');
    };

    // the reported way: 3D on the ground floor, Shed > Roof, then Plan
    await open('view=floor');
    await at('main');
    await list('Shed', 'roof'); await at('roof:Shed');
    await shows('shed', '3D, Shed > Roof');
    await shot('1-shed-roof-3d');
    await view('plan');
    await shows('shed', 'then Plan');
    await shot('2-shed-roof-plan');

    // back to the house, from either view
    await list('Main house', 'Main floor'); await at('main');
    await shows('main', 'back to Main floor in the plan');
    await view('floor'); await shows('main', 'then 3D');

    // from the plan, then 3D
    await view('plan');
    await list('Shed', 'roof'); await at('roof:Shed');
    await shows('shed', 'plan, Shed > Roof');
    await view('floor'); await shows('shed', 'then 3D');
    await list('Main house', 'roof'); await at('roof:');
    await shows('main', 'Main house > Roof from the shed\'s');
    await view('plan'); await shows('main', 'then Plan');
    await shot('3-main-roof-plan');

    // the shed's floor and its roof by PageUp and the chip's steps; the other view follows
    await list('Shed', 'Shed floor'); await at('shed');
    await shows('shed', 'Shed floor');
    await view('floor'); await shows('shed', 'Shed floor, 3D');
    await p.keyboard.press('PageUp'); await at('roof:Shed');
    await view('plan'); await shows('shed', 'PageUp to the roof, then Plan');
    await p.keyboard.press('PageDown'); await at('shed');
    await shows('shed', 'PageDown to the shed floor');

    // the command box (and so the keyboard alone) from the house's 3D view
    await list('Main house', 'Main floor'); await at('main');
    await view('plan'); await view('floor');
    await command('Floor: Shed'); await at('shed');
    await shows('shed', 'command box to the shed floor');
    await view('plan'); await shows('shed', 'command box, then Plan');

    // a link that opens the shed's floor
    await open('view=plan&floor=shed');
    await at('shed');
    await list('Shed', 'roof'); await at('roof:Shed');
    await shows('shed', 'a link to the shed floor, then its roof');
    await view('floor'); await shows('shed', 'link, roof, 3D');

    // a roof chosen by name belongs to its own building's roof level
    await open('view=plan');
    await list('Main house', 'roof'); await at('roof:');
    await view('floor'); await view('plan');
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'roof.roofs[1]' })); });
    await at('roof:Shed');
    assert.equal(await p.evaluate(() => (window as any).studio.ed.selection?.src), 'roof.roofs[1]', 'it stays selected');
    await shows('shed', 'the shed roof chosen by name');
    await view('floor'); await shows('shed', 'chosen by name, then 3D');

    // the other building's roof: dimmed in the plan, and a click on it takes nothing
    const click = async (x: number, y: number, up = 0) => {
      const [u, v] = await p.evaluate(([x, y, up]) => {
        const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = (vp.camera.updateMatrixWorld(), vp.toScreen([x, y, vp.floorZ() + up]));   // a new framing is drawn a frame later
        return [r.left + s[0], r.top + s[1]];
      }, [x, y, up]);
      const hit = await p.evaluate(([u, v]) => { const e = document.elementFromPoint(u!, v!); return (window as any).studio.vp.el.contains(e) ? '' : `${e?.tagName} ${e?.id}`; }, [u, v]);
      assert.equal(hit, '', `${what}: the point ${x}, ${y} is covered on screen`);
      await p.mouse.click(u!, v!);
    };
    const selected = () => p.evaluate(() => (window as any).studio.ed.selection?.src ?? null);
    const dimmed = () => p.evaluate(() => [...document.querySelectorAll('[data-roof]')].filter((g) => g.tagName === 'g').map((g) => `${g.getAttribute('data-roof')}${g.getAttribute('opacity') ? ' dim' : ''}`).sort());
    // the shed's middle, written where the roof level on screen has it
    const other = (shown: Of): Promise<[number, number]> => p.evaluate(([turned, shown]) => {
      const c = Math.cos(Math.PI / 6), s = 0.5;
      if (!turned) return shown === 'main' ? [21, 1] : [2, 2];
      // the shed's frame: site = at + R own
      return shown === 'main' ? [-4 + 21 * c - 1 * s, -10 + 21 * s + 1 * c] : [(2 + 4) * c + (2 + 10) * s, -(2 + 4) * s + (2 + 10) * c];
    }, [turned, shown] as const);
    await view('plan');
    for (const [building, name, shown, dim] of [['Shed', 'roof:Shed', 'shed', ['0 dim', '1']], ['Main house', 'roof:', 'main', ['0', '1 dim']]] as const) {
      await list(building, 'roof'); await at(name);
      await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(null); });
      assert.deepEqual(await dimmed(), dim, `${what}: ${building}: the other roof is dimmed`);
      await p.evaluate(() => { const { vp } = (window as any).studio; vp.frame(vp.modelBox()); });   // both in view
      await shot(`5-dimmed-${shown}`);
      await click(...(await other(shown)));
      assert.equal(await selected(), null, `${what}: ${building} > Roof takes the other building's roof`);
      await view('floor');
      await p.evaluate(() => { const { vp } = (window as any).studio; vp.frame(vp.modelBox()); });
      await click(...(await other(shown)));
      assert.equal(await selected(), null, `${what}: ${building} > Roof in 3D takes the other building's roof`);
      await view('plan');
    }
    // its own roof is taken, in 3D too (a turned building's was not)
    await list('Shed', 'roof'); await at('roof:Shed');
    await view('floor'); await shows('shed', 'own roof in 3D');
    await click(21, 1, 1.5);   // up on the roof: the framing is not a ground-level view
    assert.equal(await selected(), 'roof.roofs[1]', `${what}: the shed's own roof is taken in 3D`);
    await view('plan');

    // undo of the shed's roof while the house's roofs are on screen: said, and Show goes there
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(null); ed.edit((d: any) => d.set(['floors', 2, 'roofs', 1, 'pitch'], 40)); });
    await p.waitForFunction(() => (window as any).studio.ed.ready);
    await list('Main house', 'roof'); await at('roof:');
    await p.keyboard.press(`${mod}+z`);
    await p.locator('#toast').getByRole('button', { name: 'Show', exact: true }).click();
    await at('roof:Shed');
    await shows('shed', 'undo, then Show');

    // what is written from a building's roof level lands on that building, in its own metres
    const raw = () => p.evaluate(() => (window as any).studio.ed.raw);
    const ready = () => p.waitForFunction(() => (window as any).studio.ed.ready);
    const count = (floor: number, key: 'roofs' | 'walls' | 'furniture', n: number) =>
      p.waitForFunction(([floor, key, n]) => ((window as any).studio.ed.raw.floors[floor!][key!]?.length ?? 0) === n, [floor, key, n] as const);
    const undo = async () => { await p.keyboard.press(`${mod}+z`); await ready(); };
    const near = (got: number[], want: number[], step: string) =>
      assert.ok(got.length === want.length && got.every((v, i) => Math.abs(v - want[i]!) < 0.08), `${what}, ${step}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
    const outline = (mode: 'walls' | 'outline') => p.evaluate((mode) => {
      const s = document.querySelector<HTMLSelectElement>('select[aria-label="Roof outline"]')!;
      s.value = mode;
      s.dispatchEvent(new Event('change', { bubbles: true }));
    }, mode);
    await open('view=plan');
    for (const [building, level, floor, index, inside, a, c] of [['Shed', 'roof:Shed', 'shed', 1, [22, 2], [21, 2], [23, 3.5]], ['Main house', 'roof:', 'main', 0, [4, 3], [2, 3], [5, 5]]] as const) {
      await list(building, 'roof'); await at(level);
      // its own roof taken away, so a click inside its walls puts one there
      await p.evaluate((i) => { const { ed } = (window as any).studio; ed.select(null); ed.edit((d: any) => d.remove(['floors', 2, 'roofs', i])); }, index);
      await count(2, 'roofs', 1); await ready();
      await p.keyboard.press('k');
      await click(inside[0], inside[1]);
      await count(2, 'roofs', 2); await ready();
      assert.equal((await raw()).floors[2].roofs.at(-1).floor, floor, `${what}: a roof added at ${building} > Roof rests on its floor`);
      await at(level);
      await undo(); await count(2, 'roofs', 1);
      await outline('outline');
      await click(a[0], a[1]); await click(c[0], c[1]);
      await count(2, 'roofs', 2); await ready();
      const made = (await raw()).floors[2].roofs.at(-1);
      assert.equal(made.floor, floor, `${what}: a roof by its outline at ${building} > Roof`);
      near(made.rect, [...a, ...c], `the outline at ${building} > Roof`);
      await undo(); await count(2, 'roofs', 1);
      await outline('walls');
      await undo(); await count(2, 'roofs', 2);
      await p.evaluate(() => (window as any).studio.ed.select(null));
    }

    // a floor tool picked at the shed's roof level draws on the shed's floor
    await list('Shed', 'roof'); await at('roof:Shed');
    const [wallsMain, wallsShed] = [4, 4];
    await p.keyboard.press('l'); await at('shed');
    await shows('shed', 'the Walls tool from its roof');
    await click(21, 3); await click(23, 3);
    await count(1, 'walls', wallsShed + 1); await ready();
    await p.keyboard.press('Escape');
    const wall = (await raw()).floors[1].walls.at(-1);
    near(Array.isArray(wall) ? wall.slice(0, 4) : [...wall.from, ...wall.to], [21, 3, 23, 3], 'the wall drawn from the shed roof');
    assert.equal((await raw()).floors[0].walls.length, wallsMain, `${what}: nothing was drawn in the house`);
    await undo(); await count(1, 'walls', wallsShed);

    // and so does a paste there, under the pointer
    await p.keyboard.press('v');
    await list('Main house', 'Main floor'); await at('main');
    await p.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'table' })); });
    await p.keyboard.press(`${mod}+c`);
    await list('Shed', 'roof'); await at('roof:Shed');
    await shows('shed', 'before the paste');
    const [u, v] = await p.evaluate(() => {
      const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = (vp.camera.updateMatrixWorld(), vp.toScreen([22.5, 3, vp.floorZ()]));
      return [r.left + s[0], r.top + s[1]];
    });
    await p.mouse.move(u!, v!);
    await p.keyboard.press(`${mod}+v`);
    await count(1, 'furniture', 1); await ready();
    near((await raw()).floors[1].furniture[0].at, [22.5, 3], 'the pasted table');
    assert.equal((await raw()).floors[0].furniture.length, 1, `${what}: nothing was pasted in the house`);
    await at('shed');
    await undo(); await count(1, 'furniture', 0);

    // camera back and forward return to the right building's roof
    await open('view=plan');
    const camera = async (way: 'back' | 'forward') => {          // on a phone at the foot of Show (#755)
      if (await p.locator(`#camera-${way}`).isHidden()) await openShow(p);
      await p.locator(`#camera-${way}`).click();
      await closeShow(p);
    };
    const rested = (level: string) => p.waitForFunction((level) => (window as any).studio.cameraBack.history.current?.level === level, level);
    await list('Shed', 'roof'); await at('roof:Shed'); await rested('roof:Shed');
    await list('Main house', 'roof'); await at('roof:'); await rested('roof:');
    await camera('back'); await at('roof:Shed');
    await shows('shed', 'camera back');
    await rested('roof:Shed');
    await camera('forward'); await at('roof:');
    await shows('main', 'camera forward');
    await rested('roof:');
    await list('Shed', 'Shed floor'); await at('shed'); await rested('shed');
    await camera('back'); await at('roof:');
    await shows('main', 'camera back from a floor');

    // a roof clicked in the project navigator, or among Find's results, opens its own building's roof level
    const chosen = async (of: Of, src: string, step: string) => {
      await at(of === 'shed' ? 'roof:Shed' : 'roof:');
      await p.waitForFunction((src) => (window as any).studio.ed.selection?.src === src, src);
      await shows(of, step);
    };
    await open('view=plan');
    await p.locator('#panel-tabs [data-tab=tree]').click();
    const row = async (id: string) => {
      const r = p.locator(`.nav-row[data-id="${id}"]`);
      await p.locator('.nav-row').first().waitFor();
      if (!(await r.count())) await p.locator('.nav-row[data-id="level:roof"] .nav-twist').click();
      await r.locator('.nav-name').click();
    };
    await row('roof.roofs[1]'); await chosen('shed', 'roof.roofs[1]', 'the navigator, from the house floor');
    await row('roof.roofs[0]'); await chosen('main', 'roof.roofs[0]', 'the navigator, from the shed roof');
    for (const [from, id, of] of [['Main floor', 'roof.roofs[1]', 'shed'], ['Shed floor', 'roof.roofs[0]', 'main']] as const) {
      await list(from === 'Main floor' ? 'Main house' : 'Shed', from);
      await p.keyboard.press(`${mod}+k`);
      await p.locator('#find-input').fill(of === 'shed' ? 'Shed roof' : 'House roof');
      await p.locator(`#find .find-row[data-id="${id}"]`).click();
      await chosen(of, id, `Find, from ${from}`);
    }

    // side by side from the shed's floor to the house's and back: the 3D pane goes along
    if (width > 600) {
      await list('Shed', 'Shed floor'); await at('shed');
      await p.locator('#split-view').click();
      await p.waitForFunction(() => (window as any).studio.split.view?.frames > 0);
      await shows('shed', 'side by side, shed floor');
      const aim = () => p.evaluate(() => { const t = (window as any).studio.split.view.controls.target; return [Math.round(t.x), Math.round(-t.z)]; });
      const shed = await aim();
      await list('Main house', 'Main floor'); await at('main');
      await shows('main', 'side by side, back to the house');
      await p.waitForFunction((shed) => { const t = (window as any).studio.split.view.controls.target; return Math.hypot(t.x - shed[0]!, -t.z - shed[1]!) > 3; }, shed);
      await list('Shed', 'roof'); await at('roof:Shed');
      await shows('shed', 'side by side, Shed > Roof');
      await shot('4-split');
    }
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log('The roof level and floors of a turned and a square second building show that building from every way there, at 1440 and 390 px');
} finally {
  await browser.close();
  server.stop(true);
}

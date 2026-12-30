// The app's side of everyday editing, which tests of the file alone do not see (#943): what is selected after an edit,
// an undo and a redo; a tool left half way by a change of view or by Escape; and a message that lies over a button.
// Run with bun run test:basics (installed Chrome or CHROME_PATH).
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const HOUSE = `house: Basics # kept
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {id: w-south, from: [0, 0], to: [6, 0], openings: [{id: o-door, type: door, offset: 1, width: 0.9}, {id: o-window, type: window, offset: 4, width: 1}]}
      - {id: w-east, from: [6, 0], to: [6, 4]}
      - {id: w-north, from: [6, 4], to: [0, 4]}
      - {id: w-west, from: [0, 4], to: [0, 0]}
      - {id: w-mid, from: [3, 0], to: [3, 4]}
    rooms:
      - {key: a, name: A, rects: [[0, 0, 3, 4]]}
      - {key: b, name: B, rects: [[3, 0, 6, 4]]}
    furniture:
      - {id: crate, type: box, name: Crate, at: [1, 1], size: [0.6, 0.6, 0.6]}
      - {id: cabinet, type: box, name: Cabinet, at: [4.5, 2], size: [1, 0.6, 0.8]}
`;
const PROBE = !!process.env.PROBE;                       // say what happens instead of stopping at the first thing wrong
const folder = await mkdtemp(join(tmpdir(), 'basics-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['basics', folder]]));
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] })
  .catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });
const wrong: string[] = [];
const hold = (ok: unknown, what: string) => { if (ok) return; if (PROBE) { wrong.push(what); console.log('WRONG', what); } else assert.fail(what); };

try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 800 }, locale: 'en', hasTouch: width === 390 });
    const page = await context.newPage(), errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.building);
    const open = async (view: string) => { await page.goto(server.url + `?example=basics&view=${view}&floor=main`); await ready(); };
    const yaml = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
    const undos = () => page.evaluate(() => (window as any).studio.ed.history.undoStack.length as number);
    /** Selects as a click on it does: furniture by its id, the rest by its place in the file. */
    const select = (src: string) => page.evaluate((src) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom(src.includes('.') ? { src } : { uid: src })); }, src);
    /** What is selected, as the thing it is in the file: its name, its id, or its place and size. */
    const picked = () => page.evaluate(() => {
      const { ed } = (window as any).studio, s = ed.selection;
      if (!s) return null;
      const v: any = ed.doc.get(s.path);
      return { kind: s.kind as string, is: v ? String(v.id ?? v.name ?? v.key) : 'nothing' };
    });
    /** A change made the way the tools make theirs. */
    const edit = (cmd: unknown) => page.evaluate((cmd) => !!(window as any).studio.tools.select.commit([cmd]), cmd);
    /** A wall begun and not ended: the guide asks for its end. With the tool only chosen, it asks where a wall starts. */
    const drawing = () => page.evaluate(() => { const g = document.querySelector('#drawing-guide [role=status]'); return !!g && g.getClientRects().length > 0 && /Pick an end/.test(g.textContent ?? ''); });
    const screen = (p: number[]) => page.evaluate((p) => { const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [x, y] = vp.toScreen(p); return [x + r.left, y + r.top] as [number, number]; }, p);

    for (const view of ['plan', 'floor']) {
      await open(view);
      const text = await yaml();

      // --- what is selected stays the same thing through an edit elsewhere, an undo and a redo
      const cases: [string, string, unknown][] = [
        ['the cabinet, when the crate before it is deleted', 'cabinet', { op: 'item.delete', id: 'crate' }],
        ['the middle wall, when a wall before it is deleted', 'main.walls[4]', { op: 'wall.delete', wall: 'main.walls[1]' }],
        ['room B, when room A is deleted', 'main.rooms[1]', { op: 'room.delete', room: 'a', floor: 'main' }],
        ['the window, when its wall is cut before it', 'main.walls[0].openings[1]', { op: 'wall.split', wall: 'main.walls[0]', at: 3 }],
        ['the cabinet, when it is moved', 'cabinet', { op: 'move', id: 'cabinet', at: [5, 3] }],
        ['the middle wall, when it is moved', 'main.walls[4]', { op: 'wall.move', wall: 'main.walls[4]', by: [0.5, 0] }],
      ];
      for (const [what, src, cmd] of cases) {
        await select(src);
        const first = await picked();
        assert(first, `${what}: nothing to select at ${src}`);
        assert.equal(await edit(cmd), true, `${what}: the edit was refused`);
        await ready();
        const after = await picked();
        await page.keyboard.press('ControlOrMeta+z'); await ready();
        const back = await picked();
        hold(await yaml() === text, `${view} ${width}: ${what}: undo did not give the file back`);
        await page.keyboard.press('ControlOrMeta+Shift+z'); await ready();
        const again = await picked();
        await page.keyboard.press('ControlOrMeta+z'); await ready();
        if (PROBE) console.log(`${view} ${width} ${what}\n   picked ${JSON.stringify(first)}\n   after  ${JSON.stringify(after)}\n   undo   ${JSON.stringify(back)}\n   redo   ${JSON.stringify(again)}`);
        // never another thing than the one picked: the same thing, or nothing
        for (const [when, s] of [['after the edit', after], ['after undo', back], ['after redo', again]] as const) {
          const same = !s || s.is === first.is;
          hold(same, `${view} ${width}: ${what}: ${when} the selection is ${s?.is}, another thing than ${first.is}`);
        }
        hold(back && back.is === first.is, `${view} ${width}: ${what}: after undo the selection is ${back ? back.is : 'gone'}`);
        await page.evaluate(() => (window as any).studio.ed.select(null));
      }
      assert.equal(await yaml(), text);
    }

    // --- a tool left half way: a wall begun, then the view changed; nothing is added and the next click starts afresh
    await open('plan');
    const text = await yaml(), n0 = await undos();
    await page.locator('#tools [data-tool=walls]').click();
    const [ax, ay] = await screen([1, 2, 0]), [bx, by] = await screen([2, 2, 0]);
    await page.mouse.click(ax, ay);
    await page.mouse.move(bx, by);
    const guideOn = await drawing();
    hold(guideOn, `${width}: a click with the wall tool begins no wall`);
    await page.locator('[data-view=floor]').first().click({ timeout: 5000 }).catch((e) => hold(false, `${width}: 3D cannot be clicked while a wall is begun: ${String(e).slice(0, 200)}`));
    await page.waitForTimeout(300);
    const state1 = { drafting: await page.evaluate(() => (window as any).studio.vp.drafting), cancel: await drawing() };
    if (PROBE) console.log(`${width}: after 3D with a wall begun: ${JSON.stringify(state1)}`);
    hold(await yaml() === text && await undos() === n0, `${width}: a wall begun and the view changed: the file changed`);
    await page.locator('[data-view=plan]').first().click({ timeout: 5000 }).catch((e) => hold(false, `${width}: Plan cannot be clicked: ${String(e).slice(0, 200)}`));
    await page.waitForTimeout(300);
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    const state2 = { drafting: await page.evaluate(() => (window as any).studio.vp.drafting), cancel: await drawing() };
    if (PROBE) console.log(`${width}: back in the plan after Escape twice: ${JSON.stringify(state2)}`);
    hold(!state1.cancel, `${width}: in 3D a wall is still being drawn`);
    hold(!state2.cancel, `${width}: after Escape a wall is still being drawn`);
    hold(await yaml() === text && await undos() === n0, `${width}: Escape changed the file`);

    // --- a drag let go of with Escape, and one finished: one undo step, and undo gives the file back
    await page.locator('#tools [data-tool=select]').click();
    await select('cabinet');
    const [cx, cy] = await screen([4.5, 2, 0.3]), [dx, dy] = await screen([5, 3, 0.3]);
    await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move((cx + dx) / 2, (cy + dy) / 2, { steps: 4 }); await page.mouse.move(dx, dy, { steps: 4 });
    await page.keyboard.press('Escape'); await page.mouse.up();
    hold(await yaml() === text && await undos() === n0, `${width}: a drag ended with Escape changed the file`);
    if (width === 1280) {
      await select('cabinet');
      await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move((cx + dx) / 2, (cy + dy) / 2, { steps: 4 }); await page.mouse.move(dx, dy, { steps: 4 }); await page.mouse.up();
      await ready();
      const moved = await yaml();
      if (PROBE) console.log(`${width}: dragged: changed ${moved !== text}, undo steps ${await undos() - n0}, picked ${JSON.stringify(await picked())}`);
      hold(moved !== text, `${width}: dragging the cabinet did not move it`);
      hold(await undos() === n0 + (moved !== text ? 1 : 0), `${width}: a drag is ${await undos() - n0} undo steps`);
      await page.keyboard.press('ControlOrMeta+z'); await ready();
      hold(await yaml() === text, `${width}: undo after a drag did not give the file back`);
      const s = await picked();
      hold(s?.is === 'cabinet', `${width}: after the undo of a drag the selection is ${s ? s.is : 'gone'}`);
    }

    // --- a message never lies over something that can be pressed
    for (const view of ['plan', 'floor']) {
      await open(view);
      for (const tool of ['select', 'walls', 'rooms', 'openings', 'furniture', 'measure']) {
        await page.locator(`#tools [data-tool=${tool}]`).click({ timeout: 5000 }).catch(() => {});
        await page.evaluate(() => (window as any).studio.ed.toast('A message as long as the ones the editor shows after an edit that breaks a design rule.', { label: 'Check', run: () => {} }));
        await page.waitForTimeout(150);
        const under = await page.evaluate(() => {
          const toast = document.querySelector('#toast') as HTMLElement | null;
          if (!toast || toast.hidden || !toast.offsetParent && getComputedStyle(toast).position !== 'fixed') return [];
          const t = toast.getBoundingClientRect(), out: string[] = [];
          toast.style.pointerEvents = 'auto';          // on a phone taps go through it: here it is what is seen that counts
          if (!t.width) return out;
          for (const el of document.querySelectorAll<HTMLElement>('button, input, select, a[href], [role=button]')) {
            if (toast.contains(el)) continue;
            const r = el.getBoundingClientRect();
            if (!r.width || !r.height) continue;
            const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
            if (cx < t.left || cx > t.right || cy < t.top || cy > t.bottom) continue;
            const top = document.elementFromPoint(cx, cy);
            if (top && toast.contains(top)) out.push(`${el.id ? '#' + el.id : el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}"`);
          }
          return out;
        });
        hold(!under.length, `${view} ${width}, tool ${tool}: the message lies over ${under.join(', ')}`);
        await page.keyboard.press('Escape');
      }
    }
    hold(!errors.length, `${width}: errors on the page: ${errors.slice(0, 3).join(' | ')}`);
    await context.close();
  }
  if (wrong.length) { console.log(`\n${wrong.length} things wrong`); process.exitCode = 1; }
  else console.log('basics: selection through edits and undo, a tool left half way, Escape, a drag and messages passed in Chrome');
} finally { await browser.close(); server.stop(true); await rm(folder, { recursive: true }); }

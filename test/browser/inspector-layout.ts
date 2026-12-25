// The side panel's divider and remembered layout (#348, #336) and stepping in number fields (#334): drag and keys,
// clamping, reload, reset, arrows and wheel with one undo step per gesture, at 1280 and 390 px, one part in Swedish
// and one in feet and inches. Run with bun run test:inspector-layout. SHOTS=<folder> saves screenshots.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor } from './guard.ts';

deadline(180000);
const HOUSE = `house: Layout # kept
site: {ground: false}
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {from: [0, 0], to: [9, 0], outer: true, thickness: 0.3} # south
      - {from: [9, 0], to: [9, 6], outer: true, thickness: 0.3}
      - {from: [9, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 9, 6]], floor: wood_floor}
    furniture:
      - {id: tv, type: box, name: TV, at: [2, 4], size: [1, 0.4, 0.5]}
`;
const folder = await mkdtemp(join(tmpdir(), 'layout-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['layout', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

async function open(width: number, height: number) {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'en' });
  const page = await context.newPage(), errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=layout&view=plan&floor=main');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.building);
  await ready();
  const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${name}-${width}.png`) }); };
  const select = (src: string) => page.evaluate((src) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src })); }, src);
  const reload = async () => { await page.reload(); await ready(); };
  return { context, page, errors, ready, shot, select, reload };
}
type Page = Awaited<ReturnType<typeof open>>['page'];

const measure = (page: Page) => page.evaluate(() => {
  const panel = document.querySelector('#panel')!.getBoundingClientRect(), view = document.querySelector('#viewport')!.getBoundingClientRect();
  const canvas = document.querySelector<HTMLCanvasElement>('#viewport canvas')!, c = canvas.getBoundingClientRect();
  const divider = document.querySelector('#panel-divider')!;
  return {
    panel: Math.round(panel.width), view: Math.round(view.width), canvas: Math.round(c.width),
    stretch: (canvas.width / canvas.height) / (c.width / c.height), now: Number(divider.getAttribute('aria-valuenow')),
    max: Number(divider.getAttribute('aria-valuemax')), shown: getComputedStyle(divider).display !== 'none',
  };
});
/** The divider and canvas have followed. */
const panelIs = async (page: Page, width: number) => {
  await page.waitForFunction((w) => Math.round(document.querySelector('#panel')!.getBoundingClientRect().width) === w, width);
  await page.waitForFunction(() => {
    const c = document.querySelector<HTMLCanvasElement>('#viewport canvas')!, r = c.getBoundingClientRect(), v = document.querySelector('#viewport')!.getBoundingClientRect();
    return Math.abs(r.width - v.width) < 1.5 && Math.abs((c.width / c.height) / (r.width / r.height) - 1) < 0.02;
  });
};
const steps = (page: Page) => page.evaluate(() => (window as any).studio.ed.history.undoStack.length as number);
const thickness = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[0].thickness as number);
const yaml = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const undo = (page: Page) => page.evaluate(() => (window as any).studio.ed.undo());
const advanced = (page: Page) => page.evaluate(() => document.querySelector<HTMLDetailsElement>('#properties details.adv')!.open);

try {
  // ---------------------------------------------------------------- 1280: divider, memory, stepping
  {
    const { context, page, errors, shot, select, reload } = await open(1280, 700);
    const original = await yaml(page);
    const divider = page.locator('#panel-divider');
    await panelIs(page, 320);
    assert.equal((await measure(page)).now, 320);
    await shot('default');

    // drag
    const box = (await divider.boundingBox())!;
    await page.mouse.move(box.x + 3, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x - 97, box.y + 200, { steps: 5 });
    await panelIs(page, 420);                                   // live, before release
    await page.mouse.up();
    assert.equal((await measure(page)).now, 420);
    await shot('dragged');

    // keys, which never reach the camera
    const camera = () => page.evaluate(() => JSON.stringify((window as any).studio.vp.controls?.target ?? null));
    const before = await camera();
    await divider.focus();
    await page.keyboard.press('ArrowLeft'); await panelIs(page, 436);
    await page.keyboard.press('Shift+ArrowRight'); await panelIs(page, 372);
    await page.keyboard.press('Home'); await panelIs(page, 260);
    await page.keyboard.press('End'); await panelIs(page, 640);
    assert.equal((await measure(page)).max, 640);
    await shot('widest');
    assert.equal(await camera(), before);

    // the canvas keeps its share when the window shrinks, and the chosen width comes back
    await page.setViewportSize({ width: 900, height: 700 });
    await panelIs(page, 900 - 64 - 360);
    assert.equal((await measure(page)).view, 360);
    await shot('narrow-window');
    await page.setViewportSize({ width: 1280, height: 700 });
    await panelIs(page, 640);
    await divider.focus();
    await page.keyboard.press('Enter'); await panelIs(page, 320);
    await page.keyboard.press('ArrowLeft'); await panelIs(page, 336);
    await divider.dblclick(); await panelIs(page, 320);
    await page.keyboard.press('Shift+ArrowLeft'); await panelIs(page, 384);

    // sections: remembered across selections, reloads and languages
    await select('main.walls[0]');
    assert.equal(await advanced(page), false);
    await page.locator('#properties details.adv > summary').click();
    await select('main.walls[1]');
    assert.equal(await advanced(page), true);
    await reload();
    await panelIs(page, 384);
    await select('main.walls[0]');
    assert.equal(await advanced(page), true);
    await page.evaluate(() => localStorage.setItem('home-studio:language', 'sv'));
    await reload();
    await select('main.walls[0]');
    assert.equal(await advanced(page), true);
    assert.equal(await divider.getAttribute('aria-label'), 'Sidopanelens bredd');
    await page.locator('#settings-button').click();
    assert.equal((await page.locator('#reset-panel-layout').innerText()).trim(), 'Återställ panelens layout');
    await shot('settings-sv');
    await page.locator('#reset-panel-layout').click();
    await panelIs(page, 320);
    assert.equal(await advanced(page), false);
    assert.equal(await page.evaluate(() => localStorage.getItem('home-studio:panel-layout')), null);
    await page.evaluate(() => { localStorage.setItem('home-studio:language', 'en'); localStorage.setItem('home-studio:panel-layout', '{"width":"wide","open":7'); });
    await reload();
    await panelIs(page, 320);

    // --- stepping
    await select('main.walls[0]');
    const field = page.locator('#properties').getByRole('textbox', { name: 'Thickness' }).first();
    await field.focus();
    const start = await steps(page);
    await page.keyboard.press('ArrowUp');
    assert.equal(await field.inputValue(), '0.31');
    assert.equal(await thickness(page), 0.31);
    assert.equal(await steps(page), start + 1);
    assert(await field.evaluate((e) => e === document.activeElement));
    await page.keyboard.press('Shift+ArrowUp');
    assert.equal(await thickness(page), 0.41);
    await page.keyboard.press('Alt+ArrowDown');
    assert.equal(await thickness(page), 0.409);
    assert.equal(await steps(page), start + 3);
    // a held key is one step of undo
    for (let i = 0; i < 4; i++) await page.keyboard.down('ArrowDown');
    await page.keyboard.up('ArrowDown');
    assert.equal(await thickness(page), 0.369);
    assert.equal(await steps(page), start + 4);
    await undo(page);
    assert.equal(await thickness(page), 0.409);
    // Escape while held: the value from before, nothing to undo or redo, and the repeat does no more
    await field.focus();
    const count = await steps(page);
    await page.keyboard.down('ArrowUp');
    await page.keyboard.down('ArrowUp');
    await page.keyboard.press('Escape');
    await page.keyboard.down('ArrowUp');
    await page.keyboard.up('ArrowUp');
    assert.equal(await thickness(page), 0.409);
    assert.equal(await field.inputValue(), '0.409');
    assert.equal(await steps(page), count);
    assert.equal(await page.evaluate(() => (window as any).studio.ed.history.canRedo), false);
    // a gesture back to where it began leaves no step
    await page.keyboard.down('ArrowUp');
    await page.keyboard.down('ArrowDown');
    await page.keyboard.up('ArrowUp');
    await page.keyboard.up('ArrowDown');
    assert.equal(await steps(page), count);

    // the wheel: an unfocused field lets the panel scroll and does not change
    await page.locator('#properties details.adv > summary').click();
    const body = page.locator('#panel-body');
    const scrolled = () => body.evaluate((e) => e.scrollTop);
    await body.evaluate((e) => { e.scrollTop = 0; (document.activeElement as HTMLElement).blur(); });
    assert(await body.evaluate((e) => e.scrollHeight > e.clientHeight + 60), 'the panel can scroll');
    await field.hover();
    const still = await yaml(page);
    await page.mouse.wheel(0, 100);
    await page.waitForFunction(() => document.querySelector('#panel-body')!.scrollTop > 0);
    assert.equal(await yaml(page), still);
    // focused but not under the pointer: nothing either
    await body.evaluate((e) => { e.scrollTop = 0; });
    await field.focus();
    await page.locator('#properties .ihead').hover();
    await page.waitForTimeout(600);
    await page.mouse.wheel(0, 100);
    await page.waitForFunction(() => document.querySelector('#panel-body')!.scrollTop > 0);
    assert.equal(await yaml(page), still);
    // focused and under the pointer: steps, the panel stays, and the burst is one step of undo
    await body.evaluate((e) => { e.scrollTop = 0; });
    await field.hover();
    await page.waitForTimeout(600);
    const wheelStart = await steps(page);
    await page.mouse.wheel(0, -100);
    await page.waitForFunction(() => Math.abs((window as any).studio.ed.raw.floors[0].walls[0].thickness - 0.419) < 1e-9);
    assert.equal(await steps(page), wheelStart + 1);
    assert.equal(await scrolled(), 0);
    await page.waitForTimeout(600);
    // Three quick turns, handled late because the page is busy: one gesture, by when they were made. The events are made
    // here so that a slow machine cannot space them out.
    const burst = await field.evaluate(async (e) => {
      const { ed } = (window as any).studio, turn = () => new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true });
      const turns = [turn(), turn(), turn()], escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      const now = () => ({ thickness: ed.raw.floors[0].walls[0].thickness as number, steps: ed.history.undoStack.length as number });
      for (const t of turns) { document.activeElement!.dispatchEvent(t); await new Promise((r) => setTimeout(r, 600)); }
      const after = now();
      document.activeElement!.dispatchEvent(escape);           // still within the burst
      return { after, back: now(), own: turns.every((t) => t.defaultPrevented) };
    });
    assert.deepEqual(burst, { after: { thickness: 0.449, steps: wheelStart + 2 }, back: { thickness: 0.419, steps: wheelStart + 1 }, own: true });

    // typed values and existing keys still work
    await field.fill('0.25');
    await page.keyboard.press('Enter');
    assert.equal(await thickness(page), 0.25);

    // a confirmed measurement is refused and the field returns to it
    await page.evaluate(() => { const { ed } = (window as any).studio; ed.load(ed.doc.toString().replace('thickness: 0.25', 'thickness: 0.25, confirmed: [thickness]'), ed.source); });
    await page.waitForFunction(() => (window as any).studio.ed.ready && !(window as any).studio.ed.building);
    await select('main.walls[0]');
    const locked = await yaml(page);
    assert.match(locked, /confirmed/);
    const lockedSteps = await steps(page);
    await field.focus();
    await page.keyboard.press('ArrowUp');
    assert.equal(await field.inputValue(), '0.25');
    assert.match(await page.locator('#properties .ctl-error').filter({ hasText: /./ }).first().innerText(), /confirmed/i);
    assert.equal(await yaml(page), locked);
    assert.equal(await steps(page), lockedSteps);
    await shot('refused');

    // the option bar: a tool's setting steps and Escape puts it back
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    await page.keyboard.press('l');
    const custom = page.locator('#wall-t');
    await custom.focus();
    const was = Number(await custom.inputValue());
    await page.keyboard.press('ArrowUp');
    assert.equal(Number(await custom.inputValue()), Math.round((was + 0.01) * 100) / 100);
    await page.keyboard.down('ArrowUp');
    await page.keyboard.press('Escape');
    await page.keyboard.up('ArrowUp');
    assert.equal(Number(await custom.inputValue()), Math.round((was + 0.01) * 100) / 100);
    assert(original.includes('# kept') && (await yaml(page)).includes('# kept'));
    assert.deepEqual(errors, []);
    await context.close();
  }

  // ---------------------------------------------------------------- feet and inches
  {
    const { context, page, errors, shot, select, reload } = await open(1280, 800);
    await page.evaluate(() => localStorage.setItem('home-studio:units', 'ft-in'));
    await reload();
    await select('main.walls[0]');
    const field = page.locator('#properties').getByRole('textbox', { name: 'Thickness' }).first();
    assert.equal(await field.inputValue(), '11 13/16"');
    await field.focus();
    const start = await steps(page);
    await page.keyboard.press('ArrowUp');
    assert.equal(await field.inputValue(), `1' 5/16"`);
    assert(Math.abs(await thickness(page) - (11.8125 + 0.5) * 0.0254) < 0.001, String(await thickness(page)));
    assert.equal(await steps(page), start + 1);
    await shot('feet');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // ---------------------------------------------------------------- 390: the sheet, no divider
  {
    const { context, page, errors, shot, select, reload } = await open(390, 844);
    await page.evaluate(() => localStorage.setItem('home-studio:panel-layout', '{"width":600,"open":{"advanced":true}}'));
    await reload();
    await select('main.walls[0]');
    const m = await measure(page);
    assert.equal(m.shown, false);
    assert.equal(m.panel, 390);
    assert.equal(await page.evaluate(() => document.querySelector<HTMLElement>('main')!.style.getPropertyValue('--panel-w')), '');
    assert.equal(await advanced(page), true);
    const field = page.locator('#properties').getByRole('textbox', { name: 'Thickness' }).first();
    await field.focus();
    const start = await steps(page);
    await page.keyboard.press('ArrowUp');
    assert.equal(await thickness(page), 0.31);
    assert.equal(await steps(page), start + 1);
    await shot('phone');
    // a wider window: the stored width applies again, clamped
    await page.setViewportSize({ width: 1280, height: 800 });
    await panelIs(page, 600);
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('inspector layout: divider, memory, reset, stepping and undo, feet, phone: ok');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true, force: true });
}

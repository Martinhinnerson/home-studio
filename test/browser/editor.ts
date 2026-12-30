import { deviceEditing } from './devices.ts';
// Run separately from Bun's unit tests. Use an installed Chrome or CHROME_PATH.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from './guard.ts';
import { serveEditor } from './guard.ts';
import { pressInShow, toggleLayers } from './show-open.ts';

async function touchTools(browser: import('playwright-core').Browser, width: number): Promise<void> {
  const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: true });
  page.on('pageerror', e => errors.push(e.message));
  try {
    const cdp = await page.context().newCDPSession(page);
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...touchPoints: { x: number; y: number; id: number }[]) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const load = async (tool: string, view = 'plan') => {
      await page.goto(server.url + '?example=workshop&view=' + view + '&tool=' + tool);
      await page.waitForFunction(() => (window as any).studio?.ed.ready);
      return page.evaluate(() => {
        const { vp, ed } = (window as any).studio;
        const r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([3, 2, 0]);
        return { x: u + r.left, y: v + r.top, id: 0, file: ed.doc.toString() };
      });
    };
    const file = () => page.evaluate(() => (window as any).studio.ed.doc.toString());
    const { x, y, file: initial } = await load('move');
    await page.touchscreen.tap(x, y);
    const a = { x, y, id: 0 }, b = { x: x + 65, y, id: 1 };
    const turn = async () => {
      await send('touchStart', a);
      await send('touchStart', a, b);
      await send('touchMove', a, { x, y: y - 65, id: 1 });
    };
    await turn();
    await send('touchStart', a, { x, y: y - 65, id: 1 }, { x: x - 60, y, id: 2 });
    await send('touchEnd');
    assert.equal(await file(), initial);
    for (const lift of [a, { x, y: y - 65, id: 1 }]) {
      await page.waitForFunction(() => (window as any).studio.ed.ready);
      await turn();
      await send('touchEnd', lift);
      assert.match(await file(), /rot: 90/);
      await send('touchEnd');
      await page.evaluate(() => (window as any).studio.ed.undo());
      assert.equal(await file(), initial);
    }
    const paint = await load('paint');
    await page.locator('#sheet-handle').press('ArrowDown');    // Paint opens its choices over the plan (#577)
    await send('touchStart', { x: paint.x - 70, y: paint.y, id: 0 });
    await page.waitForFunction(() => (window as any).studio.tools.paint.material === 'wood_floor', null, { timeout: 2500 });
    await send('touchEnd');
    assert.equal(await file(), paint.file);
    const wall = await load('walls', 'floor');
    // the taller option bar (chips, #198) can cover the room centre at 375 px: touch above it
    wall.y = Math.min(wall.y, await page.evaluate(() => document.querySelector('#context-bar')!.getBoundingClientRect().top) - 30);
    const target = () => page.evaluate(() => (window as any).studio.vp.controls.target.toArray());
    const before = await target();
    await send('touchStart', { x: wall.x, y: wall.y, id: 0 });
    await send('touchMove', { x: wall.x + 45, y: wall.y, id: 0 });
    await send('touchEnd');
    assert.notDeepEqual(await target(), before);
    assert.equal(await file(), wall.file);
    assert.deepEqual(errors, []);
    console.log('Touch tools passed at', width);
  } finally { await page.close(); }
}

// B07: a second finger cancels the draft (a move in progress) before the camera pinches.
async function touch(browser: import('playwright-core').Browser, errors: string[]): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(server.url + '?example=workshop&view=plan&tool=move');
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    const look = () => page.evaluate(() => {
      const { ed, vp } = (window as any).studio;
      return { file: ed.doc.toString(), zoom: vp.camera.zoom, enabled: vp.controls.enabled,
        position: vp.objectsWhere((o: any) => o.uid === 'cabinet').map((o: any) => o.position.toArray()) };
    });
    const [x, y] = await page.evaluate(() => {
      const { vp } = (window as any).studio;
      const r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([3, 2, 0]);
      return [u + r.left, v + r.top];
    });
    const initial = await look();
    await page.touchscreen.tap(x, y);      // by touch a drag moves only what is selected; else it pans (#360)
    const cdp = await context.newCDPSession(page);
    const t = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: { x: number; y: number; id: number }[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    await t('touchStart', [{ x, y, id: 0 }]);
    for (let i = 1; i <= 4; i++) await t('touchMove', [{ x: x + 15 * i, y, id: 0 }]);
    const moving = await look();
    assert.notDeepEqual(moving.position, initial.position, 'touch drag previews');
    await t('touchStart', [{ x: x + 60, y, id: 0 }, { x: x + 160, y, id: 1 }]);
    const pinched = await look();
    assert.deepEqual(pinched.position, initial.position, 'second finger restores');
    assert(pinched.enabled);
    for (let i = 1; i <= 5; i++) await t('touchMove', [{ x: x + 60 - 20 * i, y, id: 0 }, { x: x + 160 + 20 * i, y, id: 1 }]);
    await t('touchEnd', []);
    const after = await look();
    assert.equal(after.file, initial.file);
    assert.deepEqual(after.position, initial.position);
    assert.notEqual(after.zoom, initial.zoom, 'pinch zooms');
    assert.deepEqual(errors, []);
    console.log('Touch interactions passed');
  } finally { await context.close(); }
}

// Q01: the recovery exercise. A cancelled Save As, a write that finishes after newer edits, pointer
// loss mid-drag, a failed build and a failed build worker: no lost change, no unintended edit, no
// stale selection and no false clean state.
async function recovery(browser: import('playwright-core').Browser, errors: string[]): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(server.url + '?example=workshop&view=plan&tool=move');
    const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready);
    await ready();
    const look = () => page.evaluate(() => {
      const { ed, vp } = (window as any).studio, w = window as any;
      return { file: ed.doc.toString(), dirty: ed.dirty, label: document.querySelector('#file')!.textContent,
        title: document.title, error: ed.error, uid: ed.selection?.uid ?? null, disk: w.disk.text, engine: ed.engine,
        position: vp.objectsWhere((o: any) => o.uid === 'cabinet').map((o: any) => o.position.toArray()) };
    });
    const pt = async (x: number, y: number) => page.evaluate(([x, y]) => {
      const { vp } = (window as any).studio;
      const r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, 0]);
      return { x: u + r.left, y: v + r.top };
    }, [x, y]);
    const drag = async (from: [number, number], to: [number, number], wait = true) => {
      const a = await pt(...from), b = await pt(...to);
      if ((await look()).uid !== 'cabinet') await page.mouse.click(a.x, a.y);   // a drag moves what is selected (#483)
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps: 4 });
      await page.mouse.up();
      if (wait) await ready();
    };
    // A file the page can write to, whose picker can be cancelled and whose write can be held.
    await page.evaluate(() => {
      const w = window as any;
      w.disk = { text: null, cancel: true, hold: null };
      const handle: any = {
        name: 'saved.yaml', kind: 'file',
        isSameEntry: async (h: unknown) => h === handle,
        getFile: async () => new Blob([w.disk.text ?? '']),
        createWritable: async () => {
          let buffer = '';
          return { write: async (t: string) => { buffer = t; }, close: async () => { if (w.disk.hold) await w.disk.hold; w.disk.text = buffer; } };
        },
      };
      w.showSaveFilePicker = async () => {
        if (w.disk.cancel) throw new DOMException('The user aborted a request.', 'AbortError');
        return handle;
      };
    });
    const initial = await look();
    assert.equal(initial.dirty, false);
    await drag([3, 2], [4, 2]);
    const moved = await look();
    assert.notEqual(moved.file, initial.file);
    assert(moved.dirty && moved.label!.endsWith('•') && moved.title.startsWith('•'));
    // Pointer loss in the middle of a drag: nothing changes, the preview goes back.
    const c = await pt(4, 2), far = await pt(5, 3);
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(far.x, far.y, { steps: 3 });
    await page.evaluate(() => document.querySelector('canvas')!.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true })));
    await page.mouse.up();
    assert.equal((await look()).file, moved.file);
    assert.deepEqual((await look()).position, moved.position);
    // Cancelled Save As keeps the edits and the dirty state.
    await page.click('#file-button');
    await page.click('#save-as');
    await page.waitForTimeout(50);
    let now = await look();
    assert.equal(now.file, moved.file);
    assert(now.dirty && now.disk === null);
    // A write that finishes after a newer edit saves the snapshot only: still dirty.
    await page.evaluate(() => { const w = window as any; w.disk.cancel = false; w.disk.hold = new Promise(r => { w.release = r; }); });
    await page.click('#save');
    await drag([4, 2], [5, 2]);
    const newer = await look();
    await page.evaluate(() => (window as any).release());
    await page.waitForFunction(() => (window as any).disk.text !== null);
    await page.waitForFunction(() => !document.querySelector('#toast')!.classList.contains('hidden'));
    now = await look();
    assert.equal(now.disk, moved.file);
    assert.equal(now.file, newer.file);
    assert(now.dirty && now.label === 'saved.yaml •', now.label!);
    // Undo to exactly what was written: clean. Undo past it: dirty again. Redo: clean.
    await page.click('#undo');
    await ready();
    now = await look();
    assert(now.file === moved.file && !now.dirty && now.label === 'saved.yaml' && !now.title.startsWith('•'));
    await page.click('#undo');
    await ready();
    assert.equal((await look()).dirty, true);
    await page.click('#redo');
    await ready();
    assert.equal((await look()).dirty, false);
    // A failed build: the last good view stays but cannot be picked; undo repairs it.
    const cab = await pt(4, 2);
    await page.mouse.click(cab.x, cab.y);
    assert.equal((await look()).uid, 'cabinet');
    await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'walls', 0, 'to'], 'nowhere')));
    await page.waitForFunction(() => (window as any).studio.ed.error);
    const broken = await look();
    assert(broken.dirty);
    await page.keyboard.press('v');
    await page.mouse.click(cab.x + 200, cab.y + 100);
    assert.equal((await look()).uid, 'cabinet', 'clicks on the stale view are ignored');
    await page.keyboard.press('m');
    await drag([4, 2], [2, 1], false);
    assert.equal((await look()).file, broken.file, 'no edit by picking the stale view');
    await page.click('#undo');
    await ready();
    now = await look();
    assert(now.file === moved.file && !now.dirty && now.error === null);
    assert(now.uid === null || now.uid === 'cabinet');
    // The build worker dies while building: the edit is kept and the page builds it instead.
    await page.evaluate(() => {
      const { ed } = (window as any).studio;
      ed.edit((d: any) => d.set(['house'], 'After worker failure'));
      ed.builder.stopWorker(new Error('simulated worker failure'));
    });
    await ready();
    now = await look();
    assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.house), 'After worker failure');
    assert(now.dirty && now.error === null);
    assert.equal(now.file.includes('# preserve'), true);
    await drag([4, 2], [3, 2]);
    assert.notEqual((await look()).file, now.file, 'edits continue after the worker failed');
    assert.deepEqual(errors, []);
    console.log('Recovery exercise passed');
  } finally { await context.close(); }
}


// P05/P06: plan picks come from the plan geometry: screen tolerance, an opening before its wall,
// a room through furniture, hidden layers never; paint and openings use the same picks.
async function planPicking(browser: import('playwright-core').Browser, errors: string[]): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', message => {
    if (message.type() === 'error' && message.text().includes('THREE.WebGLProgram')) errors.push(message.text());
  });
  try {
    await page.goto(server.url + '?example=workshop&view=plan');
    const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready);
    await ready();
    const pt = async (x: number, y: number) => page.evaluate(([x, y]) => {
      const { vp } = (window as any).studio;
      const r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, 0]);
      return { x: u + r.left, y: v + r.top };
    }, [x, y]);
    const click = async (x: number, y: number, dx = 0, dy = 0) => { const q = await pt(x, y); await page.mouse.click(q.x + dx, q.y + dy); };
    const sel = () => page.evaluate(() => { const s = (window as any).studio.ed.selection; return s ? { kind: s.kind, src: s.src ?? null, uid: s.uid ?? null, wall: s.wall ?? null } : null; });
    const file = () => page.evaluate(() => (window as any).studio.ed.doc.toString());
    const initial = await file();
    // 4 px inside the room from the south wall's face still picks the wall.
    const inner = await page.evaluate(() => 0.06 / (window as any).studio.vp.metresPerPixel());
    await click(3, 0, 0, -(inner + 4));
    assert.deepEqual(await sel(), { kind: 'wall', src: 'main.walls[0]', uid: null, wall: null });
    // further in it is the floor: a click passes it, a double click selects the room (#366)
    await click(3, 0, 0, -(inner + 20));
    assert.equal(await sel(), null);
    const floor = await pt(3, 0);
    await page.mouse.dblclick(floor.x, floor.y - (inner + 20));
    assert.equal((await sel())?.kind, 'room');
    await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'walls', 0, 'openings'], [{ type: 'door', offset: 1, width: 0.9 }])));
    await ready();
    await click(1.45, 0);
    assert.deepEqual(await sel(), { kind: 'opening', src: null, uid: null, wall: 'main.walls[0]' });
    await click(3, 2);
    assert.equal((await sel())?.uid, 'cabinet');
    await toggleLayers(page);
    await page.check('[data-active=rooms]');
    await click(3, 2);
    assert.equal((await sel())?.kind, 'room', 'a room through furniture');
    await page.check('[name=active-layer]:not([data-active])');
    await page.uncheck('[data-layer=walls]');
    await page.uncheck('[data-layer=openings]');
    const hidden = await pt(3, 0);
    await page.mouse.dblclick(hidden.x, hidden.y);
    await page.screenshot({ path: join(tmpdir(), 'plan-hidden.png') });
    assert.equal((await sel())?.kind, 'room', 'hidden walls are not picked ' + JSON.stringify(await page.evaluate(() => { const { vp, ed } = (window as any).studio; return [[...vp.hiddenLayers], vp.drafting, ed.ready, document.elementFromPoint(640, 600)?.tagName]; })));
    await page.keyboard.press('o');
    await click(3, 4);
    assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[2].openings), undefined, 'no opening in a hidden wall');
    await page.check('[data-layer=walls]');
    await page.check('[data-layer=openings]');
    await toggleLayers(page);
    await click(3, 4);
    assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[2].openings?.length), 1, 'opening added from the plan');
    await ready();
    await page.keyboard.press('p');
    await click(6, 2, -(inner + 3), 0);
    assert.deepEqual(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[1].finish), { w: '#c8d6e5' }, 'paint the inner face from the plan');
    await ready();
    // a door is itself, not the wall it is in (#997)
    await click(1.45, 0, 0, -2);
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[0].openings[0].door?.material === '#c8d6e5');
    assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[0].finish), undefined, 'the wall round a painted door is left');
    await ready();
    await click(4.5, 0, 0, -2);
    assert.deepEqual(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[0].finish), { n: '#c8d6e5' }, 'beside a door the part goes past it');
    await ready();
    await click(3, 2);
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture[0].material === '#c8d6e5');
    await page.screenshot({ path: join(tmpdir(), 'plan-picking.png') });
    for (let i = 0; i < 6; i++) { await page.click('#undo'); }
    await ready();
    assert.equal(await file(), initial);
    // P05/G06: the vector drawing and the grid/overlay camera agree at every zoom, and the wheel
    // zooms about the pointer.
    const frame = () => page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    for (const wheel of [0, -400, -400, 900, 900]) {
      const q = await pt(5, 3);
      await page.mouse.move(q.x, q.y);
      if (wheel) await page.mouse.wheel(0, wheel);
      await frame();
      const after = await pt(5, 3);
      assert(Math.hypot(after.x - q.x, after.y - q.y) < 1.5, 'zoom at the pointer ' + JSON.stringify([q, after]));
      const box = await page.evaluate(() => { const r = document.querySelector('#plan-paper .plan-walls')!.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; });
      const a = await pt(-0.06, 4.06), b = await pt(6.06, -0.06);
      for (const [u, v] of [[box[0], a.x], [box[1], a.y], [box[2], b.x], [box[3], b.y]]) assert(Math.abs(u - v) < 1.5, 'drawing and camera agree ' + JSON.stringify([box, a, b]));
    }
    // #684: the Furniture button ends Doors & windows: a click on the plan adds no door
    await page.click('[data-tool=openings]');
    assert.equal(await page.evaluate(() => document.querySelector('#tools [data-tool].on')?.getAttribute('data-tool')), 'openings');
    await page.click('[data-tool=furniture]');
    assert.equal(await page.evaluate(() => document.querySelector('#tools [data-tool].on')?.getAttribute('data-tool')), 'select', 'Furniture leaves Doors & windows');
    assert.equal(await page.locator('#tool-options').innerText().then(s => /Door|Window/.test(s)), false, 'the door options are gone');
    await click(3, 4);
    assert.equal(await file(), initial, 'a plan click after Furniture adds nothing');
    await page.keyboard.press('Escape');
    // A blank floor can be drawn on in the plan.
    await page.keyboard.press('PageUp');
    await page.keyboard.press('l');
    await click(1, 1);
    await click(4, 1);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.floors[1].walls.length), 1, 'a wall on a blank floor');
    await page.click('#undo');
    await ready();
    assert.equal(await file(), initial);
    assert.deepEqual(errors, []);
    console.log('Plan picking passed');
  } finally { await context.close(); }
}


// P07: the selected wall's dimensions, labels that never overlap, a scale bar, and a measure chain
// that changes nothing in the house.
async function planDims(browser: import('playwright-core').Browser, errors: string[]): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(server.url + '?example=workshop&view=plan');
    const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready);
    await ready();
    const frame = () => page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    const pt = async (x: number, y: number) => page.evaluate(([x, y]) => {
      const { vp } = (window as any).studio;
      const r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, 0]);
      return { x: u + r.left, y: v + r.top };
    }, [x, y]);
    const click = async (x: number, y: number) => { const q = await pt(x, y); await page.mouse.click(q.x, q.y); };
    const file = () => page.evaluate(() => (window as any).studio.ed.doc.toString());
    const dims = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.label.dim')].filter(e => e.style.visibility !== 'hidden').map(e => {
      const r = e.getBoundingClientRect();
      return { text: e.textContent!, box: [r.left, r.top, r.right, r.bottom] };
    }));
    const noOverlap = (list: { box: number[] }[]) => {
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const [a, b] = [list[i].box, list[j].box];
        assert(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1], 'labels overlap ' + JSON.stringify([list[i], list[j]]));
      }
    };
    const initial = await file();
    await click(6, 2);
    await frame();
    let shown = (await dims()).map(d => d.text);
    assert.deepEqual(shown.sort(), ['5.88 m', 'centre 4.00 m', 'clear 3.88 m'], JSON.stringify(shown));
    await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'walls', 1, 'openings'], [{ type: 'window', offset: 1, width: 1.2 }])));
    await ready();
    await frame();
    shown = (await dims()).map(d => d.text);
    for (const t of ['94 cm', '1.20 m', '1.74 m', 'clear 3.88 m', 'centre 4.00 m']) assert(shown.includes(t), t + ' in ' + JSON.stringify(shown));
    noOverlap(await dims());
    await page.screenshot({ path: join(tmpdir(), 'plan-dims.png') });
    const scale = () => page.evaluate(() => { const e = document.querySelector<HTMLElement>('.scale-bar')!; return { text: e.textContent, w: e.querySelector<HTMLElement>('.bar')!.offsetWidth, hidden: e.hidden }; });
    let bar = await scale();
    assert(!bar.hidden && bar.w > 40 && bar.w < 250 && /m$/.test(bar.text!), JSON.stringify(bar));
    const q = await pt(3, 2);
    await page.mouse.move(q.x, q.y);
    for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, 600); await frame(); }
    const small = await dims();
    noOverlap(small);
    assert(small.length < shown.length, 'some labels give way at a small scale');
    bar = await scale();
    assert(bar.w > 40 && bar.w < 250, JSON.stringify(bar));
    await page.screenshot({ path: join(tmpdir(), 'plan-dims-small.png') });
    await page.keyboard.press('f');
    await frame();
    const undo = await page.evaluate(() => (window as any).studio.ed.history.undoStack.length);
    await page.keyboard.press('t');
    for (const [x, y] of [[1, 1], [4, 1], [4, 3]]) await click(x, y);
    await page.keyboard.press('Enter');
    const measured = await page.evaluate(() => (window as any).studio.tools.measure.measured);
    assert.equal(measured.total, 5);
    assert.match(await page.locator('.label', { hasText: 'total' }).innerText(), /total 5\.000 m · 2 parts/);
    assert.equal(await page.evaluate(() => (window as any).studio.ed.history.undoStack.length), undo, 'measuring is not an edit');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => (window as any).studio.tools.measure.measured.points.length), 0);
    await page.click('#undo');
    await ready();
    assert.equal(await file(), initial);
    assert.deepEqual(errors, []);
    console.log('Plan dimensions passed');
  } finally { await context.close(); }
}


// G06: plan and orbit keep their own framing; floors far apart return to the same focus; fit
// floor and fit selection work in portrait and wide windows.
async function cameraState(browser: import('playwright-core').Browser, errors: string[]): Promise<void> {
  for (const [width, height] of [[600, 1000], [1800, 600]]) {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    try {
      await page.goto(server.url + '?example=workshop&view=plan');
      const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready);
      await ready();
      const frame = () => page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
      // The upper floor far above: 40 m.
      await page.evaluate(() => (window as any).studio.ed.edit((d: any) => { d.set(['floors', 1, 'z'], 40); d.set(['floors', 1, 'walls'], [{ from: [20, 20], to: [34, 20] }]); }));
      await ready();
      const cam = () => page.evaluate(() => { const { vp } = (window as any).studio; return [...vp.camera.position.toArray(), ...vp.controls.target.toArray(), vp.camera.zoom].map((v: number) => +v.toFixed(4)); });
      const onScreen = (pts: number[][]) => page.evaluate((pts) => {
        const { vp } = (window as any).studio;
        return pts.map(p => vp.toScreen(p)).map(([x, y]: number[]) => [x / vp.el.clientWidth, y / vp.el.clientHeight]);
      }, pts);
      const fits = async (pts: number[][], what: string, least = 0.4) => {
        const s = await onScreen(pts);
        for (const [u, v] of s) assert(u > -0.001 && u < 1.001 && v > -0.001 && v < 1.001, what + ' inside ' + JSON.stringify(s));
        const span = Math.max(Math.max(...s.map(p => p[0])) - Math.min(...s.map(p => p[0])), Math.max(...s.map(p => p[1])) - Math.min(...s.map(p => p[1])));
        assert(span > least, what + ' fills the view ' + span.toFixed(2));
      };
      const corners = [[0, 0, 0], [6, 0, 0], [6, 4, 0], [0, 4, 0]];
      for (const view of ['2', '3']) {
        await page.keyboard.press(view);
        await page.keyboard.press('f');
        await frame();
        await fits(view === '3' ? [...corners, ...corners.map(([x, y]) => [x, y, 1.2])] : corners, 'fit floor ' + view + ' ' + width);
      }
      // Fit selection: the east wall.
      await page.keyboard.press('2');
      await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'main.walls[1]' })); });
      await page.keyboard.press('Shift+F');
      await frame();
      await fits([[6, 0, 0], [6, 4, 0]], 'fit selection plan ' + width, 0.7);
      await page.keyboard.press('3');
      await page.keyboard.press('Shift+F');
      await frame();
      await fits([[6, 0, 0], [6, 4, 0], [6, 0, 2], [6, 4, 2]], 'fit selection 3D ' + width, 0.5);
      // Separate framing: zoom the plan, orbit the 3D view, each comes back.
      await page.keyboard.press('2');
      await page.mouse.move(width / 3, height / 2);
      await page.mouse.wheel(0, -300);
      await frame();
      const plan = await cam();
      await page.keyboard.press('3');
      await page.mouse.move(width / 4, height / 2);
      await page.mouse.down();
      await page.mouse.move(width / 4 + 80, height / 2 + 20, { steps: 4 });
      await page.mouse.up();
      const orbit = await cam();
      await page.keyboard.press('2');
      assert.deepEqual(await cam(), plan, 'plan framing kept');
      await page.keyboard.press('3');
      assert.deepEqual(await cam(), orbit, 'orbit framing kept');
      // Up 40 m and back: the same focus, in both views.
      for (const view of ['3', '2']) {
        await page.keyboard.press(view);
        const before = await cam();
        await page.keyboard.press('PageUp');
        const up = await cam();
        assert(Math.abs(up[4] - before[4] - 40) < 1e-3, 'focus rises with the floor ' + JSON.stringify([before, up]));
        await page.keyboard.press(view === '3' ? '2' : '3');
        await page.keyboard.press(view);
        await page.keyboard.press('PageDown');
        assert.deepEqual(await cam(), before, 'same focus after the round trip ' + view);
      }
      assert.deepEqual(errors, []);
    } catch (e) {
      await page.screenshot({ path: join(tmpdir(), `camera-${width}.png`) });
      throw e;
    } finally { await context.close(); }
  }
  console.log('Camera state passed');
}


// Tasks #7/#18: looking at a floor with its context, the floors below show their walls whole.
async function lowerFloors(browser: import('playwright-core').Browser, errors: string[]): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(server.url + '?example=workshop&view=floor');
    await page.waitForFunction(() => (window as any).studio.ed.ready);
    const upper = () => page.evaluate(() => {
      const { vp } = (window as any).studio;
      const shown = (o: any) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
      const parts = vp.objectsWhere((x: any) => x.upper && !x.ceiling && x.floor === undefined);
      const main = parts.filter((o: any) => { for (let p = o; p; p = p.parent) if (p.userData.floor !== undefined) return p.userData.floor === 'main'; return false; });
      return { all: main.length, shown: main.filter(shown).length };
    });
    const own = await upper();
    assert(own.all > 0 && own.shown === 0, 'the floor looked at is cut ' + JSON.stringify(own));
    await page.keyboard.press('PageUp');                         // the surroundings are on by default
    const below = await upper();
    assert.equal(below.shown, below.all, 'the floor below is whole');
    assert.deepEqual(errors, []);
    console.log('Lower floors passed');
  } finally { await context.close(); }
}

// #23 and docs/ui-menus.md: held camera keys pan without editing; typing never moves the camera;
// the letters L, I, 1, C, ? and the arrows that nudge in the Move tool.
async function menuKeys(browser: import('playwright-core').Browser, errors: string[]): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(server.url + '?example=workshop&view=plan');
    const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready);
    await ready();
    const look = () => page.evaluate(() => { const { ed, vp } = (window as any).studio;
      return { file: ed.doc.toString(), target: vp.controls.target.toArray().map((v: number) => +v.toFixed(3)), mode: vp.mode, tool: document.querySelector('#tools .on')?.getAttribute('data-tool') }; });
    const before = await look();
    await page.keyboard.down('d');
    await page.waitForTimeout(300);
    await page.keyboard.up('d');
    const after = await look();
    assert(after.target[0] > before.target[0] + 0.05, 'D pans east ' + JSON.stringify([before.target, after.target]));
    assert.equal(after.file, before.file, 'panning never edits');
    // Typing in a field: no camera move, no tool change.
    await page.keyboard.press('i');
    assert.equal(await page.evaluate(() => document.activeElement?.closest('#properties') !== null), true, 'I focuses the furniture search');
    await page.keyboard.type('wasdl');
    await page.waitForTimeout(100);
    const typed = await look();
    assert.deepEqual(typed.target, after.target, 'typing does not pan');
    assert.equal(typed.tool, 'select');
    await page.keyboard.press('Escape');
    await page.locator('#properties .catalogue input').blur();
    await page.keyboard.press('l');
    assert.equal((await look()).tool, 'walls', 'L is Walls');
    await page.keyboard.press('Escape');
    await page.keyboard.press('v');
    await page.keyboard.press('1');
    assert.equal(await page.evaluate(() => (window as any).studio.vp.site), true, '1 is the Site level');
    await page.locator('#floors button:not([data-site])').last().click();   // back to the main floor
    assert.equal(await page.evaluate(() => (window as any).studio.vp.site), false);
    await page.keyboard.press('2');
    await page.keyboard.press('?');
    assert(await page.locator('#help').isVisible(), '? opens the sheet');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#help').count(), 0, 'Esc closes it');
    // Arrows nudge the selected item in the Move tool by one snap step (5 cm).
    await page.keyboard.press('m');
    await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'cabinet' })); });
    const at0 = await page.evaluate(() => (window as any).studio.ed.doc.findItem('cabinet').item.at);
    const cam0 = (await look()).target;
    await page.keyboard.press('ArrowRight');
    await ready();
    const at1 = await page.evaluate(() => (window as any).studio.ed.doc.findItem('cabinet').item.at);
    assert.deepEqual(at1, [Math.round((at0[0] + 0.05) * 1000) / 1000, at0[1]], 'nudged ' + JSON.stringify([at0, at1]));
    assert.deepEqual((await look()).target, cam0, 'a nudge does not pan');
    // #19: the Furniture tab shows picture cards; dragging one onto the view places it there.
    await page.keyboard.press('v');
    await page.click('#panel-tabs [data-tab=furniture]');
    const src = await page.getAttribute('[data-place="sofa"] img', 'src');
    assert(src?.startsWith('library/thumbs/sofa.webp'), 'sofa picture ' + src);
    // the card's webp may still be decoding under load: wait for its load event (or settle on a broken one) instead of reading .complete once
    await page.waitForFunction(() => { const i = document.querySelector('[data-place="sofa"] img') as HTMLImageElement; return i.complete; });
    assert(await page.evaluate(() => { const i = document.querySelector('[data-place="sofa"] img') as HTMLImageElement; return i.complete && i.naturalWidth > 0; }), 'picture loads');
    const count = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture.length);
    const n0 = await count();
    const drop = await page.evaluate(() => { const { vp } = (window as any).studio; const [u, v] = vp.toScreen([1.5, 2, 0]); return { x: u, y: v }; });
    await page.dragAndDrop('[data-place="chair"]', '#viewport canvas', { targetPosition: drop });
    await ready();
    assert.equal(await count(), n0 + 1, 'dropped a chair');
    const chair = await page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture.at(-1));
    assert.equal(chair.type, 'chair');
    assert(Math.hypot(chair.at[0] - 1.5, chair.at[1] - 2) < 0.4, 'where it was dropped ' + JSON.stringify(chair.at));
    assert.deepEqual(errors, []);
    await page.evaluate(() => { const {ed} = (window as any).studio; ed.select(ed.selectionFrom({uid:'cabinet'})); });
    assert.match(await page.locator('.model-size').innerText(), /Model extents/);
    await page.click('.element-info summary');
    await page.fill('[aria-label="Property"]', 'Maker');
    await page.fill('[aria-label="Value"]', 'Example');
    await page.click('[title="Add property"]');
    await ready();
    assert.equal(await page.inputValue('[aria-label="Maker"]'), 'Example');
    await page.fill('[aria-label="Link name"]','Manual');
    await page.fill('[aria-label="https://…"]','https://example.org/');
    await page.click('[title="Add link"]');
    await ready();
    assert.equal(await page.locator('.element-info a').getAttribute('href'), 'https://example.org/');
    await page.click('#tools [data-tool=walls]');
    await page.click('#tool-options .seg button[data-value=outer]');
    assert.equal(await page.inputValue('#wall-type'), 'outer');
    await page.evaluate(() => {
      const {ed} = (window as any).studio;
      ed.edit((doc:any) => doc.set(['floors',0,'walls',0,'outer'],true));
      ed.select(ed.selectionFrom({src:'main.walls[0]'}));
    });
    await ready();
    assert.equal(await page.locator('.f input[placeholder="Wall"]').count(), 1);
    assert.deepEqual(await page.locator('.f input[type=color]').evaluateAll(els => els.map(el => (el as HTMLInputElement).value)), ['#f1ede6','#e6e2da','#5b6066']);      // the façade, the inside and the plinth (#999)
    assert(await page.locator('input[placeholder="next floor"]').evaluate(el => el.clientWidth >= 90));
    assert.deepEqual(errors, []);
    console.log('Menu keys and element inspector passed');
  } finally { await context.close(); }
}

const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  for (const width of [375, 1280]) await touchTools(browser, width);
  for (const scale of [1, 2]) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: scale });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    // Failed loads are reported with their path by the response listener below.
    page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
    page.on('response', r => {
      const path = new URL(r.url()).pathname;
      if (r.status() >= 400) errors.push(r.status() + ' ' + path);
    });
    try {
      await page.goto(server.url + '?example=workshop&view=plan&tool=move');
      await page.waitForFunction(() => (window as any).studio?.ed.ready || (window as any).studio?.ed.error);
      const frame = () => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await frame();
      const point = (x: number, y: number) => page.evaluate(([x,y]) => {
        const { vp } = (window as any).studio;
        const rect = vp.el.getBoundingClientRect();
        const [u,v] = vp.toScreen([x,y,0]);
        return { x: u + rect.left, y: v + rect.top };
      }, [x,y]);
      const state = () => page.evaluate(() => {
        const { ed, vp, tools } = (window as any).studio;
        return { file: ed.doc.toString(), error: ed.error, uid: ed.selection?.uid ?? null,
          position: vp.objectsWhere((o: any) => o.uid === 'cabinet').map((o: any) => o.position.toArray()),
          chain: tools.walls.chain.length, enabled: vp.controls.enabled, undo: ed.history.undoStack.length,
          overlays: [...ed.overlay.layers.keys(), ...ed.overlay.labels.keys()].filter((k: string) => k.startsWith('tool')) };
      });
      const canvasCall = (js: string) => page.evaluate(js);
      // inside the 0.12 m walls (#712): 5.88 x 3.88 of the 6 x 4 outline
      assert.match(await page.locator('.room-tag').innerText(), /22\.81 m²/);
      await page.locator('.room-list[aria-label=Rooms] button').first().click();
      assert.match(await page.locator('.room-details').innerText(), /22\.81 m²/);
      await page.keyboard.press('Escape');
      const initial = await state();
      assert.equal(initial.error, null);
      assert(initial.position.length > 0);
      if (scale === 2) {
        await page.mouse.move(480, 400);
        await page.mouse.wheel(0, -180);
        await frame();
      }
      const p = await point(3, 2);
      await page.mouse.click(p.x, p.y);
      assert.equal((await state()).uid, 'cabinet');
      for (const action of ['tiny', 'escape', 'blur', 'return']) {
        await page.mouse.move(p.x, p.y);
        await page.mouse.down();
        await page.mouse.move(p.x + (action === 'tiny' ? 4 : 60), p.y);
        if (action === 'escape') await page.keyboard.press('Escape');
        if (action === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')));
        if (action === 'return') await page.mouse.move(p.x, p.y);
        await page.mouse.up();
        const after = await state();
        assert.equal(after.file, initial.file, action);
        assert.deepEqual(after.position, initial.position, action);
        assert(after.enabled);
      }
      // B05: tool change and lost capture mid-drag release the gesture: no edit, preview restored.
      for (const action of ['tool', 'capture']) {
        await page.mouse.move(p.x, p.y);
        await page.mouse.down();
        await page.mouse.move(p.x + 60, p.y);
        if (action === 'tool') await page.keyboard.press('v');
        else await canvasCall(`document.querySelector('canvas').releasePointerCapture(1)`);
        await page.mouse.move(p.x + 80, p.y);
        await page.mouse.up();
        const after = await state();
        assert.equal(after.file, initial.file, action);
        assert.deepEqual(after.position, initial.position, action);
        assert(after.enabled, action);
        assert.deepEqual(after.overlays, [], action);
        await page.keyboard.press('m');
      }
      // B06: a rejected edit restores the preview; a release at a new place commits once, exactly there.
      await page.evaluate(() => { const { ed } = (window as any).studio; ed._edit = ed.edit; ed.edit = () => false; });
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
      await page.mouse.move(p.x + 60, p.y, { steps: 3 });
      await page.mouse.up();
      await page.evaluate(() => { const { ed } = (window as any).studio; ed.edit = ed._edit; delete ed._edit; });
      assert.deepEqual((await state()).position, initial.position, 'rejected');
      const dest = await point(4, 2);
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
      await page.mouse.move((p.x + dest.x) / 2, p.y, { steps: 3 });
      await page.mouse.move(dest.x, dest.y, { steps: 2 });
      await page.mouse.up();
      const dropped = await state();
      assert.equal(dropped.undo, initial.undo + 1);
      assert.deepEqual(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture[0].at), [4, 2]);
      await page.click('#undo');
      await page.waitForFunction(() => (window as any).studio.ed.ready);
      assert.equal((await state()).file, initial.file);
      await page.mouse.click(p.x, p.y);
      await page.fill('#elevation-top', '1.2');
      await page.keyboard.press('Enter');
      assert.equal(await page.inputValue('#elevation-base'), '0.4');
      await page.click('#undo');
      await page.waitForFunction(() => (window as any).studio.ed.ready);
      assert.equal((await state()).file, initial.file);
      await page.keyboard.press('PageUp');
      await page.keyboard.press('Delete');
      assert.equal((await state()).file, initial.file);
      assert.equal((await state()).uid, null);
      await page.keyboard.press('PageDown');
      await page.keyboard.press('l');
      const corner = await point(0, 0);
      await page.mouse.move(corner.x, corner.y);
      await page.mouse.down();
      await page.evaluate(() => document.querySelector('canvas')!.dispatchEvent(new PointerEvent('pointercancel', {pointerId: 1, bubbles: true})));
      await page.mouse.up();
      assert.equal((await state()).chain, 0);
      // B05: Escape on a grabbed wall end releases it; the next click starts a chain, it does not add a wall.
      await page.mouse.move(corner.x, corner.y);
      await page.mouse.down();
      await page.mouse.move(corner.x + 60, corner.y + 30, { steps: 3 });
      await page.keyboard.press('Escape');
      await page.mouse.up();
      assert.equal((await state()).file, initial.file);
      assert.deepEqual((await state()).overlays.filter((k: string) => k !== 'tool-snap'), []);
      const a1 = await point(1, 1), a2 = await point(2, 1), a3 = await point(2, 2);
      await page.mouse.click(a1.x, a1.y);
      assert.equal((await state()).chain, 1);
      assert.equal((await state()).file, initial.file);
      // B07: Space-drag and middle drag pan and never draw.
      const camera = () => page.evaluate(() => (window as any).studio.vp.camera.position.toArray().join());
      let before = await camera();
      await page.keyboard.down('Space');
      await page.mouse.move(a2.x, a2.y);
      await page.mouse.down();
      await page.mouse.move(a2.x + 50, a2.y + 20, { steps: 3 });
      await page.mouse.up();
      await page.keyboard.up('Space');
      assert.notEqual(await camera(), before, 'space pans');
      assert.equal((await state()).file, initial.file);
      assert.equal((await state()).chain, 1);
      before = await camera();
      const m = await point(2, 1);
      await page.mouse.move(m.x, m.y);
      await page.mouse.down({ button: 'middle' });
      await page.mouse.move(m.x - 50, m.y - 20, { steps: 3 });
      await page.mouse.up({ button: 'middle' });
      assert.notEqual(await camera(), before, 'middle pans');
      assert.equal((await state()).file, initial.file);
      // In 3D, Space-drag over a wall pans instead of grabbing the wall.
      await page.keyboard.press('Escape');
      await page.keyboard.press('3');
      await frame();
      const side = await point(3, 0);
      before = await camera();
      await page.keyboard.down('Space');
      await page.mouse.move(side.x, side.y);
      await page.mouse.down();
      await page.mouse.move(side.x + 40, side.y + 40, { steps: 3 });
      await page.mouse.up();
      await page.keyboard.up('Space');
      assert.notEqual(await camera(), before, 'space pans in 3D');
      assert.equal((await state()).file, initial.file);
      await page.keyboard.press('2');
      await frame();
      await page.mouse.click(a1.x, a1.y);
      assert.equal((await state()).chain, 1);
      // A double click after a drag does not end the chain; a real double click ends it once.
      await canvasCall(`document.querySelector('canvas').dispatchEvent(new MouseEvent('dblclick', {bubbles: true}))`);
      assert.equal((await state()).chain, 1);
      const b2 = await point(2, 1), b3 = await point(2, 2);
      await page.mouse.click(b2.x, b2.y);
      await page.mouse.dblclick(b3.x, b3.y);
      const chained = await page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls.length);
      assert.equal(chained, 6);
      assert.equal((await state()).chain, 0);
      assert.equal((await state()).undo, initial.undo + 2);
      await page.keyboard.press('Enter');
      assert.equal((await state()).undo, initial.undo + 2);
      await page.click('#undo');
      await page.click('#undo');
      await page.waitForFunction(() => (window as any).studio.ed.ready);
      assert.equal((await state()).file, initial.file);
      void a3;
      // B08: switching floors mid-draft drops the draft and its overlays.
      await page.mouse.click(a1.x, a1.y);
      await page.mouse.move(a2.x, a2.y);
      assert.equal((await state()).chain, 1);
      await page.keyboard.press('PageUp');
      assert.equal((await state()).chain, 0);
      assert.deepEqual((await state()).overlays, []);
      // Paint and R on the upper floor never reach the floor below.
      await page.keyboard.press('p');
      const wall = await point(6, 2), item = await point(3, 2);
      await page.mouse.click(wall.x, wall.y);
      await page.mouse.click(item.x, item.y);
      await page.keyboard.press('r');
      assert.equal((await state()).file, initial.file);
      assert.equal(await page.locator('#delete').isDisabled(), true);
      await page.keyboard.press('PageDown');
      await page.keyboard.press('l');
      await page.keyboard.press('g');
      await page.selectOption('#room-mode', 'outline');
      for (const [x,y] of [[1,1],[2,2],[1,2],[2,1]]) {
        const q = await point(x,y);
        await page.mouse.click(q.x,q.y);
      }
      await page.keyboard.press('Enter');
      assert.equal((await state()).file, initial.file);
      await page.keyboard.press('Backspace');
      await page.keyboard.press('Enter');
      assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].rooms.length), 2);
      await page.click('#undo');
      assert.equal((await state()).file, initial.file);
      await page.click('#panel-tabs [data-tab=furniture]');
      await page.click('[data-place="sofa"]');
      await page.keyboard.press('Escape');
      assert.equal((await state()).file, initial.file);
      await page.click('[data-place="sofa"]');
      await page.keyboard.press('r');
      await frame();
      const target = await point(1.5, 2);
      await page.mouse.click(target.x, target.y);
      const placed = await page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture.at(-1));
      assert.equal(placed.type, 'sofa');
      assert.equal(placed.rot, 90);
      assert.deepEqual(placed.at, [1.5, 2]);
      await page.click('#undo');
      assert.equal((await state()).file, initial.file);
      await page.waitForFunction(() => (window as any).studio.ed.ready);
      await page.click('[data-tool=select]');
      // #plan-items is the Furniture row of the Show menu (#22).
      const furniture = async () => { await toggleLayers(page); await page.click('#plan-items'); await toggleLayers(page); };
      await furniture();
      await frame();
      const centre = await point(3, 2);
      await page.mouse.dblclick(centre.x, centre.y);      // the floor takes a double click (#366)
      assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.kind), 'room');
      await furniture();
      await page.mouse.click(centre.x, centre.y);
      assert.equal((await state()).uid, 'cabinet');
      await pressInShow(page, '#drawing');
      await frame();
      assert.equal(await page.locator('#plan-paper').isVisible(), false);
      if (scale === 1) {
        await page.evaluate(async () => {
          const { ed } = (window as any).studio;
          const original = ed.doc.toString(), source = ed.source;
          for (const name of ['First draft','Second draft']) {
            ed.load(original, source);
            ed.edit((d: any) => d.set(['house'], name));
          }
          await ed.drafts.flush();
        });
        const recovery = await page.context().newPage();
        await recovery.goto(server.url.href);
        const list = recovery.locator('#restore .draft-list');
        await list.waitFor({timeout: 5000});
        assert.equal(await list.locator('li').count(), 2);
        await list.locator('[data-act=restore]').first().click();
        await recovery.waitForFunction(() => (window as any).studio.ed.raw?.house);
        const restored = await recovery.evaluate(() => (window as any).studio.ed.raw.house);
        assert(['First draft','Second draft'].includes(restored));
        await recovery.close();
      }
      assert.deepEqual(errors, []);
      console.log('Editor interactions passed at DPR', scale);
      if (scale === 1) { await touch(browser, errors); await recovery(browser, errors); await planPicking(browser, errors); await planDims(browser, errors); await cameraState(browser, errors); await lowerFloors(browser, errors); await menuKeys(browser, errors); await deviceEditing(browser, server.url); }
    } catch (e) {
      const path = join(tmpdir(), 'editor-failure-' + process.pid + '.png');
      await page.screenshot({path});
      console.error(path, errors);
      throw e;
    } finally { await context.close(); }
  }
} finally {
  await browser.close();
  server.stop(true);
}

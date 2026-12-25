// #207: the shared property controls and the themes: inline errors that commit nothing, a searchable material
// menu from the keyboard, the focus kept across panel re-renders, the option bar's number field, and the
// Settings theme choice (kept across a reload, following the system otherwise).
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.SHOT_DIR;
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=floor');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  await ready();
  const raw = () => page.evaluate(() => (window as any).studio.ed.raw);
  const yaml = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const focused = () => page.evaluate(() => document.activeElement?.id ?? '');
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.load(ed.doc.toString().replace('site: {ground: false}', '# keep me\nsite: {ground: false}'), ed.source); });
  await ready();
  await page.click('#panel-tabs [data-tab=house]');
  await page.click('[data-house-more=site] > summary');   // folded until opened, and open through the edits (#416)
  await page.click('[data-house-more=place] > summary');

  // an unreadable value shows beside the field and changes nothing
  const before = await yaml();
  const grade = page.locator('#hs-site-grade');
  await grade.fill('high');
  await grade.blur();
  assert.equal(await grade.getAttribute('aria-invalid'), 'true');
  const message = page.locator(`#${await grade.getAttribute('aria-describedby')}`);
  assert.equal(await message.getAttribute('role'), 'alert');
  assert.match((await message.textContent())!, /has no digits/);
  assert.equal(await yaml(), before);
  // Escape puts the file's value back
  await grade.focus();
  await grade.fill('x');
  await page.keyboard.press('Escape');
  await grade.fill('');
  assert.equal(await grade.getAttribute('aria-invalid'), null);
  // a value out of range shows its reason the same way (a map position ends at 85°, #406)
  const lat = page.locator('#hs-site-latitude');
  await lat.fill('120');
  await lat.blur();
  assert.equal(await lat.getAttribute('aria-invalid'), 'true');
  assert.match((await page.locator(`#${await lat.getAttribute('aria-describedby')}`).textContent())!, /At most 85°/);
  assert.equal(await yaml(), before);

  // Tab commits, the panel rebuilds, and the focus is on the next field
  await grade.fill('-80 cm');
  await page.keyboard.press('Tab');
  await ready();
  assert.equal((await raw()).site.grade, -0.8);
  await page.waitForFunction(() => document.activeElement?.id === 'hs-site-plot-x0');
  assert.match(await yaml(), /# keep me/, 'comments stay');
  // a re-render from elsewhere keeps the focus too
  await page.locator('#hs-site-longitude').focus();
  await page.evaluate(() => (window as any).studio.ed.undo());
  await ready();
  assert.equal(await focused(), 'hs-site-longitude');
  assert.equal((await raw()).site.grade, undefined);

  // the material menu: type to filter, arrows, Enter, Escape
  await page.click('[data-add-layer]');
  await ready();
  const mat = page.locator('#bu-0-material');
  assert.equal(await mat.getAttribute('role'), 'combobox');
  await mat.focus();
  assert.equal(await mat.getAttribute('aria-expanded'), 'false');
  await page.keyboard.press('ArrowDown');
  assert.equal(await mat.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await mat.getAttribute('aria-expanded'), 'false');
  assert.equal(await focused(), 'bu-0-material', 'Escape closes the list only');
  await mat.fill('oak');
  const options = page.locator('#bu-0-material-list [role=option]');
  const names = await options.allTextContents();
  assert(names.length > 0 && names.every(n => n.includes('oak')), names.join());
  await page.keyboard.press('ArrowDown');
  const id = await mat.getAttribute('aria-activedescendant');
  const chosen = await page.locator(`#${id}`).getAttribute('data-value');
  if (shots) await page.screenshot({ path: join(shots, 'menu-light.png') });
  await page.keyboard.press('Enter');
  await ready();
  assert.equal((await raw()).floors[0].buildup[0].material, chosen);
  assert.equal(await focused(), 'bu-0-material', 'the menu keeps the focus after picking');
  await mat.fill('unobtainium');
  await mat.blur();
  assert.equal(await mat.getAttribute('aria-invalid'), 'true');
  assert.equal((await raw()).floors[0].buildup[0].material, chosen);

  // the option bar: a too small width is named and not handed to the tool
  await page.click('#tools [data-tool=walls]');
  const width = page.locator('#wall-t');
  await width.fill('0.25');
  await width.fill('0.001');
  await width.blur();
  assert.equal(await width.getAttribute('aria-invalid'), 'true');
  assert.match((await page.locator('#wall-t-l [role=alert]').textContent())!, /At least 0\.01 m/);
  await width.fill('0.2');
  assert.equal(await width.getAttribute('aria-invalid'), null);
  if (shots) await page.screenshot({ path: join(shots, 'optionbar-light.png') });
  await page.click('#tools [data-tool=select]');

  // #356: every material field lists all materials, not only the one it shows; the house's own come first
  await page.evaluate(() => {
    const { ed } = (window as any).studio;
    const site = 'site:\n  ground: false\n  features:\n    - {id: patio, type: paving, points: [[0, -5], [3, -5], [3, -2], [0, -2]], material: slabs}\n  ramps:\n    - {name: Ramp, points: [[5, -5], [9, -5]], levels: [0, -0.5], width: 2, material: concrete}';
    ed.load(ed.doc.toString().replace(/# keep me\nsite: \{ground: false\}/, `materials:\n  my_blue: {name: My blue, color: "#2244cc"}\n${site}`), ed.source);
  });
  await ready();
  await page.click('#panel-tabs [data-tab=properties]');
  const material = (label: string) => page.locator('#properties .f', { has: page.locator('label', { hasText: new RegExp(`^${label}$`) }) }).locator('input[role=combobox]');
  const listed = (input: ReturnType<typeof material>) => input.evaluate((el) => [...document.getElementById(el.getAttribute('aria-controls')!)!.querySelectorAll<HTMLElement>('[role=option]')]
    .map((li) => ({ value: li.dataset.value!, current: li.classList.contains('current'), swatch: !!li.querySelector('.swatch') })));
  const pickIn = async (ref: Record<string, string>, label: string, was: string, value: () => Promise<string | undefined>) => {
    await page.evaluate((ref) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom(ref)); }, ref);
    // a ramp has no sections of its own: its material is among the file keys
    const input = ref.src === 'site.ramps[0]' ? page.locator('#properties .adv input[role=combobox]') : material(label);
    await input.click();
    const all = await listed(input);
    assert.ok(all.length > 20, `${label}: the whole library, not only "${was}" (${all.length})`);
    assert.equal(all[0]!.value, 'my_blue', 'the house\'s own material first');
    assert.ok(all.every((o) => o.swatch), 'each with its swatch');
    if (was) assert.deepEqual(all.filter((o) => o.current).map((o) => o.value), [was], 'the current one is marked');
    if (shots && label === 'Inside') await page.screenshot({ path: join(shots, 'material-menu.png') });
    // typing replaces the text shown and filters
    await page.keyboard.type('brick');
    assert.ok((await listed(input)).every((o) => o.value.includes('brick')));
    await page.keyboard.press('Enter');
    await ready();
    assert.equal(await value(), 'brick');
    assert.equal(await input.inputValue(), 'Brick', 'the field shows the name, the file has the key (#417)');
    // and it can be changed again, then a plain colour typed
    await input.click();
    await input.locator('xpath=..').locator('[data-value=my_blue]').click();
    await ready();
    assert.equal(await value(), 'my_blue');
    await input.click();
    await page.keyboard.type('#336699');
    await page.keyboard.press('Enter');
    await ready();
    assert.equal(await value(), '#336699');
  };
  await pickIn({ src: 'main.walls[0]' }, 'Inside', '', async () => (await raw()).floors[0].walls[0].material);
  await pickIn({ uid: 'patio' }, 'Material', 'slabs', async () => (await raw()).site.features[0].material);
  // #399: the Pattern control is there only for a material that takes a laying pattern; the saved pattern stays
  const patioLook = async (material: string) => {
    await page.evaluate((m) => { (window as any).studio.ed.edit((d: any) => { d.set(['site', 'features', 0, 'pattern'], 'herringbone'); d.set(['site', 'features', 0, 'material'], m); }); }, material);
    await ready();
    return page.locator('#properties .f', { has: page.locator('span', { hasText: /^Pattern$/ }) }).count();
  };
  assert.equal(await patioLook('asphalt'), 0, 'no Pattern for asphalt');
  assert.equal((await raw()).site.features[0].pattern, 'herringbone', 'the pattern is kept');
  assert.equal(await patioLook('pavers'), 1, 'Pattern for pavers');
  await pickIn({ src: 'site.ramps[0]' }, 'Material', 'concrete', async () => (await raw()).site.ramps[0].material);
  // the option bar's and Paint's fields too
  for (const [tool, id] of [['rooms', '#room-floor'], ['paint', '#paint-mat']] as const) {
    await page.click(`#tools [data-tool=${tool}]`);
    await page.click(id);
    assert.ok(await page.locator(`${id}-list [role=option]`).count() > 20, `${tool}: every material`);
    assert.ok(await page.locator(`${id}-list`).evaluate((l) => { const r = l.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.height > 80 && l.contains(document.elementFromPoint(r.left + 20, r.top + 20)); }), `${tool}: the whole list is on screen`);
    if (shots) await page.screenshot({ path: join(shots, `material-${tool}.png`) });
    await page.keyboard.type('brick');
    await page.keyboard.press('Enter');
    assert.equal(await page.inputValue(id), 'Brick', 'the name, not the key (#417)');
  }
  await page.click('#tools [data-tool=select]');
  await page.click('#panel-tabs [data-tab=house]');

  // the theme: follows the system, or the choice, kept across a reload
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  const panelColour = () => page.evaluate(() => getComputedStyle(document.querySelector('#panel')!).backgroundColor);
  assert.equal(await theme(), 'light');
  const light = await panelColour();
  if (shots) await page.screenshot({ path: join(shots, 'theme-light.png') });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  assert.notEqual(await panelColour(), light);
  await page.click('#settings-button');
  await page.selectOption('#theme-choice', 'light');
  assert.equal(await theme(), 'light');
  assert.equal(await panelColour(), light);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.selectOption('#theme-choice', 'dark');
  assert.equal(await theme(), 'dark');
  if (shots) await page.screenshot({ path: join(shots, 'settings-dark.png') });
  await page.reload();
  await ready();
  assert.equal(await theme(), 'dark');
  assert.equal(await page.inputValue('#theme-choice'), 'dark');
  await page.click('#panel-tabs [data-tab=house]');
  if (shots) await page.screenshot({ path: join(shots, 'theme-dark.png') });
  await page.click('#tools [data-tool=walls]');
  if (shots) await page.screenshot({ path: join(shots, 'optionbar-dark.png') });
  await page.click('#tools [data-tool=furniture]');
  if (shots) await page.screenshot({ path: join(shots, 'furniture-dark.png') });
  assert.deepEqual(errors, []);
  console.log('controls: ok');
} finally {
  await browser.close();
  server.stop(true);
}

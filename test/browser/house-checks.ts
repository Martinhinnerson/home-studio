// Check the house (#827): it runs when asked and not by an edit, lists the results by rule in both languages, selects and
// marks each while the list stays, leaves one out and brings it back, and its rules can be changed (#580, #584, #651).
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.CHECKS_SHOTS ?? join(import.meta.dir, '../../out/house-checks-shots');
mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['villa', join(import.meta.dir, '../../examples/small-villa')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  for (const [width, height, lang] of [[1440, 900, 'en'], [390, 844, 'sv']] as const) {
    const context = await browser.newContext({ viewport: { width, height } });
    if (lang === 'sv') await context.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
    const page = await context.newPage(), errors: string[] = [], shot = (name: string) => page.screenshot({ path: join(shots, `${name}-${width}.png`) });
    page.on('pageerror', (e) => errors.push(e.message));
    const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
    const house = () => page.click('#panel-tabs [data-tab=house]');
    await page.goto(server.url + '?example=villa&view=plan');
    await ready();
    await page.evaluate(() => {
      const { ed } = (window as any).studio;
      const text = ed.doc.toString().replace(/(\n\s*furniture:\n)/, '$1      - {type: table, id: stray, at: [500, 500]}\n      - {type: table, id: twin-a, at: [3, 3]}\n      - {type: desk, id: twin-b, at: [3.2, 3]}\n')
        .replace(/(\n  outdoor:\n)/, '$1    - {type: box, id: stuck, name: Stuck crate, at: [10, 4], size: [1, 1, 1]}\n');
      ed.load(text, ed.source);
    });
    await ready();
    await house();
    const sec = page.locator('.house-check'), rows = sec.locator('[data-check]'), count = page.locator('.check-count'), status = sec.locator('[role=status]');
    const go = sec.locator('[data-act=check-house]');
    await go.waitFor();

    // nothing is checked by opening, editing or being idle
    await page.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['house'], 'Villa two')); });
    await ready();
    await page.waitForTimeout(700);
    assert.equal(await rows.count(), 0);
    assert.equal(await count.isVisible(), false);

    await go.click();
    await rows.first().waitFor();
    assert.match(await status.innerText(), lang === 'en' ? /\d+ warnings/ : /\d+ varningar/);
    const n = Number(await count.innerText());
    assert.ok(n >= 4 && n >= await rows.count());
    const tabs = await page.locator('#panel-tabs').evaluate((e) => new Set([...e.querySelectorAll('[data-tab]')].map((x) => Math.round(x.getBoundingClientRect().top))).size);
    assert.equal(tabs, 1, 'the count leaves the tabs on one row');
    for (const text of await rows.allInnerTexts()) assert.doesNotMatch(text, /\[\d+\]|:\w+:/, `names, not ids: ${text}`);
    assert.ok(await rows.evaluateAll((all) => all.every((b) => b.querySelector('span')!.getBoundingClientRect().right <= b.getBoundingClientRect().right + 1 && b.scrollWidth <= b.clientWidth + 1)), 'long lines wrap');
    assert.ok(await page.evaluate(() => !!(window as any).studio.ed.overlay.layers.get('house-check')), 'marked on the plan');
    await sec.scrollIntoViewIfNeeded();
    await shot('checks');
    const cross = (await sec.locator('.check-off').first().boundingBox())!, frame = (await page.locator('#properties').boundingBox())!;
    assert.ok(cross.x + cross.width <= frame.x + frame.width, 'the cross is inside the panel');

    // a row selects its thing, and the list stays to go on with
    const twins = rows.and(page.locator('[data-check^="clipping:twin-"]')).first();
    await twins.click();
    await page.waitForFunction(() => /^twin-/.test((window as any).studio.ed.selection?.uid ?? ''));
    assert.equal(await twins.getAttribute('aria-current'), 'true');
    await shot('selected');
    await rows.and(page.locator('[data-check="far-off:stray"]')).click();
    await page.waitForFunction(() => (window as any).studio.ed.selection?.uid === 'stray');

    // an edit leaves the results as they are and says that they are old
    await page.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['house'], 'Villa three')); });
    await house();
    assert.match(await status.innerText(), lang === 'en' ? /changed since/ : /ändrats sedan/);
    assert.equal(Number(await count.innerText()), n);
    await go.click();
    await page.waitForFunction(() => { const s = document.querySelector<HTMLElement>('.house-check')!; return s.dataset.stale === undefined && !s.querySelector<HTMLButtonElement>('[data-act=check-house]')!.disabled; });

    // left out, and back
    const first = (await rows.first().getAttribute('data-check'))!;
    await sec.locator('.check-off').first().click();
    await page.waitForFunction((k) => ![...document.querySelectorAll<HTMLElement>('.house-check [data-check]')].some((x) => x.dataset.check === k), first);
    assert.equal(Number(await count.innerText()), n - 1);
    assert.deepEqual(await page.evaluate(() => (window as any).studio.ed.raw.inspect.ignore), [first]);
    await sec.locator('.check-aside > summary').click();
    await sec.locator('[data-act=check-back]').click();
    await page.waitForFunction((k) => [...document.querySelectorAll<HTMLElement>('.house-check [data-check]')].some((x) => x.dataset.check === k), first);

    // the rules: a wrong number is said, a rule off takes its results away, in one step of undo
    await sec.locator('[data-act=design-rules]').click();
    const dialog = page.locator('dialog.design-rules');
    await dialog.waitFor();
    await shot('rules');
    assert.equal(await dialog.locator('[data-rule-limit=walkway]').inputValue(), '60 cm');
    await dialog.locator('[data-rule-limit=walkway]').fill('9 m');
    await dialog.locator('[data-act=rules-save]').click();
    assert.match(await dialog.locator('[data-rule=walkway] .err').innerText(), /30 cm/);
    await shot('rules-wrong');
    await dialog.locator('[data-rule-limit=walkway]').fill('70');
    await dialog.locator('[data-rule-level=overlap]').selectOption('off');
    await dialog.locator('[data-rule-level=far-off]').selectOption('error');
    assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1), 'nothing sticks out of the dialog');
    await dialog.locator('[data-act=rules-save]').click();
    await dialog.waitFor({ state: 'detached' });
    assert.deepEqual(await page.evaluate(() => (window as any).studio.ed.raw.inspect.rules), { walkway: { limit: 0.7 }, overlap: { level: 'off' }, 'far-off': { level: 'error' } });
    await page.waitForFunction(() => !document.querySelector('.house-check [data-rule=overlap]') && document.querySelector<HTMLElement>('.house-check [data-rule=far-off]')?.dataset.level === 'error');
    await page.evaluate(() => (window as any).studio.ed.undo());
    assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.inspect?.rules), undefined);

    // a garden thing goes to the plot view, where the section is too (#651)
    await house();
    await rows.and(page.locator('[data-check^="clipping:stuck:wall:"]')).click();
    await page.waitForFunction(() => { const { ed, vp } = (window as any).studio; return vp.site && ed.selection?.uid === 'stuck' && !!document.querySelector('.house-check [aria-current]'); });
    await shot('garden');
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('house-checks: ok');
} finally {
  await browser.close();
  server.stop(true);
}

// Garden year (in Studies, #1014): the plants by bed with their bars, the summaries, gaps and peaks in words, unknown and
// planned plants, what a row selects, a bed selected on the plan, an edit, the empty state, search, Swedish and a phone.
import { strict as assert } from 'node:assert';
import { cpSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { chromium, serveEditor } from './guard.ts';
import { pressStudy } from './studies-open.ts';

const FLOORS = 'floors:\n  - id: ground\n    z: 0\n    walls: []\n';
const dir = (name: string, text?: string) => {
  const d = mkdtempSync(join(tmpdir(), `garden-year-${name}-`));
  if (text) writeFileSync(join(d, 'house.yaml'), text); else cpSync(join(import.meta.dir, '../fixtures/garden/year.yaml'), join(d, 'house.yaml'));
  return d;
};
const dirs = {
  garden: dir('garden'),
  unnamed: dir('unnamed', `house: Unnamed\nsite:\n  plot: [-9, -9, 9, 9]\n  outdoor: [{id: t, type: tree, at: [5, 5]}]\n${FLOORS}`),
  bare: dir('bare', `house: Bare\n${FLOORS}`),
};
const server = serveEditor(() => new Map(Object.entries(dirs)));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const shots = process.env.SHOTS;
const errors: string[] = [];
const panel = '#garden-year';

async function open(example: string, width: number, language = 'en'): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: width < 500 ? 844 : 800 }, hasTouch: width < 500 });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((l) => { localStorage.setItem('home-studio:language', l); }, language);
  await page.goto(`${server.url}?example=${example}&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.house && (window as any).studio.ed.ready && document.querySelector('#properties .house-work'));
  return page;
}
const selected = (page: Page) => page.evaluate(() => (window as any).studio.ed.selected.map((s: any) => s.uid ?? s.src));
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const beds = (page: Page) => page.locator(`${panel} .gy-bed`).evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.bed));
const row = (page: Page, bed: string, plant: string) => page.locator(`${panel} .gy-bed[data-bed="${bed}"] [data-plant="${plant}"]`);
const has = (page: Page, s: string) => page.waitForFunction((s) => document.querySelector('#garden-year .gy-body')?.textContent?.includes(s), s);

try {
  // --- the chart ----------------------------------------------------------------------------------------------------
  const page = await open('garden', 1440);
  await pressStudy(page, 'garden-year');
  await page.waitForSelector(panel);
  assert.deepEqual(await beds(page), ['*', 'front', 'sunny', 'spring', '-']);
  assert.deepEqual(await page.locator(`${panel} .gy-bed h3`).allInnerTexts(), ['The whole garden', 'Front border', 'Sunny bed', 'Spring bed', 'Elsewhere in the garden']);
  assert.match(await page.locator(`${panel} .gy-zone`).innerText(), /Periods are for growing zone 3, .*This plot is in zone 4: spring comes later and autumn earlier than shown\. The dates are not moved yet\./);
  assert.deepEqual(await page.locator(`${panel} .gy-legend li`).allInnerTexts(), ['In bloom', 'Leaves', 'Autumn colour', 'Berries or fruit', 'Winter interest', 'Gap']);

  // a row: its name, how many, the bars where the record says, and the same in words
  const peony = row(page, 'front', 'paeonia-lactiflora');
  assert.match(await peony.locator('.gy-name').innerText(), /Garden peony\s*guessed times\s+Paeonia lactiflora · 'Sarah Bernhardt' · 3 plants/);
  const barsOf = (r: ReturnType<typeof row>) => r.locator('.gy-bar').evaluateAll((l) => l.map((e) => { const b = e as HTMLElement, w = b.parentElement!.getBoundingClientRect().width, r = b.getBoundingClientRect(), p = b.parentElement!.getBoundingClientRect();
    return [b.dataset.kind, Number(b.dataset.from), Number(b.dataset.to), Math.round(((r.left - p.left) / w) * 36), Math.round((r.width / w) * 36), getComputedStyle(b).backgroundImage.includes('gradient')]; }));
  assert.deepEqual(await barsOf(peony), [['bloom', 17, 19, 16, 3, true], ['foliage', 12, 14, 11, 3, true]]);
  assert.equal(await peony.locator('.gy-strip').getAttribute('aria-label'), 'In bloom (pink, white, red): mid June to early July. Leaves (red): late April to mid May (guessed times).');
  assert.equal(await peony.locator('.gy-strip').getAttribute('role'), 'img');
  // over the new year: two bars, one each side
  assert.deepEqual((await barsOf(row(page, '-', 'betula-pendula'))).filter((b) => b[0] === 'winter').map((b) => b.slice(1, 3)), [[31, 36], [1, 12]]);
  assert.match((await row(page, '-', 'betula-pendula').locator('.gy-strip').getAttribute('aria-label'))!, /Winter interest: early November to late April \(guessed times\)\. White bark and a fine hanging twig pattern\.$/);
  // unknown, planned and to be planted later
  assert.match(await row(page, 'front', 'geranium-incognitum').innerText(), /geranium-incognitum\s+5 plants\s+Not in the plant library: nothing is known about it\./);
  assert.match(await page.locator(`${panel} .gy-unknown-hint`).innerText(), /^The plant library does not have geranium-incognitum yet\. The bars come when the plant is added to the library\.$/);
  assert.match(await row(page, 'sunny', 'hylotelephium-herbstfreude').locator('.gy-name').innerText(), /not planted yet/);
  assert.match(await row(page, '-', 'prunus-avium').locator('.gy-name').innerText(), /not planted yet/);
  assert.equal(await row(page, '-', 'malus-domestica').locator('.gy-name').innerText(), "Apple\nMalus domestica · 'Aroma' · 'Discovery' · 2 plants");
  assert.match(await page.locator(`${panel} .gy-unnamed`).innerText(), /^1 planted thing does not say which plant it is/);

  // summaries and gaps: columns, hatched stretches and sentences
  const front = page.locator(`${panel} .gy-bed[data-bed=front]`);
  assert.deepEqual(await front.locator('.gy-sum .gy-name').allInnerTexts(), ['Plants in bloom', 'Anything to look at']);
  assert.match((await front.locator('.gy-sum .gy-strip').first().getAttribute('aria-label'))!, /^Plants in bloom: January 0 0 0, February 0 0 0, March 1 1 1, April 1 1 1, May 1 1 0, June 0 1 1, July 1 0 0,/);
  assert.equal(await front.locator('.gy-sum').first().locator('.gy-col').count(), 11);
  assert.deepEqual(await front.locator('.gy-gaps li').allInnerTexts(), ['Nothing in bloom and nothing else to look at from late May to early June.', 'Nothing in bloom and nothing else to look at from mid July to late October.', 'Nothing to look at in winter, from November to February.']);
  assert.equal(await front.locator('.gy-sum .gy-gap').count(), 6);      // both stretches on both lines, and the winter in two on the second
  assert.deepEqual(await page.locator(`${panel} .gy-bed[data-bed=sunny] .gy-gaps li`).allInnerTexts(), ['Nothing in bloom from early April to late May.', 'Nothing in bloom and nothing else to look at from early April to late April.']);
  assert.equal(await page.locator(`${panel} .gy-bed[data-bed="-"] .gy-gaps`).count(), 0);
  assert.match(await page.locator(`${panel} .gy-bed[data-bed="*"]`).innerText(), /No gaps where they are looked for: in flowering from April to September, and in anything to look at from April to October and in winter\./);
  // peaks in words, beside the gaps
  assert.deepEqual(await page.locator(`${panel} .gy-bed[data-bed=spring] .gy-peaks li`).allInnerTexts(), ['4 of 5 flowering plants bloom at the same time between mid May and early June, and nothing flowers from late June to late September. Something for late summer would spread it out.']);
  assert.deepEqual(await page.locator(`${panel} .gy-peaks`).evaluateAll((l) => l.map((e) => (e.closest('.gy-bed') as HTMLElement).dataset.bed)), ['spring']);      // Sunny bed flowers from June to September: its plants meeting in August is no peak
  await shot(page, 'garden-1440');

  // --- a row selects its plants on the plan ------------------------------------------------------------------------
  await row(page, '-', 'malus-domestica').click();
  assert.deepEqual(await selected(page), ['apple-1', 'apple-2']);
  assert.equal(await page.evaluate(() => (window as any).studio.vp.site), true, 'the plot is shown');
  await row(page, 'sunny', 'calamagrostis-karl-foerster').click();
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.path.slice(0, 2).join('.')), 'site.plantings');
  assert.deepEqual(await beds(page), ['*', 'front', 'sunny', 'spring', '-'], 'the chart stays as it was');
  // a plant listed in a bed selects the bed, and a selected bed narrows the chart to it
  await row(page, 'front', 'paeonia-lactiflora').click();
  assert.deepEqual(await selected(page), ['front']);
  await page.waitForFunction(() => document.querySelectorAll('#garden-year .gy-bed').length === 1);
  assert.deepEqual(await beds(page), ['front']);
  assert.equal(await page.locator(`${panel} select`).inputValue(), 'front');
  await page.evaluate(() => { const ed = (window as any).studio.ed; ed.select(ed.selectionFrom({ uid: 'sunny' })); });
  await page.waitForFunction(() => (document.querySelector('#garden-year .gy-bed') as HTMLElement)?.dataset.bed === 'sunny');
  assert.equal(await page.locator(`${panel} select`).inputValue(), 'sunny');
  await page.evaluate(() => { const ed = (window as any).studio.ed; ed.select(ed.selectionFrom({ uid: 'empty' })); });      // a bed with nothing named: the chart stays
  assert.deepEqual(await beds(page), ['sunny']);
  await page.selectOption(`${panel} select`, '-');
  assert.deepEqual(await beds(page), ['-']);
  await page.selectOption(`${panel} select`, '');
  assert.deepEqual(await beds(page), ['*', 'front', 'sunny', 'spring', '-']);

  // --- it follows an edit, and undo; nothing in the house was changed by looking ------------------------------------
  assert.equal(await page.evaluate(() => (window as any).studio.ed.history.canUndo), false, 'nothing in the house changed');
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['site', 'outdoor', 4, 'plant'], 'forsythia-x-intermedia')));
  await has(page, 'Forsythia');
  assert.equal(await page.locator(`${panel} .gy-unnamed`).count(), 0);
  await page.evaluate(() => (window as any).studio.ed.undo());
  await page.waitForFunction(() => !document.querySelector('#garden-year [data-plant=forsythia-x-intermedia]'));
  await page.focus(`${panel} select`);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator(panel).count(), 0);
  await page.context().close();

  // --- nothing named, nothing planted --------------------------------------------------------------------------------
  for (const [example, first] of [['unnamed', 'Nothing in the garden says which plant it is yet.'], ['bare', 'Nothing is planted in this garden yet.']] as const) {
    const p = await open(example, 1440);
    await pressStudy(p, 'garden-year');
    await p.waitForSelector(`${panel} .gy-empty`);
    assert.equal(await p.locator(`${panel} .gy-empty`).innerText(), first);
    assert.match(await p.locator(`${panel} .gy-body`).innerText(), /fill in Which plant in Properties; for a drawn bed, fill in What grows here\./);
    assert.match(await p.locator(`${panel} .gy-zone`).innerText(), /growing zone 3.*no zone set/);
    assert.equal(await p.locator(`${panel} select`).isVisible(), false);
    await p.click(`${panel} [data-act=close]`);
    await p.context().close();
  }

  // --- search, in Swedish --------------------------------------------------------------------------------------------
  const sv = await open('garden', 1440, 'sv');
  await sv.keyboard.press('Control+k');
  for (const word of ['trädgårdsåret', 'när blommar']) {
    await sv.locator('#find-input').fill(word);
    await sv.waitForFunction(() => document.querySelector('#find .cmd-row[data-command]')?.getAttribute('data-command') === 'menu-garden-year');
  }
  await sv.locator('#find .cmd-row[data-command]').first().click();
  await sv.waitForSelector(panel);
  assert.equal(await sv.locator(`${panel} h2`).innerText(), 'Trädgårdsåret');
  assert.match(await row(sv, 'front', 'paeonia-lactiflora').locator('.gy-name').innerText(), /Luktpion\s*gissade tider\s+Paeonia lactiflora · 'Sarah Bernhardt' · 3 växter/);
  assert.equal(await row(sv, 'front', 'paeonia-lactiflora').locator('.gy-strip').getAttribute('aria-label'), 'Blommar (rosa, vit, röd): mitten av juni till början av juli. Blad (röd): slutet av april till mitten av maj (gissade tider).');
  assert.deepEqual(await sv.locator(`${panel} .gy-bed[data-bed=sunny] .gy-gaps li`).allInnerTexts(), ['Inget blommar från början av april till slutet av maj.', 'Inget blommar och inget annat finns att titta på från början av april till slutet av april.']);
  assert.deepEqual(await sv.locator(`${panel} .gy-bed[data-bed=spring] .gy-peaks li`).allInnerTexts(), ['4 av 5 blommande växter står i blom samtidigt mellan mitten av maj och början av juni, och inget blommar från slutet av juni till slutet av september. Något som blommar på sensommaren skulle sprida ut blomningen.']);
  assert.equal(await sv.locator(`${panel} .gy-unknown-hint`).innerText(), 'Växtbiblioteket har inte geranium-incognitum än. Staplarna kommer när växten läggs till i biblioteket.');
  if (shots) { await sv.locator(`${panel} .gy-bed[data-bed=spring] .gy-peaks`).scrollIntoViewIfNeeded(); await shot(sv, 'garden-1440-sv-peak'); }
  assert.match(await sv.locator(`${panel} .gy-zone`).innerText(), /Tiderna gäller växtzon 3.*zon 4/);
  assert.equal(await sv.locator(`${panel} .gy-bed h3`).last().innerText(), 'På andra ställen i trädgården');
  await shot(sv, 'garden-1440-sv');
  await sv.context().close();

  const en = await open('garden', 1440);
  await en.keyboard.press('Control+k');
  for (const word of ['garden year', 'flowering', 'gaps in bloom']) {
    await en.locator('#find-input').fill(word);
    await en.waitForFunction(() => document.querySelector('#find .cmd-row[data-command]')?.getAttribute('data-command') === 'menu-garden-year');
  }
  await en.context().close();

  // --- a phone -------------------------------------------------------------------------------------------------------
  const phone = await open('garden', 390, 'sv');
  await pressStudy(phone, 'garden-year');
  await phone.waitForSelector(`${panel} .gy-bed`);
  const at = await phone.locator(panel).evaluate((e) => {
    const r = e.getBoundingClientRect(), b = e.querySelector('.gy-body')!;
    const strips = [...e.querySelectorAll<HTMLElement>('.gy-bed .gy-strip')].map((s) => s.getBoundingClientRect());
    return { on: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight + 0.5, sideways: b.scrollWidth - b.clientWidth, strips: strips.every((s) => s.width > 300 && s.right <= innerWidth),
      rows: Math.min(...[...e.querySelectorAll<HTMLElement>('button.gy-line, select, .gy-close')].filter((x) => x.offsetWidth).map((x) => x.offsetHeight)) >= 44 };
  });
  assert.deepEqual(at, { on: true, sideways: 0, strips: true, rows: true });
  await shot(phone, 'garden-390-sv');
  await phone.locator(`${panel} .gy-bed[data-bed="-"] [data-plant=syringa-vulgaris]`).tap();
  assert.deepEqual(await selected(phone), ['lilac']);
  await phone.tap(`${panel} [data-act=close]`);
  assert.equal(await phone.locator(panel).count(), 0);
  await phone.context().close();

  assert.deepEqual(errors, []);
  console.log('ok garden-year');
} finally {
  await browser.close();
  server.stop(true);
}

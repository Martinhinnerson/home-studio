// Opens a section by its id (SECTIONS in src/app/command-panels.ts, and the ones only the House settings window has,
// src/app/house-settings-places.ts, #868) the way Search and the links in the editor do, wherever it is.
import type { Locator, Page } from 'playwright-core';
import { whereIs } from '../../src/app/house-settings-places.ts';

/** The section, on screen: in the House settings window or on a card in Studies the locator is the section, else the panel. */
export async function openSection(page: Page, id: string): Promise<Locator> {
  await page.evaluate((x) => (window as any).studio.section(x), id);
  const where = whereIs(id);
  const at = page.locator(where === 'studies' ? '.study-card:visible' : where && where !== 'contents' ? `#house-settings [data-settings="${id}"]` : '#properties');
  await at.waitFor();
  return at;
}

/** Open a fold and those round it, from the outside in, by their summaries. */
export async function unfold(page: Page, fold: string): Promise<void> {
  const all = await page.locator(fold).first().evaluate((e) => { let n = 0; for (let d: Element | null = e; d; d = d.parentElement?.closest('details') ?? null) n++; return n; });
  for (let i = all - 1; i >= 0; i--) {
    const at = page.locator(fold).first().locator(`xpath=ancestor-or-self::details[${i + 1}]`);
    if (!await at.evaluate((d) => (d as HTMLDetailsElement).open)) await at.locator(':scope > summary').click();
  }
}

/** This floor in the House tab, unfolded. */
export async function thisFloor(page: Page): Promise<void> {
  await page.click('#panel-tabs [data-tab=house]');
  await unfold(page, '#properties .this-floor');
}

/** The window by its own button in the House tab. */
export async function openSettings(page: Page): Promise<Locator> {
  await page.click('#panel-tabs [data-tab=house]');
  await page.click('#properties [data-act=house-settings]');
  const window = page.locator('#house-settings');
  await window.waitFor();
  return window;
}

export async function closeSettings(page: Page): Promise<void> {
  const x = page.locator('#house-settings .settings-close');
  if (await x.count()) await x.click();
  await page.locator('#house-settings').waitFor({ state: 'detached' });
}

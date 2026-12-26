// The Show list (#755) holds the switches for what is seen. A suite that presses one opens the list first, as a person does.
import type { Page } from 'playwright-core';

/** Press Show, unless the list is open already. `layers`: unfold its Layers, labels and dimensions too. */
export async function openShow(page: Page, layers = false): Promise<void> {
  if (await page.locator('#show-list').isHidden()) await page.locator('#show-button').click();
  await page.locator('#show-list').waitFor();
  if (layers && !(await page.locator('#plan-layers').evaluate((d) => (d as HTMLDetailsElement).open))) await page.locator('#plan-layers > summary').click();
}
export async function closeShow(page: Page): Promise<void> {
  if (await page.locator('#show-list').isVisible()) await page.locator('#show-button').click();
  await page.locator('#show-list').waitFor({ state: 'hidden' });
}
/** One press on a switch in the list, which is closed again. */
export async function pressInShow(page: Page, selector: string): Promise<void> {
  await openShow(page);
  await page.locator(selector).click();
  await closeShow(page);
}
/** What a press on the old Layers button did: the plan's layers are shown, or put away again. */
export async function toggleLayers(page: Page): Promise<void> {
  if (await page.locator('#plan-layers .layer-menu').isVisible()) await closeShow(page);
  else await openShow(page, true);
}

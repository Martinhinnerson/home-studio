// The Studies list (#756) holds the check of the house, the quantities and the renovation view too (#868). A suite that
// presses a row opens the list first, as a person does.
import type { Page } from 'playwright-core';

export async function openStudies(page: Page): Promise<void> {
  if (await page.locator('#studies-list').isVisible()) return;
  const more = page.locator('#display-toggle');
  if (!await page.locator('#studies-button').isVisible() && await more.isVisible()) await more.click();
  await page.locator('#studies-button').click();
  await page.locator('#studies-list').waitFor();
}
/** Press a row: 'checks', 'quantities', 'renovation', 'heat' … */
export async function pressStudy(page: Page, id: string): Promise<void> {
  await openStudies(page);
  await page.locator(`#studies-list [data-study=${id}]`).click();
}

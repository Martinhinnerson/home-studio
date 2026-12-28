// Answers "who is it for" when a project archive is exported (#819) and gives the download.
import type { Download, Page } from 'playwright-core';

export async function exportFor(page: Page, who: 'others' | 'me', open: () => Promise<unknown>): Promise<Download> {
  await open();
  await page.locator(`.pj-export #pj-for-${who}`).check();
  const go = page.locator('.pj-export button.primary:enabled');
  await go.waitFor();
  const [download] = await Promise.all([page.waitForEvent('download'), go.click()]);
  await page.waitForSelector('.pj-export', { state: 'detached' });
  return download;
}

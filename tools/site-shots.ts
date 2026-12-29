// Takes the pictures of the project page (site/images) and the README (docs/images) again, from the example houses:
//   bun run site:shots [name ...]     all of them, or only those named
// Run it when the editor's look has changed. Look at the pictures before they are committed. The server runs as the
// online editor does (no development tools) and never reads the settings or the Home Assistant of this computer.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, stepTimeout, type Page } from '../test/browser/guard.ts';

deadline(240_000);
stepTimeout(60_000);
const root = join(import.meta.dir, '..'), only = process.argv.slice(2);
const names = ['small-villa', 'bungalow', 'hillside-house', 'city-apartment'];
const server = serveEditor(() => new Map(names.map((n) => [n, join(root, 'examples', n)])));

const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.building);
const render = async (page: Page, floor?: string) => {
  await page.locator('#render-button').click();
  await page.waitForFunction(() => (window as any).studio.render.shown && document.querySelector<HTMLElement>('.render-msg')?.hidden);
  if (floor) await page.getByRole('button', { name: floor, exact: true }).first().click();
};
/** A saved view of the house, in sunlight. Without motion: the page's clock stands still, so the camera would never glide there. */
const savedView = async (page: Page, name: string) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('#show-button').click();
  await page.locator('#realistic').click();
  await page.locator('#show-button').click();
  await page.locator('#views-button').click();
  await page.locator('#views-menu').getByText(name, { exact: true }).first().click();
  await page.locator('#views-button').click();
  await ready(page);
};
/** Several files may show the same picture. `at`: another day than the usual one, for its shadows. */
const SHOTS: { files: string[]; house: string; view: string; at?: string; act?: (page: Page) => Promise<unknown> }[] = [
  { files: ['site/images/small-villa-3d.jpg', 'docs/images/editor-3d.jpg'], house: 'small-villa', view: 'floor' },
  { files: ['site/images/bungalow-plan.jpg', 'docs/images/editor-plan.jpg'], house: 'bungalow', view: 'plan' },
  { files: ['site/images/bungalow-render.jpg'], house: 'bungalow', view: 'floor', act: (p) => render(p, 'Ground floor') },
  { files: ['site/images/small-villa-render.jpg', 'docs/images/render.jpg'], house: 'small-villa', view: 'floor', act: (p) => render(p) },
  { files: ['site/images/hillside-site.jpg'], house: 'hillside-house', view: 'floor', act: async (p) => { await p.locator('#floors').getByText('Whole plot', { exact: true }).click(); await ready(p); for (let i = 0; i < 3; i++) await p.locator('#zoom-in').click(); } },
  { files: ['site/images/city-apartment-3d.jpg'], house: 'city-apartment', view: 'floor', at: '2026-05-05T15:30:00+02:00', act: (p) => savedView(p, 'From the street') },
];

const browser = await chromium.launch();
try {
  for (const s of SHOTS) {
    if (only.length && !s.files.some((f) => only.some((o) => f.includes(o)))) continue;
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-GB', timezoneId: 'Europe/Stockholm', colorScheme: 'light' });
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(s.at ?? '2026-06-15T14:00:00+02:00'));      // the same sun every time
    await page.goto(`${server.url}?example=${s.house}&view=${s.view}`);
    await ready(page);
    await s.act?.(page);
    await page.waitForTimeout(2500);                 // the camera glides, models and shadows arrive
    for (const f of s.files) {
      const path = join(root, f);
      mkdirSync(join(path, '..'), { recursive: true });
      await page.screenshot({ path, type: 'jpeg', quality: 82 });
      console.log(f);
    }
    await context.close();
  }
} finally {
  await browser.close();
  await server.stop(true);
}
process.exit(0);

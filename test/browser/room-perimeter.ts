import { strict as assert } from 'node:assert';
import { chromium } from 'playwright-core';
import { serveEditor } from '../../src/app/server.ts';
const server = serveEditor(() => new Map([['editor', new URL('../fixtures/editor', import.meta.url).pathname]]));
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
try {
 const page = await browser.newPage();
 await page.goto(server.url + '?example=editor&view=plan');
 await page.waitForFunction(() => (window as any).studio?.ed.ready);
 await page.evaluate(() => { const {ed} = (window as any).studio; ed.edit((d:any) => d.set(['floors',0,'rooms'], [{key:'estimate',name:'Estimate',rects:[[0,0,3,4]]}])); });
 await page.waitForFunction(() => (window as any).studio.ed.ready);
 await page.evaluate(() => { const {ed} = (window as any).studio; ed.select(ed.selectionFrom({src:'main.rooms[0]'})); });
 await page.getByText('14.00 m', {exact:true}).waitFor();
 assert(await page.getByText('12.00 m²', {exact:true}).count());
 await page.evaluate(() => { const {ed} = (window as any).studio; ed.edit((d:any) => d.set(['floors',0,'rooms',0,'rects'], [[0,0,2,2],[1,0,3,2]])); });
 await page.getByText('10.00 m', {exact:true}).waitFor();
 await page.evaluate(() => (window as any).studio.ed.undo());
 await page.getByText('14.00 m', {exact:true}).waitFor();
 console.log('Room perimeter reshape and Undo passed in Chrome');
} finally { await browser.close(); server.stop(true); }

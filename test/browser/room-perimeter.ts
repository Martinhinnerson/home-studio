import { strict as assert } from 'node:assert';
import { chromium } from './guard.ts';
import { serveEditor } from './guard.ts';
const server = serveEditor(() => new Map([['editor', new URL('../fixtures/editor', import.meta.url).pathname]]));
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
try {
 const page = await browser.newPage();
 await page.goto(server.url + '?example=editor&view=plan');
 await page.waitForFunction(() => (window as any).studio?.ed.ready);
 await page.evaluate(() => { const {ed} = (window as any).studio; ed.edit((d:any) => d.set(['floors',0,'rooms'], [{key:'estimate',name:'Estimate',rects:[[0,0,3,4]]}])); });
 await page.waitForFunction(() => (window as any).studio.ed.ready);
 await page.evaluate(() => { const {ed} = (window as any).studio; ed.select(ed.selectionFrom({src:'main.rooms[0]'})); });
// inside the walls (#712): the room has 0.12 m walls on x = 0, y = 0 and y = 4 and none at x = 3, so 2.94 x 3.88;
 // reshaped to 3 x 2 it has walls on two sides, 2.94 x 1.94
 await page.getByText('13.64 m', {exact:true}).waitFor();
 assert(await page.getByText('11.41 m²', {exact:true}).count());
 await page.evaluate(() => { const {ed} = (window as any).studio; ed.edit((d:any) => d.set(['floors',0,'rooms',0,'rects'], [[0,0,2,2],[1,0,3,2]])); });
 await page.getByText('9.76 m', {exact:true}).waitFor();
 await page.evaluate(() => (window as any).studio.ed.undo());
 await page.getByText('13.64 m', {exact:true}).waitFor();
 // #741: the same outline with a corner twice and a spike is still that room
 await page.evaluate(() => { const {ed} = (window as any).studio; ed.edit((d:any) => d.set(['floors',0,'rooms',0], {key:'estimate',name:'Estimate',points:[[0,0],[3,0],[3,4],[3,4],[3,5],[3,4],[0,4]]})); });
 await page.getByText('11.41 m²', {exact:true}).first().waitFor();
 await page.getByText('13.64 m', {exact:true}).waitFor();
 assert.equal(await page.getByText('Check shape').count(), 0);
 if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
 console.log('Room perimeter reshape, Undo and outline slips passed in Chrome');
} finally { await browser.close(); server.stop(true); }

import { chromium } from 'playwright-core';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { serveEditor } from '../../src/app/server.ts';

const server = serveEditor(() => new Map([['workshop',join(import.meta.dir,'../fixtures/editor')]]));
try {
  const b = await chromium.launch({...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),args:['--enable-unsafe-swiftshader']});
  try {
    const p = await b.newPage({viewport:{width:1280,height:800}});
    p.setDefaultTimeout(5000);
    const errors: string[] = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.goto(server.url + '?example=workshop&view=plan');
    await p.waitForFunction(() => (window as any).studio.ed.ready);
    await p.click('#file-button');
    await p.click('#export-drawing');
    const download = p.waitForEvent('download');
    await p.click('.sheet-dialog button[type=submit]');
    assert.match((await download).suggestedFilename(), /\.pdf$/);
    await p.click('#file-button');
    await p.click('#site-editor');
    const canvas = p.locator('.site-editor svg');
    for (const x of [300,450,600]) await canvas.click({position:{x,y:140}});
    await p.getByRole('button',{name:'Apply',exact:true}).click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features?.length === 1 && (window as any).studio.ed.ready);
    await p.click('#file-button');
    await p.click('#site-editor');
    await p.getByLabel('Site feature').selectOption({index:1});
    await canvas.locator('[data-point="1"]').click({modifiers:['Alt']});
    await p.getByRole('button',{name:'Apply',exact:true}).click();
    await p.waitForFunction(() => (window as any).studio.ed.raw.site.features[0].points.length === 2);
    await p.click('#undo');
    await p.click('#undo');
    assert.equal(await p.evaluate(() => (window as any).studio.ed.raw.site.features?.length ?? 0), 0);
    assert.deepEqual(errors,[]);
    console.log('Site path, undo and PDF download passed');
  } finally { await b.close(); }
} finally { server.stop(true); }

// #800, #801, #802, #803, #818: a house lives in one place, its name says where, and Save goes there. An unsaved draft
// restored after the browser has taken back its permission is connected to its folder or file again on that click;
// where that cannot be done, a card says so and Save asks instead of picking another place.
// Chrome's pickers cannot be shown headless: stand-ins hand out real handles from the browser's private file system,
// and permission is a switch in localStorage (perm: granted | prompt; ask: the answer to a question).
// bun test/browser/save-home.ts [part of a name]. Screenshots go to KEEP_PNG when set.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';

deadline(300_000);
const only = process.argv[2] ?? '', shots = process.env.KEEP_PNG;
if (shots) mkdirSync(shots, { recursive: true });
const yaml = '# a comment that must survive\n' + readFileSync(join(import.meta.dir, '../fixtures/editor/house.yaml'), 'utf8');
const manifest = 'format: home-studio-project\nversion: 1\nid: cottage-1\nname: Summer cottage\n';
const server = serveEditor(() => new Map([['sample', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });

const pickers = () => {
  const w = window as any, ls = localStorage;
  const log = (k: string, v: string) => ls.setItem('log:' + k, JSON.stringify([...JSON.parse(ls.getItem('log:' + k) ?? '[]'), v]));
  const start = async (o: any) => `${o?.id ?? ''}:${o?.startIn?.name ?? ''}`;
  const at = async (path: string) => {
    const parts = path.split('/').filter(Boolean);
    let d = await navigator.storage.getDirectory();
    for (const p of parts) d = await d.getDirectoryHandle(p);
    return d;
  };
  w.showDirectoryPicker = async (o: any) => { log('folder', await start(o)); return at(ls.getItem('pick')!); };
  w.showOpenFilePicker = async (o: any) => { log('open', await start(o)); const p = ls.getItem('pickfile')!; return [await (await at(p.slice(0, p.lastIndexOf('/')))).getFileHandle(p.split('/').at(-1)!)]; };
  w.showSaveFilePicker = async (o: any) => {
    log('saveAs', await start(o));
    const to = await (await navigator.storage.getDirectory()).getDirectoryHandle(ls.getItem('saveto') ?? 'Downloads', { create: true });
    return to.getFileHandle(o.suggestedName, { create: true });
  };
  const p = w.FileSystemHandle.prototype;
  p.queryPermission = async () => ls.getItem('perm') ?? 'granted';
  p.requestPermission = async (o: any) => { log('asked', o.mode); const a = ls.getItem('ask') ?? 'granted'; if (a === 'granted') ls.setItem('perm', 'granted'); return a; };
};
const noPickers = () => { for (const k of ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) delete (window as any)[k]; };

const write = (page: Page, path: string, text: string) => page.evaluate(async ([path, text]) => {
  const parts = path!.split('/');
  let dir = await navigator.storage.getDirectory();
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
  const out = await (await dir.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
  await out.write(text!);
  await out.close();
}, [path, text]);
/** Every file there is, and its text. */
const files = (page: Page) => page.evaluate(async () => {
  const out: Record<string, string> = {};
  const walk = async (dir: any, prefix: string) => {
    for await (const [name, h] of dir.entries()) if (h.kind === 'directory') await walk(h, `${prefix}${name}/`);
      else if (!prefix.includes('history')) out[prefix + name] = await (await h.getFile()).text();      // versions are still being written
  };
  await walk(await navigator.storage.getDirectory(), '');
  return out;
});
/** The stored drafts; `change` (source of a function) is applied to each first. */
const drafts = (page: Page, change = '') => page.evaluate(([change]) => new Promise<any[]>((resolve) => {
  const open = indexedDB.open('home-studio');
  open.onsuccess = () => {
    const d = open.result, s = d.transaction('autosave', 'readwrite').objectStore('autosave'), r = s.getAll();
    r.onsuccess = () => {
      if (change) for (const a of r.result) { (0, eval)(`(${change})`)(a); s.put(a, a.id); }
      s.transaction.oncomplete = () => { d.close(); resolve(r.result.map((a: any) => ({ text: a.text, home: a.home, at: a.at?.kind, base: a.base }))); };
    };
  };
}), [change]);
const set = (page: Page, o: Record<string, string>) => page.evaluate((o) => { for (const [k, v] of Object.entries(o)) localStorage.setItem(k, v); }, o);
const log = (page: Page, k: string): Promise<string[]> => page.evaluate((k) => JSON.parse(localStorage.getItem('log:' + k) ?? '[]'), k);
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.source && (window as any).studio.ed.ready);
const menu = async (page: Page, item: string) => { await page.click('#file-button'); await page.click(item); };
const openFolder = async (page: Page, name: string) => { await set(page, { pick: name }); await menu(page, '#open-folder'); await ready(page); await page.waitForTimeout(300); };      // the recent entry is written just after
const openFile = async (page: Page, path: string) => { await set(page, { pickfile: path }); await menu(page, '#open'); await ready(page); await page.waitForTimeout(300); };
const edit = (page: Page, name: string) => page.evaluate(async (name) => {
  const { ed } = (window as any).studio;
  ed.edit((d: any) => d.set(['house'], name));
  await ed.drafts.flush();
}, name);
/** The browser was closed and opened again: it has taken back what it allowed. */
const restart = async (page: Page, ask: 'granted' | 'denied' = 'granted') => { await set(page, { perm: 'prompt', ask }); await page.goto(page.url().split('?')[0]!); };
const restore = async (page: Page) => { await page.click('#restore [data-act=restore]'); await ready(page); };
const said = async (page: Page, words: string | RegExp) => {
  const now = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#house-name .home-words, #home-line .home-words')].find((e) => e.getClientRects().length)?.textContent ?? '');
  for (let i = 0; i < 60; i++) { const s = await now(); if (typeof words === 'string' ? s === words : words.test(s)) return; await page.waitForTimeout(50); }
  assert.fail(`beside the name: “${await now()}”, not ${words}`);
};
const toast = (page: Page, words: RegExp) => page.waitForFunction((w) => new RegExp(w).test(document.querySelector('#toast')!.textContent!), words.source);
const save = (page: Page) => page.click('#save');
const saved = (page: Page) => page.waitForFunction(() => { const { ed } = (window as any).studio; return !ed.dirty && !ed.saving; });
const house = (text: string | undefined) => /^house: (.*)$/m.exec(text ?? '')?.[1];
const shot = async (page: Page, name: string) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, name + '.png') }); } };

const errors: string[] = [];
async function part(name: string, chrome: boolean, run: (page: Page) => Promise<void>, o: { width?: number; height?: number; locale?: string } = {}) {
  if (only && !name.includes(only)) return;
  const ctx = await browser.newContext({ viewport: { width: o.width ?? 1280, height: o.height ?? 860 }, ...(o.locale ? { locale: o.locale } : {}) });
  await ctx.addInitScript(chrome ? pickers : noPickers);
  await ctx.route(server.url + 'blank', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('dialog', (d) => void d.accept());        // leaving with unsaved changes
  try {
    await page.goto(server.url + 'blank');
    await run(page);
    console.log(`  ${name}: ok`);
  } catch (e) { (e as Error).message = `${name}: ${(e as Error).message}`; throw e; } finally { await ctx.close(); }
}
const opened = async (page: Page, project = false) => {
  await write(page, 'cottage/house.yaml', yaml);
  if (project) await write(page, 'cottage/project.yaml', manifest);
  await page.goto(String(server.url));
  await openFolder(page, 'cottage');
};

try {
  for (const project of [false, true]) {
    await part(project ? 'project, allowed again' : 'folder, allowed again', true, async (page) => {
      await opened(page, project);
      await said(page, 'Saved to house.yaml in cottage');
      await edit(page, 'Edited');
      await said(page, 'Changes not saved yet · house.yaml in cottage');
      await restart(page);
      await restore(page);
      assert.deepEqual(await log(page, 'asked'), ['readwrite'], 'the browser is asked on that click');
      assert.equal(house((await files(page))['cottage/house.yaml']), 'Workshop', 'restoring writes nothing');
      await save(page);
      await saved(page);
      await toast(page, /^Saved to house\.yaml in cottage$/);
      await said(page, /^Saved to house\.yaml in cottage · \d/);
      const now = await files(page);
      assert.match(now['cottage/house.yaml']!, /^# a comment that must survive\nhouse: Edited\n/);
      assert.deepEqual(await log(page, 'saveAs'), []);
      await page.waitForFunction(async (dir) => { try { await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle('cottage')).getDirectoryHandle(dir)).getFileHandle('index.json'); return true; } catch { return false; } }, project ? 'history' : 'house.history');
      assert.equal((await drafts(page)).length, 0);
    });
  }

  await part('file, allowed again', true, async (page) => {
    await write(page, 'docs/villa.yaml', yaml);
    await page.goto(String(server.url));
    await openFile(page, 'docs/villa.yaml');
    await edit(page, 'Edited');
    await restart(page);
    await restore(page);
    assert.deepEqual(await log(page, 'asked'), ['readwrite']);
    await save(page);
    await saved(page);
    await toast(page, /^Saved to villa\.yaml$/);
    assert.equal(house((await files(page))['docs/villa.yaml']), 'Edited');
    assert.deepEqual(await log(page, 'saveAs'), []);
  });

  // a draft from before homes were kept with it: Open recent knows its folder, by its name
  await part('older draft, and the File menu', true, async (page) => {
    await write(page, 'other/house.yaml', yaml.replace('Workshop', 'Other'));
    await opened(page);
    await edit(page, 'Edited');
    await openFolder(page, 'other').catch(() => {});
    await page.click('dialog[open] [data-ask=ok]').catch(() => {});
    await page.waitForFunction(() => (window as any).studio.ed.raw?.house === 'Other');
    await drafts(page, 'a => { delete a.home; delete a.at; }');
    await set(page, { perm: 'prompt' });
    await page.click('#file-button');
    await page.click('#menu-drafts button[role=menuitem]');
    await page.waitForFunction(() => (window as any).studio.ed.raw?.house === 'Edited');
    await save(page);
    await saved(page);
    const now = await files(page);
    assert.deepEqual([house(now['cottage/house.yaml']), house(now['other/house.yaml'])], ['Edited', 'Other']);
    assert.deepEqual(await log(page, 'saveAs'), []);
  });

  await part('refused', true, async (page) => {
    await opened(page, true);
    await edit(page, 'Edited');
    await restart(page, 'denied');
    await restore(page);
    await said(page, 'Not connected to its file');
    assert.match(await page.locator('#home-offer').innerText(), /This house lives in house\.yaml in cottage\s+The browser needs your OK[\s\S]*kept as a draft[\s\S]*Reconnect to cottage\s+Save somewhere else…/);
    await shot(page, 'refused-card');
    // Save asks, and writes nowhere
    await save(page);
    const ask = page.locator('.home-ask');
    await ask.waitFor();
    assert.match(await ask.innerText(), /Not saved: the house is not connected[\s\S]*Cancel\s+Download a copy\s+Save somewhere else…\s+Reconnect to cottage/);
    await shot(page, 'refused-ask');
    await page.keyboard.press('Escape');
    await ask.waitFor({ state: 'detached' });
    assert.deepEqual(await log(page, 'saveAs'), []);
    assert.equal((await drafts(page)).length, 1, 'the draft is there');
    // a downloaded copy is not a save
    await save(page);
    await Promise.all([page.waitForEvent('download'), (async () => { await ask.getByText('Download a copy').click(); await page.locator('dialog[open] [data-ask=ok]').click({ timeout: 1500 }).catch(() => {}); })()]);
    await said(page, 'Not connected to its file');
    // an edit made meanwhile stays, also in the draft, which still knows its folder
    await edit(page, 'Edited twice');
    assert.deepEqual((await drafts(page)).map((d) => [house(d.text), d.at]), [['Edited twice', 'folder']]);
    // refused once more: the folder is picked instead
    await page.click('#home-offer .primary');
    await page.waitForFunction(() => /Choose the folder again/.test(document.querySelector('#home-offer')?.textContent ?? ''));
    await page.click('#home-offer button:has-text("Not now")');
    assert.equal(await page.locator('#home-offer').count(), 0);
    await set(page, { ask: 'granted', pick: 'cottage' });
    await save(page);
    await ask.locator('.primary').click();
    await saved(page);
    assert.equal(house((await files(page))['cottage/house.yaml']), 'Edited twice', 'Reconnect from Save goes on to save');
    assert.deepEqual((await log(page, 'folder')).at(-1), 'house:cottage', 'the picker starts there');
    assert.deepEqual(await log(page, 'saveAs'), []);
  });

  await part('refused while open', true, async (page) => {
    await opened(page);
    await set(page, { perm: 'prompt', ask: 'denied' });
    await edit(page, 'Edited');
    await save(page);
    await page.locator('.home-ask').waitFor();
    await said(page, 'Not connected to its file');
    await set(page, { ask: 'granted' });
    await page.click('.home-ask .primary');
    await saved(page);
    assert.equal(house((await files(page))['cottage/house.yaml']), 'Edited');
  });

  await part('changed meanwhile', true, async (page) => {
    await opened(page);
    await edit(page, 'Edited');
    await restart(page);
    const theirs = yaml.replace('name: Studio', 'name: Named elsewhere');
    assert.notEqual(theirs, yaml);
    await write(page, 'cottage/house.yaml', theirs);
    await restore(page);
    await page.locator('#disk-offer').waitFor();
    assert.match(await page.locator('#disk-offer').innerText(), /changed by something else[\s\S]*Combine both/);
    await save(page);
    await page.locator('dialog[aria-label="File changed on disk"]').waitFor();
    assert.equal((await files(page))['cottage/house.yaml'], theirs, 'not written over');
    await page.keyboard.press('Escape');
    await page.click('#disk-offer [data-act=combine]');
    await page.waitForFunction(() => !document.querySelector('#disk-offer'));
    await save(page);
    await saved(page);
    const now = (await files(page))['cottage/house.yaml']!;
    assert.equal(house(now), 'Edited');
    assert.match(now, /name: Named elsewhere/);
  });

  await part('changed meanwhile, its start unknown', true, async (page) => {
    await opened(page);
    await edit(page, 'Edited');
    await drafts(page, 'a => { delete a.baseText; }');        // a full browser keeps the draft without it
    await restart(page);
    const theirs = yaml.replace('Workshop', 'Changed elsewhere');
    await write(page, 'cottage/house.yaml', theirs);
    await restore(page);
    await toast(page, /has changed since this draft/);
    await save(page);
    const dialog = page.locator('dialog[aria-label="File changed on disk"]');
    await dialog.waitFor();
    assert.equal(await dialog.getByText('Combine…').count(), 0);
    assert.equal((await files(page))['cottage/house.yaml'], theirs, 'not written over');
  });

  await part('moved', true, async (page) => {
    await opened(page);
    await edit(page, 'Edited');
    await restart(page);
    await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('cottage', { recursive: true }));
    await write(page, 'moved/house.yaml', yaml);
    await write(page, 'empty/notes.txt', 'x');
    await restore(page);
    await said(page, 'Not connected to its file');
    assert.match(await page.locator('#home-offer').innerText(), /moved, renamed or deleted[\s\S]*Choose the folder again…/);
    await set(page, { pick: 'empty' });
    await page.click('#home-offer .primary');
    await toast(page, /There is no house\.yaml in empty/);
    await said(page, 'Not connected to its file');
    await set(page, { pick: 'moved' });
    await page.click('#home-offer .primary');
    await said(page, 'Changes not saved yet · house.yaml in moved');
    assert.equal(await page.locator('#home-offer').count(), 0);
    await save(page);
    await saved(page);
    assert.equal(house((await files(page))['moved/house.yaml']), 'Edited');
    // gone while it is open
    // Chrome refuses while the editor still has the file it saved open: try again for a while
    await page.evaluate(async () => {
      for (let left = 50; ; left--) {
        try { return await (await navigator.storage.getDirectory()).removeEntry('moved', { recursive: true }); }
        catch (e) { if (!left || !['InvalidModificationError', 'NoModificationAllowedError'].includes((e as Error).name)) throw e; await new Promise((r) => setTimeout(r, 100)); }
      }
    });
    await edit(page, 'Again');
    await save(page);
    await page.locator('.home-ask').waitFor();
    assert.match(await page.locator('.home-ask').innerText(), /moved, renamed or deleted/);
    await page.locator('.home-ask').getByText('Save somewhere else…').click();
    await saved(page);
    await toast(page, /^Saved to house\.yaml\. This house now lives there\.$/);
    assert.equal(house((await files(page))['Downloads/house.yaml']), 'Again');
  });

  await part('no home yet, and Save as', true, async (page) => {
    await page.goto(server.url + '?example=sample&view=plan');
    await ready(page);
    await said(page, 'Not saved anywhere yet');
    await edit(page, 'Mine');
    await said(page, 'Not saved anywhere yet');
    await save(page);
    await saved(page);
    assert.deepEqual(await log(page, 'saveAs'), ['house:'], 'asked once where it will live, at once');
    await toast(page, /This house now lives there/);
    await said(page, /^Saved to house\.yaml · /);
    await save(page);
    assert.equal((await log(page, 'saveAs')).length, 1);
    // Save as starts in the house's folder, and the house moves
    await write(page, 'cottage/house.yaml', yaml);
    await openFolder(page, 'cottage');
    await menu(page, '#save-as');
    await toast(page, /^Saved to house\.yaml\. This house now lives there\.$/);
    assert.equal((await log(page, 'saveAs')).at(-1), 'house:cottage');
  });

  await part('no pickers', false, async (page) => {
    await page.goto(String(server.url));
    await menu(page, '#open-folder');
    assert.match(await page.locator('dialog[open]').innerText(), /Save keeps the house in this browser, and the folder is not changed/);
    await page.keyboard.press('Escape');
    await page.click('#start-examples [data-example=sample]');
    await ready(page);
    await said(page, 'Not saved anywhere yet');
    await edit(page, 'Mine');
    await save(page);
    await saved(page);
    await page.click('dialog[open] .primary');
    await said(page, 'Only in this browser');
    await Promise.all([page.waitForEvent('download'), page.click('#house-name .home-copy')]);
    await said(page, 'Only in this browser');
    await edit(page, 'Mine again');
    await said(page, 'Changes not saved yet');
    await shot(page, 'browser-only-changed');
  });

  // #807: dropped on the page. The browser lets a dropped folder be read only: the first Save asks for all of it
  const drop = (page: Page, paths: string[], asFiles = false) => page.evaluate(async ([paths, asFiles]) => {
    const items = await Promise.all((paths as string[]).map(async (path) => {
      let h: any = await navigator.storage.getDirectory();
      const parts = path.split('/');
      for (const p of parts.slice(0, -1)) h = await h.getDirectoryHandle(p);
      h = await h.getDirectoryHandle(parts.at(-1)!).catch(() => h.getFileHandle(parts.at(-1)!));
      const entry = async (x: any): Promise<any> => {
        if (x.kind === 'file') { const f = await x.getFile(); return { isDirectory: false, name: x.name, file: (ok: any) => ok(f) }; }
        const all: any[] = [];
        for await (const [, c] of x.entries()) all.push(await entry(c));
        return { isDirectory: true, name: x.name, createReader: () => { const left = [...all]; return { readEntries: (ok: any) => ok(left.splice(0, 1)) }; } };
      };
      const e = await entry(h), file = h.kind === 'file' ? await h.getFile() : null;
      return { kind: 'file', webkitGetAsEntry: () => e, getAsFile: () => file, ...(asFiles ? {} : { getAsFileSystemHandle: async () => h }) };
    }));
    const ev = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'dataTransfer', { value: { items, types: ['Files'], files: items.map((i) => i.getAsFile()).filter(Boolean) } });
    (document.querySelector('#empty:not(.hidden)') ?? document.querySelector('#viewport'))!.dispatchEvent(ev);
    if (!ev.defaultPrevented) throw new Error('the browser would open the file itself');
  }, [paths, asFiles] as const);
  const named = (page: Page, name: string) => page.waitForFunction((n) => (window as any).studio?.ed.raw?.house === n && (window as any).studio.ed.ready, name);

  for (const project of [false, true]) await part(`dropped ${project ? 'project' : 'folder'}`, true, async (page) => {
    await write(page, 'cottage/house.yaml', yaml);
    if (project) await write(page, 'cottage/project.yaml', manifest);
    await write(page, 'other/house.yaml', yaml.replace('Workshop', 'Other'));
    await set(page, { perm: 'prompt' });
    await page.goto(String(server.url));
    assert.ok(await page.locator('.start-drop').isVisible());
    await shot(page, 'drop-start');
    await drop(page, ['cottage']);
    await named(page, 'Workshop');
    await said(page, 'Saved to house.yaml in cottage');
    assert.deepEqual(await log(page, 'asked'), [], 'opening asks for nothing');
    await edit(page, 'Edited');
    await save(page);
    await saved(page);
    assert.deepEqual([await log(page, 'asked'), await log(page, 'saveAs')], [['readwrite'], []]);
    assert.equal(house((await files(page))['cottage/house.yaml']), 'Edited');
    // unsaved changes are asked about, and No keeps the house
    await edit(page, 'Unsaved');
    await drop(page, ['other']);
    await page.click('dialog[open] [data-ask=cancel]');
    assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.house), 'Unsaved');
    await drop(page, ['other', 'cottage']);
    await page.click('dialog[open] [data-ask=ok]');
    await named(page, 'Other');
    await toast(page, /^One house at a time: other\.$/);
  });

  await part('dropped file', true, async (page) => {
    await write(page, 'docs/villa.yaml', yaml);
    await write(page, 'docs/shopping.yaml', 'milk: 2\n');
    await page.goto(String(server.url));
    await drop(page, ['docs/villa.yaml']);
    await named(page, 'Workshop');
    await edit(page, 'Edited');
    await save(page);
    await saved(page);
    assert.equal(house((await files(page))['docs/villa.yaml']), 'Edited');
    await drop(page, ['docs/shopping.yaml']);        // no house: said, and the open one stays
    await page.waitForFunction(() => /shopping\.yaml/.test(document.querySelector('dialog[open]')?.textContent ?? ''));
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.house), 'Edited');
  });

  for (const what of ['cottage', 'cottage/house.yaml']) await part(`dropped without file access: ${what}`, false, async (page) => {
    await write(page, 'cottage/house.yaml', yaml);
    await write(page, 'cottage/models/a.glb', 'x');
    await write(page, 'photos/a.txt', 'x');
    await page.goto(String(server.url));
    await drop(page, [what], true);
    await named(page, 'Workshop');
    assert.deepEqual(await page.evaluate(async () => { const s = (window as any).studio.ed.source; return [s.handle, s.home.kind, await s.readFile('models/a.glb').then((b: Uint8Array) => b.length, () => 'no')]; }), [null, 'browser', what === 'cottage' ? 1 : 'no']);
    await drop(page, ['photos'], true);
    await page.waitForFunction(() => /No house file \(\.yaml\) in photos/.test(document.querySelector('dialog[open]')?.textContent ?? ''));
  });

  // a real drop from outside the page, as Chrome gives it
  await part('dropped for real', true, async (page) => {
    const dir = join(mkdtempSync(join(tmpdir(), 'hs-drop-')), 'lake.hstudio');
    mkdirSync(dir);
    writeFileSync(join(dir, 'house.yaml'), yaml);
    await page.goto(String(server.url));
    await page.waitForSelector('#start-open');
    const cdp = await page.context().newCDPSession(page);
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await cdp.send('Input.dispatchDragEvent', { type, x: 640, y: 400, data: { items: [], files: [dir], dragOperationsMask: 1 } });
    await named(page, 'Workshop');
    await said(page, 'Saved to house.yaml in lake');
    assert.equal(await page.evaluate(() => (window as any).studio.ed.source.handle.constructor.name), 'FileSystemFileHandle');
  });

  // the words fit: the bar is as high as without them, nothing lies over anything, and the first words are read
  const long = 'The old summer cottage by the northern lake with the red barn';
  for (const [lang, theme] of [['en', 'light'], ['sv', 'dark']] as const) {
    await part(`layout ${lang}`, true, async (page) => {
      await write(page, `${long}/house.yaml`, yaml);
      await write(page, 'Sommarstugan/house.yaml', yaml);
      await set(page, { 'home-studio:language': lang, 'home-studio:theme': theme });
      await page.goto(String(server.url));
      const fits = async (what: string, tag: string) => {
        for (const width of [1280, 1024, 901, 900, 820, 390]) {
          await page.setViewportSize({ width, height: width < 500 ? 800 : 860 });
          await page.waitForTimeout(150);
          const r = await page.evaluate(() => {
            const bar = document.querySelector<HTMLElement>('#toolbar')!, high = bar.offsetHeight;
            const src = document.querySelector<HTMLElement>('#house-name .source')!;
            src.style.setProperty('display', 'none', 'important');
            const without = bar.offsetHeight;
            src.style.removeProperty('display');
            const seen = [...document.querySelectorAll('#toolbar > *, #toolbar .file-wrap > button')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().width && !e.matches('.file-wrap, .spacer')).map((e) => ({ n: e.id || e.className, r: e.getBoundingClientRect() }));
            const wrong = seen.flatMap((a, i) => [...(a.r.right > innerWidth + 0.5 ? [`${a.n} off screen`] : []), ...seen.slice(i + 1).filter((b) => a.r.right > b.r.left + 0.5 && b.r.right > a.r.left + 0.5).map((b) => `${a.n} over ${b.n}`)]);
            const words = [...document.querySelectorAll<HTMLElement>('.home-words')].find((e) => e.getClientRects().length);
            return { high, without, wrong, scroll: document.documentElement.scrollWidth, words: words?.getBoundingClientRect().width ?? 0, line: document.querySelector<HTMLElement>('#home-line')!.offsetHeight };
          });
          const at = `${what}, ${lang}, ${width} px`;
          assert.deepEqual(r.wrong, [], at);
          assert.equal(r.high, r.without, `${at}: the bar is no higher`);
          assert.ok(r.scroll <= width, `${at}: no sideways scroll`);
          assert.ok(r.words >= 85, `${at}: the first words are there (${r.words} px)`);
          assert.ok(width > 900 ? r.line === 0 : r.line > 0 && r.line <= 30, `${at}: the line is ${r.line} px`);
          if ([1280, 820, 390].includes(width)) await shot(page, `${tag}-${width}-${lang}-${theme}`);
        }
      };
      await openFolder(page, 'Sommarstugan');
      await fits('saved', 'saved');
      await page.setViewportSize({ width: 1280, height: 860 });
      await openFolder(page, long);
      await fits('saved, long folder', 'saved-long');
      await edit(page, long);
      await fits('changed, long names', 'changed-long');
      await restart(page, 'denied');
      await page.setViewportSize({ width: 1280, height: 860 });
      await restore(page);
      await fits('not connected', 'lost');
      const box = (await page.locator('#home-offer').boundingBox())!;
      assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.height < 260, `the card fits a phone (${box.height} px)`);
      await page.keyboard.press('Control+s');
      await page.locator('.home-ask').waitFor();
      await shot(page, `lost-ask-390-${lang}-${theme}`);
      const ask = (await page.locator('.home-ask').boundingBox())!;
      assert.ok(ask.x >= 0 && ask.x + ask.width <= 390, 'the question fits a phone');
    }, { locale: lang === 'sv' ? 'sv-SE' : 'en-US' });
  }
  assert.deepEqual(errors, []);
  console.log('save-home: ok');
} finally {
  await browser.close();
  server.stop(true);
}

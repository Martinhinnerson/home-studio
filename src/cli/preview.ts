import { parseArgs } from 'node:util';
import { dirname, resolve, sep } from 'node:path';
import { realpath, readFile, writeFile } from 'node:fs/promises';

import { planSvg } from '../app/plan.ts';
import { loadHouse } from '../core/index.ts';

const help = 'home-studio preview house.yaml --out view.png (or --view plan --out floor.svg) [--floor ID] [--focus UID] [--view iso|plan] [--fast]';

export async function runPreview(args: string[]) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    view: { type: 'string', default: 'iso' }, floor: { type: 'string' }, focus: { type: 'string' },
    out: { type: 'string' }, fast: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) return console.log(help);
  const svg = values.view === 'plan' && !values.focus && values.out?.toLowerCase().endsWith('.svg');
  if (!values.out || (!svg && !values.out.toLowerCase().endsWith('.png')) || positionals.length !== 1 || !['iso','plan'].includes(values.view!)) throw Error(help);
  const input = await realpath(positionals[0]);
  const text = await readFile(input, 'utf8');
  const { house, warnings } = loadHouse(text, { dir: dirname(input), lenient: true });
  const floors = [...house.floors].sort((a,b) => a.z - b.z);
  const floor = values.floor ?? (floors.find(f => f.z >= 0) ?? floors.at(-1))?.id;
  if (!floor || !floors.some(f => f.id === floor)) throw Error('Choose a floor from: ' + floors.map(f => f.id).join(', '));
  if (svg) {
    await writeFile(values.out, planSvg(floors.find(f => f.id === floor)!), {flag: 'wx'});
    return console.log(JSON.stringify({ file: values.out, floor, view: 'plan', warnings: warnings.slice(0,3) }));
  }
  const { chromium } = await import('playwright-core');
  const { serveEditor } = await import('../app/server.ts');
  const width = values.fast ? 720 : 1280, height = width * 0.75;
  // Only serve editor code. Supply the document and local models privately to this tab.
  const server = serveEditor(() => new Map());
  try {
    const browser = await chromium.launch({
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
      args: ['--enable-unsafe-swiftshader'],
    });
    try {
      const page = await browser.newPage({ viewport: { width, height } });
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== server.url.origin) return route.abort();
        if (!url.pathname.startsWith('/models/')) return route.continue();
        const path = await realpath(resolve(dirname(input), decodeURIComponent(url.pathname.slice(8)))).catch(() => '');
        if (!path.startsWith(dirname(input) + sep) || !path.toLowerCase().endsWith('.glb')) return route.abort();
        return route.fulfill({ path });
      });
      await page.goto(server.url + '?view=' + (values.view === 'plan' ? 'plan' : 'floor'));
      await page.addStyleTag({ content: '#viewport {position:fixed;inset:0;z-index:100} #viewport > :not(canvas) {display:none!important}' });
      await page.evaluate(({ text, floor, fast }) => {
        const { ed, vp } = (window as any).studio;
        vp.drawing = false;
        vp.renderer.shadowMap.enabled = !fast && vp.mode !== 'plan';
        vp.gridOverride = false;
        vp.resize();
        ed.load(text, { name: 'preview', label: 'preview', handle: null, readFile: async (name: string) => {
          const r = await fetch('/models/' + encodeURIComponent(name));
          if (!r.ok) throw Error('Missing model: ' + name);
          return new Uint8Array(await r.arrayBuffer());
        }});
        vp.floor = ed.raw.floors.findIndex((f: any) => f.id === floor);
      }, { text, floor, fast: values.fast });
      await page.waitForFunction(() => {
        const { ed } = (window as any).studio;
        return ed.ready || ed.error;
      });
      const bounds = await page.evaluate(async focus => {
        const { ed, vp } = (window as any).studio;
        if (ed.error) throw Error(ed.error);
        if (focus && !vp.focusItem(focus)) throw Error('No visible item with ID ' + focus);
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        const r = vp.el.getBoundingClientRect();
        return [[r.left,r.top], [r.right,r.top], [r.right,r.bottom], [r.left,r.bottom]].map(([clientX,clientY]) =>
          vp.floorPoint({clientX,clientY})?.map((v: number) => Number(v.toFixed(3))) ?? null);
      }, values.focus);
      const png = await page.locator('#viewport canvas').screenshot({ type: 'png' });
      await writeFile(values.out, png, { flag: 'wx' });
      console.log(JSON.stringify({ file: values.out, width, height, floor, view: values.view, focus: values.focus,
        floorCornersMetres: bounds, warnings: warnings.slice(0, 3) }));
    } finally { await browser.close(); }
  } finally { server.stop(true); }
}

import { parseArgs } from 'node:util';
import { dirname, join, resolve, sep } from 'node:path';
import { realpath, readFile, writeFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { planBounds } from '../app/plan.ts';
import { loadHouse } from '../core/index.ts';
import { pathOf } from '../geom/furniture-library.ts';
import { DEFAULT_LAYERS, LAYERS, findFont, floorHasFocus, focusBox3, focusRect, itemRect, planPreview, rasterise, sitePreview, type Layer } from './render-plan.ts';

const LIBRARY = resolve(dirname(fileURLToPath(import.meta.url)), '../../library');
const help = `home-studio preview house.yaml --out FILE [--floor ID] [--focus ID] [--view iso|plan] [--fast] [--pixels N] [--layers LIST]
  iso (default): one floor from the built scene in a fixed camera, no shadows, no app chrome; FILE is .png (needs Chrome).
  plan: FILE is .svg or .png (PNG is rasterised headless by resvg-wasm; no Chrome).
  --floor site (plan only): the site plan: the plot, the house's footprint, garden features (site.features) and outdoor things
  --focus  an item id/uid (plan also: room key, wall or sensor src; site: a feature or outdoor thing); picks its floor and frames it
  --pixels plan pixel budget, width x height (default 400000)   --width  iso width in px (default 1280, --fast 720)
  --layers rooms,walls,furniture,devices,labels,ids,relief (plan; relief = hill-shade of a sloped site; default ${DEFAULT_LAYERS.join(',')}; ids = item uids on the plan)
Prints one JSON line: size, extent/bounds in metres, and items omitted or drawn approximately (plan) or missing models (iso).`;

async function exists(p: string) { try { await access(p); return true; } catch { return false; } }

export async function runPreview(args: string[]) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    view: { type: 'string', default: 'iso' }, floor: { type: 'string' }, focus: { type: 'string' },
    out: { type: 'string' }, fast: { type: 'boolean' }, help: { type: 'boolean' },
    pixels: { type: 'string' }, layers: { type: 'string' }, width: { type: 'string' },
  } });
  if (values.help) return console.log(help);
  const out = values.out?.toLowerCase() ?? '';
  const plan = values.view === 'plan';
  if (!values.out || !['iso','plan'].includes(values.view!) || positionals.length !== 1 ||
      !(out.endsWith('.png') || plan && out.endsWith('.svg'))) throw Error(help);
  const layers = (values.layers?.split(',').filter(Boolean) ?? DEFAULT_LAYERS) as Layer[];
  const bad = layers.find(l => !LAYERS.includes(l));
  if (bad) throw Error(`Unknown layer '${bad}'. Layers: ${LAYERS.join(', ')}`);
  const num = (v: string | undefined, name: string) => {
    if (v === undefined) return undefined;
    if (!(Number(v) > 0)) throw Error(`--${name} must be a positive number`);
    return Number(v);
  };
  const pixels = num(values.pixels, 'pixels'), widthArg = num(values.width, 'width');
  const t0 = performance.now();
  const input = await realpath(positionals[0]);
  const text = await readFile(input, 'utf8');
  const { house, warnings } = loadHouse(text, { dir: dirname(input), lenient: true });
  if (values.floor === 'site') {
    if (!plan) throw Error('The site has a plan view only: use --view plan with --floor site');
    const font = findFont();
    const r = sitePreview(house, { layers, pixels, focus: values.focus, font: out.endsWith('.svg') || !!font });
    const bytes = out.endsWith('.svg') ? (await writeFile(values.out, r.svg, { flag: 'wx' }), Buffer.byteLength(r.svg))
      : await rasterise(r.svg, r.width, font).then(async (png) => (await writeFile(values.out!, png, { flag: 'wx' }), png.byteLength));
    return console.log(JSON.stringify({ file: values.out, bytes, width: r.width, height: r.height, pxPerMetre: r.pxPerMetre,
      floor: 'site', view: 'plan', focus: values.focus, extentMetres: r.extent, layers: r.layers, features: house.site.features?.length ?? 0,
      omitted: r.omitted, approximate: r.approximate, ms: Math.round(performance.now() - t0), warnings: warnings.slice(0,3) }));
  }
  const floors = [...house.floors].sort((a,b) => a.z - b.z);
  const floorList = 'Choose a floor from: ' + floors.map(f => f.id).join(', ');
  let floor = values.floor ?? (values.focus ? floors.find(f => floorHasFocus(f, values.focus!))?.id : undefined) ??
    (floors.find(f => f.z >= 0) ?? floors.at(-1))?.id;
  if (!floor || !floors.some(f => f.id === floor)) throw Error(floorList);
  const f = floors.find(x => x.id === floor)!;
  if (values.focus && !floorHasFocus(f, values.focus)) throw Error(`No item, room or wall '${values.focus}' on floor ${floor}`);
  if (plan) {
    const font = findFont();
    const r = planPreview(f, { layers, pixels, focus: values.focus, font: out.endsWith('.svg') || !!font });
    let bytes: number;
    if (out.endsWith('.svg')) { await writeFile(values.out, r.svg, { flag: 'wx' }); bytes = Buffer.byteLength(r.svg); }
    else {
      const png = await rasterise(r.svg, r.width, font);
      await writeFile(values.out, png, { flag: 'wx' });
      bytes = png.byteLength;
    }
    return console.log(JSON.stringify({ file: values.out, bytes, width: r.width, height: r.height, pxPerMetre: r.pxPerMetre,
      floor, view: 'plan', focus: values.focus, extentMetres: r.extent, layers: r.layers,
      omitted: r.omitted, approximate: r.approximate, ms: Math.round(performance.now() - t0), warnings: warnings.slice(0,3) }));
  }
  // The viewer wants an item's uid; accept its id too.
  const item = values.focus ? [...f.furniture, ...f.devices, ...f.lamps].find(i => i.uid === values.focus || i.id === values.focus) : undefined;
  const focusUid = item?.uid ?? values.focus;
  // Anything else the plan can focus (a stair, wall or room) is framed by its own 3D box, not a mesh uid.
  const focusBox = values.focus && !item ? focusBox3(f, values.focus) : undefined;
  if (values.focus && !item && f.rooms.some(r => r.key === values.focus)) {
    console.error(`--focus ${values.focus} is a room key: room keys need --view plan (iso frames items by id or uid)`);
    process.exitCode = 2;
    return;
  }
  if (values.focus && !item && ['motion', 'leaks', 'power'].some(k => values.focus!.startsWith(`${f.id}.${k}[`))) {
    throw Error('Sensor references need --view plan');
  }
  // A model file that is not there would fail the whole build: name them first.
  const missingModels: string[] = [];
  for (const i of [...f.furniture, ...f.devices]) {
    if (!i.model) continue;
    const g = pathOf(i.model).glb;
    const file = g.startsWith('library:') ? join(LIBRARY, g.slice(8)) : resolve(dirname(input), g);
    if (!await exists(file)) missingModels.push(`${i.uid}: ${i.model}`);
  }
  if (missingModels.length) throw Error('Missing models (the scene cannot be built): ' + missingModels.join('; '));
  const { launchChrome, closeChrome } = await import('./chrome.ts');
  const { serveEditor } = await import('../app/server.ts');
  const width = Math.round(widthArg ?? (values.fast ? 720 : 1280)), height = Math.round(width * 0.75);
  // Only serve editor code. Supply the document and local models privately to this tab.
  const server = serveEditor(() => new Map());
  try {
    const browser = await launchChrome();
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
        vp.renderer.shadowMap.enabled = false;   // previews are shadowless: faster, and the same every time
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
      const bounds = await page.evaluate(async ({ focus, box }) => {
        const { ed, vp } = (window as any).studio;
        if (ed.error) throw Error(ed.error);
        // The first model frames the whole house: wait for it so the focus is the last framing.
        for (let i = 0; i < 300 && !vp.framed; i++) await new Promise(resolve => setTimeout(resolve, 20));
        if (box) vp.focusBox(box.slice(0, 3), box.slice(3));
        else if (focus && !vp.focusItem(focus)) throw Error('No visible item with ID ' + focus);
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        const r = vp.el.getBoundingClientRect();
        return [[r.left,r.top], [r.right,r.top], [r.right,r.bottom], [r.left,r.bottom]].map(([clientX,clientY]) =>
          vp.floorPoint({clientX,clientY})?.map((v: number) => Number(v.toFixed(3))) ?? null);
      }, { focus: focusUid, box: focusBox });
      const png = await page.locator('#viewport canvas').screenshot({ type: 'png' });
      await writeFile(values.out, png, { flag: 'wx' });
      const fb = planBounds(f), fr = values.focus ? focusRect(f, values.focus) ?? (item && itemRect(item)) : undefined;
      const m = (n: number) => Number(n.toFixed(3));
      console.log(JSON.stringify({ file: values.out, bytes: png.byteLength, width, height, floor, view: 'iso', focus: values.focus,
        dimensionsMetres: { floorWidth: m(fb[2]-fb[0]), floorDepth: m(fb[3]-fb[1]), height: f.height, z: f.z,
          ...(fr ? { focusWidth: m(fr[2]-fr[0]), focusDepth: m(fr[3]-fr[1]) } : {}) },
        floorBoundsMetres: fb.map(m), focusBoundsMetres: fr?.map(m), viewCornersOnFloorMetres: bounds,
        missingModels, shadows: false, ms: Math.round(performance.now() - t0), warnings: warnings.slice(0, 3) }));
    } finally { await closeChrome(browser); }
  } finally { server.stop(true); }
}

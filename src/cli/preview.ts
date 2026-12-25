import { parseArgs } from 'node:util';
import { dirname, join, resolve, sep } from 'node:path';
import { realpath, readFile, writeFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { parse as parseYaml } from 'yaml';

import { planBounds } from '../app/plan.ts';
import { loadHouse } from '../core/index.ts';
import { pathOf } from '../geom/furniture-library.ts';
import { DEFAULT_LAYERS, LAYERS, findFont, floorHasFocus, focusBox3, focusRect, itemRect, planPreview, rasterise, sitePreview, type Layer, type PlanResult } from './render-plan.ts';
import { DEFAULT_MARK_KINDS, DEFAULT_MAX_MARKS, MARK_KINDS, SITE_MARK_KINDS, idMap, markPlan, markSite, siteIdMap, type MarkKind } from './render-marks.ts';
import { ISO_MARK_KINDS, idMapInPage, isoColours, isoTargets, markIso, seenInPage } from './render-iso-marks.ts';
import { collisionFrame, markCollisions } from './render-collisions.ts';
import { elevationPreview } from './render-elevation.ts';
import { idColour, type MarkLegend } from './marks.ts';
import { PROFILES, profileName } from '../viewer/profiles.ts';
import type { Floor, Rect, Side } from '../core/spec.ts';

const LIBRARY = resolve(dirname(fileURLToPath(import.meta.url)), '../../library');
const help = `home-studio preview house.yaml --out FILE [--floor ID] [--focus ID] [--view iso|plan] [--fast] [--pixels N] [--layers LIST]
  iso (default): one floor from the built scene in a fixed camera, no app chrome; FILE is .png (needs Chrome).
  --floor all (iso): the whole house from outside, with its roofs, like the editor's Outside view
  --profile draft|studio|presentation (iso; default draft): draft has no shadows and a fixed pixel ratio, so the same
    house gives the same image; studio adds sun shadows; presentation also draws at 2x and scales down (smoother edges)
  plan: FILE is .svg or .png (PNG is rasterised headless by resvg-wasm; no Chrome).
  --floor site (plan only): the site plan: the plot, the house's footprint, garden features (site.features) and outdoor things
  --focus  an item id/uid (plan also: room key, wall or sensor src; site: a feature or outdoor thing); picks its floor and frames it
  --pixels plan pixel budget, width x height (default 400000)   --width  iso width in px (default 1280, --fast 720)
  --layers rooms,walls,furniture,devices,labels,ids,relief (plan; relief = hill-shade of a sloped site; default ${DEFAULT_LAYERS.join(',')}; ids = item uids on the plan)
  --view elevation --wall ID --side n|s|e|w: one face of a wall with its openings, the things against it and their heights (.svg or .png, no Chrome)
  --bounds x0,y0,x1,y1 (plan) crop to exactly these metres (--bounds=-1,0,4,3 when x0 is negative)
  --marks number the visible objects (3D: only what the camera sees) and write the legend beside the image (FILE.marks.json, or --legend FILE)
  --mark-kinds items,openings,stairs,sensors,walls,rooms,features (default ${DEFAULT_MARK_KINDS.join(',')}; site ${SITE_MARK_KINDS.join(',')};
    iso ${ISO_MARK_KINDS.join(',')}, no others)   --max-marks N (default ${DEFAULT_MAX_MARKS})
  --idmap FILE a second image in the same frame, each object one flat colour (exact, unsmoothed), with the colour-to-id
    lookup in the legend file (plan and elevation: .png or .svg; 3D: .png)
  --collisions (plan; implied view) highlight and number only what overlaps or blocks something (overlap, door swing,
    walkway, inside a wall: the tour's findings, without those in inspect.ignore); the legend lists each pair and its size
  --xray (3D) walls and roofs see-through; with --marks, what is behind them counts as seen
Prints one JSON line: size, extent/bounds in metres, and items omitted or drawn approximately (plan) or missing models (iso).`;

async function exists(p: string) { try { await access(p); return true; } catch { return false; } }

const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('base64url');
const revisionOf = sha;   // the revision inspect and edit --expect use
const sidecar = (out: string) => out.replace(/\.(png|svg)$/i, '') + '.marks.json';
/** What the legend says of the image; a PNG's own header must agree with it. */
function imageInfo(file: string, data: Uint8Array, width: number, height: number) {
  if (file.toLowerCase().endsWith('.png')) {
    const png = Buffer.from(data.buffer, data.byteOffset, data.byteLength), w = png.readUInt32BE(16), h = png.readUInt32BE(20);
    if (w !== width || h !== height) throw Error(`The image came out ${w}x${h}, not ${width}x${height}`);
  }
  return { file, width, height, bytes: data.byteLength, sha256: sha(data) };
}
const withoutHash = <T extends { sha256: string }>({ sha256: _, ...rest }: T) => rest;
const writeLegend = (file: string, legend: MarkLegend) => writeFile(file, JSON.stringify(legend) + '\n', { flag: 'wx' });
/** Refuse before writing anything, so a taken name never leaves half of the outputs behind. */
async function fresh(files: (string | undefined)[]) {
  const named = files.filter((f): f is string => !!f).map(f => resolve(f));
  if (new Set(named).size !== named.length) throw Error('The image, ID map and legend need different files');
  for (const f of named) if (await exists(f)) throw Error(`EEXIST: file already exists: ${f}`);
}
const modelReader = (dir: string) => async (p: string) =>
  new Uint8Array(await readFile(p.startsWith('library:') ? join(LIBRARY, p.slice(8)) : resolve(dir, p)));

/** `signal` (3D view): abort closes this call's Chrome and rejects. The caller then handles SIGINT and SIGTERM itself. */
export async function runPreview(args: string[], emit: (summary: object) => void = (o) => console.log(JSON.stringify(o)), signal?: AbortSignal) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    view: { type: 'string' }, collisions: { type: 'boolean' }, xray: { type: 'boolean' }, floor: { type: 'string' }, focus: { type: 'string' },
    out: { type: 'string' }, fast: { type: 'boolean' }, help: { type: 'boolean' },
    pixels: { type: 'string' }, layers: { type: 'string' }, width: { type: 'string' },
    marks: { type: 'boolean' }, 'mark-kinds': { type: 'string' }, 'max-marks': { type: 'string' }, legend: { type: 'string' },
    idmap: { type: 'string' }, profile: { type: 'string' }, bounds: { type: 'string' }, wall: { type: 'string' }, side: { type: 'string' },
  } });
  if (values.help) return console.log(help);
  const out = values.out?.toLowerCase() ?? '';
  values.view ??= values.collisions ? 'plan' : 'iso';
  if (values.collisions) {
    if (values.view !== 'plan') throw Error('--collisions draws on the plan: leave out --view or use --view plan');
    const other = (['marks', 'idmap', 'mark-kinds', 'max-marks'] as const).find(k => values[k] !== undefined);
    if (other) throw Error(`--collisions numbers its own things: it takes no --${other}`);
  }
  const plan = values.view === 'plan';
  const elevation = values.view === 'elevation';
  if (!values.out || !['iso','plan','elevation'].includes(values.view!) || positionals.length !== 1 ||
      !(out.endsWith('.png') || (plan || elevation) && out.endsWith('.svg'))) throw Error(help);
  const only = (flags: string[], ok: boolean, views: string) => {
    const used = flags.find(k => values[k as keyof typeof values] !== undefined);
    if (used && !ok) throw Error(`--${used} needs ${views}`);
  };
  only(['bounds'], plan, '--view plan');
  only(['xray'], !plan && !elevation, '--view iso');
  only(['wall', 'side'], elevation, '--view elevation');
  only(['profile'], !plan && !elevation, '--view iso');
  only(['mark-kinds', 'max-marks'], !elevation, '--view plan or iso');
  only(['mark-kinds', 'max-marks'], !!values.marks, '--marks');
  only(['legend'], !!(values.marks || values.idmap || values.collisions), '--marks, --idmap or --collisions');
  const idmapOut = values.idmap?.toLowerCase();
  if (idmapOut && !(idmapOut.endsWith('.png') || (plan || elevation) && idmapOut.endsWith('.svg'))) throw Error(plan || elevation ? '--idmap FILE is .png or .svg' : '--idmap FILE is .png in 3D');
  only(['focus', 'layers'], !elevation, '--view plan or iso');
  if (elevation && (!values.wall || !['n','s','e','w'].includes(values.side!))) throw Error('--view elevation needs --wall ID and --side n|s|e|w');
  let bounds: Rect | undefined;
  if (values.bounds !== undefined) {
    const b = values.bounds.split(',').map(x => x.trim() ? Number(x) : NaN);
    if (b.length !== 4 || !b.every(Number.isFinite) || !(b[2] > b[0] && b[3] > b[1])) throw Error('--bounds is x0,y0,x1,y1 in metres with x1 > x0 and y1 > y0');
    if (values.focus) throw Error('Use either --bounds or --focus');
    bounds = b as Rect;
  }
  const kinds = values['mark-kinds']?.split(',').filter(Boolean) as MarkKind[] | undefined;
  const badKind = kinds?.find(k => !MARK_KINDS.includes(k));
  if (badKind) throw Error(`Unknown mark kind '${badKind}'. Kinds: ${MARK_KINDS.join(', ')}`);
  const notInIso = values.view === 'iso' ? kinds?.find(k => !ISO_MARK_KINDS.includes(k)) : undefined;
  if (notInIso) throw Error(`The 3D view marks ${ISO_MARK_KINDS.join(', ')} only: use --view plan for '${notInIso}'`);
  const layers = (values.layers?.split(',').filter(Boolean) ?? DEFAULT_LAYERS) as Layer[];
  const bad = layers.find(l => !LAYERS.includes(l));
  if (bad) throw Error(`Unknown layer '${bad}'. Layers: ${LAYERS.join(', ')}`);
  const num = (v: string | undefined, name: string) => {
    if (v === undefined) return undefined;
    if (!(Number(v) > 0)) throw Error(`--${name} must be a positive number`);
    return Number(v);
  };
  const pixels = num(values.pixels, 'pixels'), widthArg = num(values.width, 'width');
  const maxMarks = num(values['max-marks'], 'max-marks');
  const t0 = performance.now();
  const input = await realpath(positionals[0]);
  const text = await readFile(input, 'utf8');
  const { house, warnings } = loadHouse(text, { dir: dirname(input), lenient: true });
  if (elevation) {
    const font = findFont();
    if (!font && (values.marks || out.endsWith('.png'))) throw Error('No font for the elevation\'s text (set HOME_STUDIO_FONT)');
    const r = await elevationPreview(house, parseYaml(text), { wall: values.wall!, side: values.side as Side, floor: values.floor, pixels,
      family: font?.family ?? 'sans-serif', readFile: modelReader(dirname(input)) });
    const image = out.endsWith('.svg') ? Buffer.from(r.svg) : await rasterise(r.svg, r.width, font);
    const map = idmapOut ? r.idmap : undefined;
    const mapImage = map && (idmapOut!.endsWith('.svg') ? Buffer.from(map.svg) : await rasterise(map.svg, r.width, undefined));
    const legendFile = values.marks || map ? values.legend ?? sidecar(values.out) : undefined;
    await fresh([values.out, values.idmap, legendFile]);
    const info = imageInfo(values.out, image, r.width, r.height);
    const mapInfo = map && withoutHash(imageInfo(values.idmap!, mapImage!, r.width, r.height));
    await writeFile(values.out, image, { flag: 'wx' });
    if (mapImage) await writeFile(values.idmap!, mapImage, { flag: 'wx' });
    if (legendFile) await writeLegend(legendFile, { version: 1, view: 'elevation', revision: revisionOf(text), floor: r.floor,
      crop: [0, 0, r.face.length, r.face.height], wall: r.wall, side: r.side, image: info, marks: values.marks ? r.marks : [],
      ...(map ? { idmap: { ...mapInfo!, background: map.background,
        // numbers only where the picture shows them
        colours: values.marks ? map.colours : Object.fromEntries(Object.entries(map.colours).map(([c, { n: _, ...v }]) => [c, v])) } } : {}) });
    return emit({ file: values.out, bytes: image.byteLength, width: r.width, height: r.height, pxPerMetre: r.pxPerMetre,
      floor: r.floor, view: 'elevation', wall: r.wall, side: r.side, face: r.face, objects: r.objects, legend: legendFile,
      idmap: map && { ...mapInfo, colours: Object.keys(map.colours).length },
      approximate: r.approximate, ms: Math.round(performance.now() - t0), warnings: warnings.slice(0,3) });
  }
  async function printMarked(r: PlanResult, floorId: string, font: ReturnType<typeof findFont>, extra: object,
    mark: (family: string) => ReturnType<typeof markPlan> & { collisions?: MarkLegend['collisions'] }, colour: (marks: MarkLegend['marks']) => ReturnType<typeof idMap>) {
    const svgOut = out.endsWith('.svg');
    if ((values.marks || values.collisions) && !svgOut && !font) throw Error('No font for the mark numbers (set HOME_STUDIO_FONT)');
    const marked = values.marks || values.collisions ? mark(font?.family ?? 'sans-serif') : undefined;
    const svg = marked?.svg ?? r.svg;
    const image = svgOut ? Buffer.from(svg) : await rasterise(svg, r.width, font);
    const map = idmapOut ? colour(marked?.marks ?? []) : undefined;
    const mapImage = map && (idmapOut!.endsWith('.svg') ? Buffer.from(map.svg) : await rasterise(map.svg, r.width, undefined));
    const legendFile = values.legend ?? sidecar(values.out!);
    await fresh([values.out!, values.idmap, legendFile]);
    const info = imageInfo(values.out!, image, r.width, r.height);
    const mapInfo = map && withoutHash(imageInfo(values.idmap!, mapImage!, r.width, r.height));
    await writeFile(values.out!, image, { flag: 'wx' });
    if (mapImage) await writeFile(values.idmap!, mapImage, { flag: 'wx' });
    await writeLegend(legendFile, { version: 1, view: 'plan', revision: revisionOf(text), floor: floorId, crop: r.extent,
      image: info, marks: marked?.marks ?? [], unlabelled: marked?.unlabelled, collisions: marked?.collisions,
      ...(map ? { idmap: { ...mapInfo!, background: map.background, colours: map.colours } } : {}) });
    emit({ file: values.out, bytes: image.byteLength, width: r.width, height: r.height, pxPerMetre: r.pxPerMetre,
      floor: floorId, view: 'plan', focus: values.focus, extentMetres: r.extent, layers: r.layers, ...extra, revision: revisionOf(text), legend: legendFile,
      marks: marked?.marks, unlabelled: marked?.unlabelled,
      ...(marked?.collisions ? { collisions: marked.collisions, note: marked.collisions.length ? undefined : 'No collisions found (findings in inspect.ignore are left out)' } : {}),
      idmap: map && { ...mapInfo, colours: Object.keys(map.colours).length },
      omitted: r.omitted, approximate: r.approximate, ms: Math.round(performance.now() - t0), warnings: warnings.slice(0,3) });
  }
  if (values.floor === 'site') {
    if (!plan) throw Error('The site has a plan view only: use --view plan with --floor site');
    const font = findFont();
    const draw = (crop?: Rect) => sitePreview(house, { layers, pixels, focus: values.focus, bounds: crop ?? bounds, font: out.endsWith('.svg') || !!font });
    let r = draw();
    // a crop of one's own is kept; the plan's frame grows to hold what is highlighted
    const wider = values.collisions && !bounds && !values.focus ? collisionFrame(r.extent, house, parseYaml(text), undefined) : undefined;
    if (wider) r = draw(wider);
    const extra = { features: house.site.features?.length ?? 0 };
    if (values.marks || values.idmap || values.collisions) return printMarked(r, 'site', font, extra,
      (family) => values.collisions ? markCollisions(r, house, parseYaml(text), undefined, family) : markSite(r, house, { kinds, max: maxMarks, family }), (marks) => siteIdMap(r, house, marks));
    const bytes = out.endsWith('.svg') ? (await writeFile(values.out, r.svg, { flag: 'wx' }), Buffer.byteLength(r.svg))
      : await rasterise(r.svg, r.width, font).then(async (png) => (await writeFile(values.out!, png, { flag: 'wx' }), png.byteLength));
    return emit({ file: values.out, bytes, width: r.width, height: r.height, pxPerMetre: r.pxPerMetre,
      floor: 'site', view: 'plan', focus: values.focus, extentMetres: r.extent, layers: r.layers, ...extra,
      omitted: r.omitted, approximate: r.approximate, ms: Math.round(performance.now() - t0), warnings: warnings.slice(0,3) });
  }
  const floors = [...house.floors].sort((a,b) => a.z - b.z);
  const floorList = 'Choose a floor from: ' + floors.map(f => f.id).join(', ');
  const whole = values.floor === 'all' && !plan;   // iso: the whole house from outside, roofs and all, like the editor's Outside view (#509)
  if (whole && (values.focus || values.marks || values.idmap)) throw Error('--floor all frames the whole house: it takes no --focus, --marks or --idmap');
  let floor = whole ? floors.find(f => f.z >= 0)?.id ?? floors.at(-1)?.id : values.floor ?? (values.focus ? floors.find(f => floorHasFocus(f, values.focus!))?.id : undefined) ??
    (floors.find(f => f.z >= 0) ?? floors.at(-1))?.id;
  if (!floor || !floors.some(f => f.id === floor)) throw Error(floorList);
  const f = floors.find(x => x.id === floor)!;
  if (values.focus && !floorHasFocus(f, values.focus)) throw Error(`No item, room or wall '${values.focus}' on floor ${floor}`);
  if (plan) {
    const font = findFont();
    const draw = (crop?: Rect) => planPreview(f, { layers, pixels, focus: values.focus, bounds: crop ?? bounds, font: out.endsWith('.svg') || !!font });
    let r = draw();
    const wider = values.collisions && !bounds && !values.focus ? collisionFrame(r.extent, house, parseYaml(text), f) : undefined;
    if (wider) r = draw(wider);
    if (values.marks || values.idmap || values.collisions) {
      const raw = parseYaml(text);
      return printMarked(r, f.id, font, {}, (family) => values.collisions ? markCollisions(r, house, raw, f, family) : markPlan(r, f, raw, { kinds, max: maxMarks, family }), (marks) => idMap(r, f, raw, marks));
    }
    let bytes: number;
    if (out.endsWith('.svg')) { await writeFile(values.out, r.svg, { flag: 'wx' }); bytes = Buffer.byteLength(r.svg); }
    else {
      const png = await rasterise(r.svg, r.width, font);
      await writeFile(values.out, png, { flag: 'wx' });
      bytes = png.byteLength;
    }
    return emit({ file: values.out, bytes, width: r.width, height: r.height, pxPerMetre: r.pxPerMetre,
      floor, view: 'plan', focus: values.focus, extentMetres: r.extent, layers: r.layers,
      omitted: r.omitted, approximate: r.approximate, ms: Math.round(performance.now() - t0), warnings: warnings.slice(0,3) });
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
    if (!i.model || i.model.startsWith('house:')) continue;          // drawn from the house file itself (#418)
    const g = pathOf(i.model).glb;
    const file = g.startsWith('library:') ? join(LIBRARY, g.slice(8)) : resolve(dirname(input), g);
    if (!await exists(file)) missingModels.push(`${i.uid}: ${i.model}`);
  }
  if (missingModels.length) throw Error('Missing models (the scene cannot be built): ' + missingModels.join('; '));
  const font = values.marks ? findFont() : undefined;
  if (values.marks && !font) throw Error('No font for the mark numbers (set HOME_STUDIO_FONT)');
  const targets = values.marks ? isoTargets(f, parseYaml(text), kinds) : [];
  const mapped = values.idmap ? isoTargets(f, parseYaml(text)) : [], colours = mapped.map((_, i) => idColour(i));
  const legendFile = values.marks || values.idmap ? values.legend ?? sidecar(values.out) : undefined;
  if (legendFile) await fresh([values.out, values.idmap, legendFile]);
  const { launchChrome, closeChrome } = await import('./chrome.ts');
  const { serveEditor } = await import('../app/server.ts');
  const width = Math.round(widthArg ?? (values.fast ? 720 : 1280)), height = Math.round(width * 0.75);
  const prof = PROFILES[profileName(values.profile ?? 'draft') ?? (() => { throw Error('--profile is draft, studio or presentation'); })()];
  const look = { shadows: prof.shadows !== 'off', pixelRatio: prof.name === 'presentation' ? 2 : 1 };
  // Only serve editor code. Supply the document and local models privately to this tab.
  const server = serveEditor(() => new Map());
  try {
    signal?.throwIfAborted();
    // without the handlers playwright would close Chrome itself on a signal and leave this process waiting
    const browser = await launchChrome(signal ? { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false } : {});
    let closing: Promise<void> | undefined;
    const close = () => (closing ??= closeChrome(browser));
    signal?.addEventListener('abort', close, { once: true });
    /** A page with the house loaded and framed, ready to be drawn. */
    const open = async (flat: boolean) => {
      const page = await browser.newPage({ viewport: { width, height } });
      // the ID map's page: a canvas without antialiasing, which only the context's creation can say
      if (flat) await page.addInitScript(() => {
        const get = HTMLCanvasElement.prototype.getContext as any;
        (HTMLCanvasElement.prototype as any).getContext = function (this: HTMLCanvasElement, type: string, o?: object) {
          return get.call(this, type, type.startsWith('webgl') ? { ...o, antialias: false } : o);
        };
      });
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
      await page.evaluate(({ text, floor, whole, fast, look }) => {
        const { ed, vp } = (window as any).studio;
        vp.drawing = false;
        vp.renderer.shadowMap.enabled = look.shadows;   // draft (the default) is shadowless: faster, and the same every time
        vp.renderer.setPixelRatio(look.pixelRatio);     // fixed, whatever the screen (rendering profiles, #272)
        vp.gridOverride = false;
        vp.resize();
        ed.load(text, { name: 'preview', label: 'preview', handle: null, readFile: async (name: string) => {
          const r = await fetch('/models/' + encodeURIComponent(name));
          if (!r.ok) throw Error('Missing model: ' + name);
          return new Uint8Array(await r.arrayBuffer());
        }});
        vp.floor = ed.raw.floors.findIndex((f: any) => f.id === floor);
        if (whole) { vp.siteZ = ed.house?.site.grade ?? 0; vp.setSite(true); }
      }, { text, floor, whole, fast: values.fast, look });
      await page.waitForFunction(() => {
        const { ed } = (window as any).studio;
        return ed.ready || ed.error;
      });
      const bounds = await page.evaluate(async ({ focus, box, xray }) => {
        const { ed, vp } = (window as any).studio;
        if (ed.error) throw Error(ed.error);
        // The first model frames the whole house: wait for it so the focus is the last framing.
        for (let i = 0; i < 300 && !vp.framed; i++) await new Promise(resolve => setTimeout(resolve, 20));
        if (box) vp.focusBox(box.slice(0, 3), box.slice(3));
        else if (focus && !vp.focusItem(focus)) throw Error('No visible item with ID ' + focus);
        if (xray) { vp.xray.furniture = false; vp.xray.set(true); }
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        const r = vp.el.getBoundingClientRect();
        return [[r.left,r.top], [r.right,r.top], [r.right,r.bottom], [r.left,r.bottom]].map(([clientX,clientY]) =>
          vp.floorPoint({clientX,clientY})?.map((v: number) => Number(v.toFixed(3))) ?? null);
      }, { focus: focusUid, box: focusBox, xray: !!values.xray });
      return { page, bounds };
    };
    try {
      signal?.throwIfAborted();   // aborted while Chrome was starting
      const { page, bounds } = await open(false);
      const seen = values.marks ? await page.evaluate(seenInPage, targets) : [];
      let png: Uint8Array = await page.locator('#viewport canvas').screenshot({ type: 'png' });
      const marked = values.marks ? markIso(png, width, height, targets, seen, { max: maxMarks, family: font!.family }) : undefined;
      if (marked) png = await rasterise(marked.svg, width, font);
      const image = imageInfo(values.out, png, width, height);
      let map: MarkLegend['idmap'], mapImage: Buffer | undefined;
      if (values.idmap) {
        const flat = await open(true);
        const drawn = await flat.page.evaluate(idMapInPage, { targets: mapped, colours });
        mapImage = Buffer.from(drawn.png, 'base64');
        map = { ...withoutHash(imageInfo(values.idmap, mapImage, width, height)), background: '#000000',
          colours: isoColours(mapped, colours, drawn.pixels, marked?.marks ?? []) };
      }
      await writeFile(values.out, png, { flag: 'wx' });
      if (mapImage) await writeFile(values.idmap!, mapImage, { flag: 'wx' });
      if (legendFile) await writeLegend(legendFile, { version: 1, view: 'iso', revision: revisionOf(text), floor, focus: values.focus,
        crop: [0, 0, width, height], image, marks: marked?.marks ?? [], unlabelled: marked?.unlabelled, hidden: marked?.hidden,
        ...(map ? { idmap: map } : {}) });
      const fb = whole ? floors.map(planBounds).reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]) : planBounds(f), fr = values.focus ? focusRect(f, values.focus) ?? (item && itemRect(item)) : undefined;
      const m = (n: number) => Number(n.toFixed(3));
      emit({ file: values.out, bytes: png.byteLength, width, height, floor: whole ? 'all' : floor, view: 'iso', focus: values.focus,
        dimensionsMetres: { floorWidth: m(fb[2]-fb[0]), floorDepth: m(fb[3]-fb[1]), height: f.height, z: f.z,
          ...(fr ? { focusWidth: m(fr[2]-fr[0]), focusDepth: m(fr[3]-fr[1]) } : {}) },
        floorBoundsMetres: fb.map(m), focusBoundsMetres: fr?.map(m), viewCornersOnFloorMetres: bounds,
        ...(marked ? { revision: revisionOf(text), legend: legendFile, marks: marked.marks, unlabelled: marked.unlabelled, hidden: marked.hidden } : {}),
        ...(map ? { revision: revisionOf(text), legend: legendFile, idmap: { file: map.file, width: map.width, height: map.height, bytes: map.bytes, colours: Object.keys(map.colours).length } } : {}),
        ...(values.xray ? { xray: true } : {}),
        missingModels, profile: prof.name, shadows: look.shadows, ms: Math.round(performance.now() - t0), warnings: warnings.slice(0, 3) });
    } finally { signal?.removeEventListener('abort', close); await close(); }
  } finally { server.stop(true); }
}

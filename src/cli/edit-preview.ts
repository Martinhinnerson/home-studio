// `edit --preview out.png`: stage a dry-run batch in memory and draw before | after with identical framing.
// Nothing is written to the house file; the only output is the PNG. Plan view needs no Chrome.
import { lenRaw } from '../core/display-units.ts';
import { featureBounds, siteBounds, sitePlanSvg } from '../app/plan-site.ts';
import { rampOutline } from '../geom/outbuild.ts';
import { boundsOf } from '../geom/site-shape.ts';
import { PAPER } from '../app/plan-style.ts';
import { dirname, resolve, sep } from 'node:path';
import { realpath, writeFile } from 'node:fs/promises';
import { loadHouse } from '../core/index.ts';
import type { Floor, House, P2, Rect } from '../core/spec.ts';
import { HouseDocument } from '../core/document.ts';
import { DEFAULT_LAYERS, findFont, itemRect, planLayers, rasterise, siteFocusRect } from './render-plan.ts';

export interface PreviewOptions { out: string; view: 'plan' | '3d'; floor?: string; source: string; dir: string;
  /** names of the changed things on each side, when a batch renumbered them (default: the ids of the changes on both) */
  marks?: { before: string[]; after: string[]; count: number } }
export interface PreviewSummary {
  file: string; view: string; floor: string; bytes: number; width: number; height: number;
  changedIds: string[]; changedBoundsMetres?: Rect; frameMetres: Rect; ms: number; notes: string[];
}

const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const CONTEXT = 1.2, MIN_SPAN = 3;   // metres of context around the changes; smallest frame side

/** Ids a change record names: its id, the walls it moved and any pinned alias targets. */
export function changedIds(changes: Record<string, unknown>[]): string[] {
  const ids = new Set<string>();
  for (const c of changes) {
    if (typeof c.id === 'string') ids.add(c.id);
    if (Array.isArray(c.moved)) for (const m of c.moved) if (typeof m === 'string') ids.add(m);
  }
  return [...ids];
}

/** Box of one changed id on a floor: item (id/uid), room key, wall or opening src. */
function rectOf(f: Floor, id: string): Rect | undefined {
  const it = [...f.furniture, ...f.devices, ...f.lamps].find(i => i.uid === id || i.id === id);
  if (it) return itemRect(it);
  const room = f.rooms.find(r => r.key === id);
  if (room) return union(room.rects.length ? room.rects : []);
  const wall = f.walls.find(w => w.src === id);
  if (wall) return wall.rect;
  const m = /^(.*\.walls\[\d+\])\.openings\[(\d+)\]$/.exec(id);
  return m ? f.walls.find(w => w.src === m[1])?.rect : undefined;
}
function union(rs: Rect[]): Rect | undefined {
  return rs.length ? [Math.min(...rs.map(r => r[0])), Math.min(...rs.map(r => r[1])),
    Math.max(...rs.map(r => r[2])), Math.max(...rs.map(r => r[3]))] : undefined;
}
const hull = (rs: (Rect | undefined)[]) => union(rs.filter((r): r is Rect => !!r && r.every(Number.isFinite)));

function frameOf(bounds: Rect | undefined): Rect {
  let [x0, y0, x1, y1] = bounds ?? [-5, -5, 5, 5];
  x0 -= CONTEXT; y0 -= CONTEXT; x1 += CONTEXT; y1 += CONTEXT;
  for (const [lo, hi, set] of [[x0, x1, (l: number, h: number) => { x0 = l; x1 = h; }], [y0, y1, (l: number, h: number) => { y0 = l; y1 = h; }]] as const) {
    if (hi - lo < MIN_SPAN) { const c = (lo + hi) / 2; set(c - MIN_SPAN / 2, c + MIN_SPAN / 2); }
  }
  return [x0, y0, x1, y1];
}
function planBox(f: Floor): Rect | undefined {
  return hull([...f.walls.map(w => w.rect), ...f.rooms.flatMap(r => r.rects)]);
}

function highlights(rects: Rect[], color: string, dashed: boolean) {
  return `<g transform="scale(1 -1)" fill="${dashed ? 'none' : color}" fill-opacity=".18" stroke="${color}" stroke-width=".05"` +
    `${dashed ? ' stroke-dasharray=".12 .08"' : ''}>${rects.map(([x, y, u, v]) =>
      `<rect x="${x - .05}" y="${y - .05}" width="${u - x + .1}" height="${v - y + .1}"/>`).join('')}</g>`;
}

function panel(body: string, frame: Rect, k: number, hl: Rect[], color: string, dashed: boolean) {
  const [x, y, u, v] = frame, w = u - x, h = v - y;
  return `<svg x="0" y="0" width="${w * k}" height="${h * k}" viewBox="${x} ${-v} ${w} ${h}">` +
    `<rect x="${x}" y="${-v}" width="${w}" height="${h}" fill="${PAPER}"/>${body}${highlights(hl, color, dashed)}</svg>`;
}

function sheet(left: string, right: string, pw: number, ph: number, labels: [string, string] | undefined, font?: string) {
  const bar = labels ? 34 : 0, gap = 8, W = pw * 2 + gap, H = ph + bar;
  const text = (s: string, x: number) => labels ? `<text x="${x}" y="23" font-family="${font}" font-size="18" font-weight="bold" fill="#243d35">${esc(s)}</text>` : '';
  return { W, H, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#ffffff"/>` +
    (labels ? text(labels[0], 8) + text(labels[1], pw + gap + 8) : '') +
    `<g transform="translate(0 ${bar})">${left}</g><g transform="translate(${pw + gap} ${bar})">${right}</g></svg>` };
}

const siteOp = /^(terrain|site|ramp|feature|gate|ground)\./;

function siteChange(house: House, change: Record<string, unknown>, before: boolean): Rect | undefined {
  const { id, src, op } = change;
  // Source indexes locate the old version even if an edit renamed the derived ID.
  const key = before ? src ?? id : id;
  if (typeof key !== 'string') return;
  const { site } = house;
  const matches = (entry: { uid: string; src: string }) => entry.uid === key || entry.src === key;
  const ramp = site.ramps?.find(matches);
  if (ramp) return boundsOf([rampOutline(ramp)]) ?? undefined;
  const feature = site.features?.find(matches);
  if (feature) return featureBounds(feature);
  const point = site.terrain?.points.find(matches);
  if (point) return [...point.at, ...point.at];
  const line = site.terrain?.lines.find(matches);
  if (line) return boundsOf([line.points]) ?? undefined;
  if (typeof op !== 'string' || !siteOp.test(op)) {
    const floor = house.floors.find(f => f.id === key);
    return siteFocusRect(house, key) ?? (floor ? planBox(floor) : undefined);
  }
}

/** Draw changed elevation controls even on checkouts whose Site renderer has no terrain layers. */
function terrainChanges(house: House, changes: Record<string, unknown>[], before: boolean, labels: boolean): string {
  const controls = [...house.site.terrain?.points ?? [], ...house.site.terrain?.lines.filter(l => !l.derived) ?? []];
  const selected = controls.filter(control => changes.some(({ id, src, op }) =>
    typeof op === 'string' && op.startsWith('terrain.') &&
    (before ? (src ?? id) === control.src || (src ?? id) === control.uid : id === control.uid)));
  const { terrain, plot: [west, south, east, north] } = house.site;
  const corners: P2[] = [[west, south], [east, south], [east, north], [west, north]];
  const showCorners = changes.some(({ op, fields }) => op === 'terrain.set' &&
    fields && typeof fields === 'object' && 'corners' in fields);
  const cornerControls = showCorners ? terrain?.corners?.map((h, i) =>
    ({ at: corners[i], h, name: ['SW', 'SE', 'NE', 'NW'][i] })) ?? [] : [];
  return [...selected, ...cornerControls].map(control => {
    const [x, y] = 'at' in control ? control.at : control.points[0];
    const shape = 'at' in control
      ? `<circle cx="${x}" cy="${-y}" r=".1"/>`
      : `<polyline points="${[...control.points, ...(control.closed ? [control.points[0]] : [])]
        .map(([px, py]) => `${px},${-py}`).join(' ')}" fill="none"/>`;
    const text = labels
      ? `<text x="${x + .16}" y="${-y - .16}" fill="#243d35" stroke="none" font-size=".24">${esc(control.name)} (${lenRaw(control.h)})</text>`
      : '';
    return `<g fill="#925127" stroke="#925127" stroke-width=".05">${shape}${text}</g>`;
  }).join('');
}

export async function renderEditPreview(changes: Record<string, unknown>[], after: HouseDocument, opt: PreviewOptions): Promise<PreviewSummary> {
  const t0 = performance.now();
  const before = loadHouse(opt.source, { dir: opt.dir, lenient: true }).house;
  const next = loadHouse(after.toString(), { dir: opt.dir, lenient: true }).house;
  const { before: idsBefore, after: ids } = opt.marks ?? { before: changedIds(changes), after: changedIds(changes) };
  const allIds = [...new Set([...ids, ...idsBefore])];
  const floorOf = (h: House, id: string) => h.floors.find(f => rectOf(f, id));
  const affectedFloor = ids.map(id => floorOf(next, id)).find(Boolean) ?? idsBefore.map(id => floorOf(before, id)).find(Boolean);
  const siteChanges = changes.filter(change => siteOp.test(String(change.op)) ||
    (typeof change.id === 'string' && !!(siteFocusRect(next, change.id) ?? siteFocusRect(before, change.id))));
  const siteOnly = siteChanges.length > 0 && siteChanges.length === changes.length;
  const floorId = opt.floor ?? affectedFloor?.id ?? (opt.view === 'plan' && siteOnly ? 'site' : undefined) ??
    ([...next.floors].sort((a, b) => a.z - b.z).find(f => f.z >= 0) ?? next.floors[0])?.id;
  const site = floorId === 'site';
  if (site && opt.view !== 'plan') throw Error('Use --view plan with --floor site');
  const fb = before.floors.find(f => f.id === floorId), fa = next.floors.find(f => f.id === floorId);
  if (!site && (!fa || !fb)) throw Error('Choose a floor from: ' + ['site', ...next.floors.map(f => f.id)].join(', '));
  const rb = (site ? changes.map(c => siteChange(before, c, true)) : idsBefore.map(id => rectOf(fb!, id))).filter((r): r is Rect => !!r);
  const ra = (site ? changes.map(c => siteChange(next, c, false)) : ids.map(id => rectOf(fa!, id))).filter((r): r is Rect => !!r);
  const changed = hull([...rb, ...ra]);
  const frame = frameOf(changed ?? (site ? hull([siteBounds(before), siteBounds(next)]) : hull([planBox(fb!), planBox(fa!)])));
  const notes: string[] = [];
  if (!changed) notes.push(site ? 'no changed id has a Site footprint: whole site framed' : 'no changed id has a footprint on this floor: whole floor framed');
  if (!site && siteChanges.length && opt.view === 'plan') notes.push('use --floor site to preview Site changes');
  const r3 = (n: number) => Number(n.toFixed(3));
  const base = { file: opt.out, view: opt.view, floor: floorId!, changedIds: allIds.slice(0, 20), changedBoundsMetres: changed?.map(r3) as Rect | undefined,
    frameMetres: frame.map(r3) as Rect };
  const labels = (side: string): [string, string] => [`BEFORE · ${floorId}`, `AFTER (proposed, not written) · ${side}`];
  let png: Uint8Array, W: number, H: number;
  if (opt.view === 'plan') {
    const font = findFont();
    const w = frame[2] - frame[0], h = frame[3] - frame[1], k = Math.sqrt(300_000 / (w * h));
    const layers = font ? DEFAULT_LAYERS : DEFAULT_LAYERS.filter(l => l !== 'labels');
    if (!font) notes.push('no font for PNG text (set HOME_STUDIO_FONT): labels and room names dropped');
    const pw = Math.floor(w * k), ph = Math.floor(h * k);
    const siteOptions = { labels: !!font, relief: true, terrain: false };
    const plan = (house: House, floor: Floor | undefined, isBefore: boolean) => site
      ? sitePlanSvg(house, siteOptions) + terrainChanges(house, changes, isBefore, !!font)
      : planLayers(floor!, layers);
    const s = sheet(panel(plan(before, fb, true), frame, k, rb, '#b04a3a', true), panel(plan(next, fa, false), frame, k, ra, '#e07b00', false), pw, ph,
      font ? labels(`${opt.marks?.count ?? ids.length} changed`) : undefined, font?.family);
    W = s.W; H = s.H;
    png = await rasterise(s.svg, W, font);
  } else {
    ({ png, W, H } = await render3d(opt, after.toString(), fa!.id, frame, ids, labels(`${opt.marks?.count ?? ids.length} changed`), notes));
  }
  await writeFile(opt.out, png, { flag: 'wx' });
  return { ...base, bytes: png.byteLength, width: W, height: H, ms: Math.round(performance.now() - t0), notes };
}

/** 3D: the existing headless Chrome path. Both panels use one camera frame; changed items are tinted orange in the after panel. */
async function render3d(opt: PreviewOptions, afterText: string, floor: string, frame: Rect, ids: string[],
  labels: [string, string], notes: string[]): Promise<{ png: Uint8Array; W: number; H: number }> {
  const { launchChrome, closeChrome } = await import('./chrome.ts');
  const { serveEditor } = await import('../app/server.ts');
  const dir = await realpath(opt.dir);
  const pw = 720, ph = 540;
  const server = serveEditor(() => new Map());
  try {
    const browser = await launchChrome();
    try {
      const page = await browser.newPage({ viewport: { width: pw, height: ph }, locale: 'en-US' });
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== server.url.origin) return route.abort();
        if (!url.pathname.startsWith('/models/')) return route.continue();
        const path = await realpath(resolve(dir, decodeURIComponent(url.pathname.slice(8)))).catch(() => '');
        if (!path.startsWith(dir + sep) || !path.toLowerCase().endsWith('.glb')) return route.abort();
        return route.fulfill({ path });
      });
      await page.goto(server.url + '?view=floor');
      await page.addStyleTag({ content: '#viewport {position:fixed;inset:0;z-index:100} #viewport > :not(canvas) {display:none!important}' });
      const shot = async (text: string, tint: string[]) => {
        await page.evaluate(({ text, floor }) => {
          const { ed, vp } = (window as any).studio;
          vp.drawing = false; vp.renderer.shadowMap.enabled = false; vp.gridOverride = false; vp.resize();
          ed.load(text, { name: 'preview', label: 'preview', handle: null, readFile: async (name: string) => {
            const r = await fetch('/models/' + encodeURIComponent(name));
            if (!r.ok) throw Error('Missing model: ' + name);
            return new Uint8Array(await r.arrayBuffer());
          } });
          vp.floor = ed.raw.floors.findIndex((f: any) => f.id === floor);
        }, { text, floor });
        await page.waitForFunction(() => { const { ed } = (window as any).studio; return ed.ready || ed.error; });
        await page.evaluate(async ({ frame, tint }) => {
          const { ed, vp } = (window as any).studio;
          if (ed.error) throw Error(ed.error);
          const box = vp.modelBox(true).clone();
          const z0 = vp.floorZ?.() ?? 0;
          box.min.set(frame[0], frame[1], z0); box.max.set(frame[2], frame[3], z0 + 2.4);
          vp.frame(box);
          for (const id of tint) for (const o of vp.objectsWhere((x: any) => x.uid === id || String(x.uid ?? '').startsWith(id + '/')))
            o.traverse((m: any) => { if (m.isMesh) { const tint1 = (x: any) => { const c = x.clone(); c.color?.set(0xff7a00); return c; }; m.material = Array.isArray(m.material) ? m.material.map(tint1) : tint1(m.material); } });
          await new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));
        }, { frame, tint });
        return page.locator('#viewport canvas').screenshot({ type: 'png' });
      };
      const left = await shot(opt.source, []);
      const right = await shot(afterText, ids);
      const font = findFont();
      const uri = (b: Buffer) => 'data:image/png;base64,' + b.toString('base64');
      const img = (b: Buffer) => `<image x="0" y="0" width="${pw}" height="${ph}" href="${uri(b)}"/>`;
      const s = sheet(img(left), img(right), pw, ph, font ? labels : undefined, font?.family);
      if (!font) notes.push('no font for PNG text: labels dropped');
      notes.push('3D highlight tints changed items only (walls, rooms and openings are not tinted)');
      return { png: await rasterise(s.svg, s.W, font), W: s.W, H: s.H };
    } finally { await closeChrome(browser); }
  } finally { server.stop(true); }
}

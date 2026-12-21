// `edit --preview out.png`: stage a dry-run batch in memory and draw before | after with identical framing.
// Nothing is written to the house file; the only output is the PNG. Plan view needs no Chrome.
import { PAPER } from '../app/plan-style.ts';
import { dirname, resolve, sep } from 'node:path';
import { realpath, writeFile } from 'node:fs/promises';
import { loadHouse } from '../core/index.ts';
import type { Floor, Rect } from '../core/spec.ts';
import { HouseDocument } from '../core/document.ts';
import { DEFAULT_LAYERS, findFont, itemRect, planLayers, rasterise } from './render-plan.ts';

export interface PreviewOptions { out: string; view: 'plan' | '3d'; floor?: string; source: string; dir: string }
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

function frameOf(changed: Rect | undefined, a: Floor, b: Floor): Rect {
  let [x0, y0, x1, y1] = changed ?? hull([planBox(a), planBox(b)]) ?? [-5, -5, 5, 5];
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

function panel(f: Floor, frame: Rect, k: number, hl: Rect[], color: string, dashed: boolean, layers = DEFAULT_LAYERS) {
  const [x, y, u, v] = frame, w = u - x, h = v - y;
  return `<svg x="0" y="0" width="${w * k}" height="${h * k}" viewBox="${x} ${-v} ${w} ${h}">` +
    `<rect x="${x}" y="${-v}" width="${w}" height="${h}" fill="${PAPER}"/>${planLayers(f, layers)}${highlights(hl, color, dashed)}</svg>`;
}

function sheet(left: string, right: string, pw: number, ph: number, labels: [string, string] | undefined, font?: string) {
  const bar = labels ? 34 : 0, gap = 8, W = pw * 2 + gap, H = ph + bar;
  const text = (s: string, x: number) => labels ? `<text x="${x}" y="23" font-family="${font}" font-size="18" font-weight="bold" fill="#243d35">${esc(s)}</text>` : '';
  return { W, H, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#ffffff"/>` +
    (labels ? text(labels[0], 8) + text(labels[1], pw + gap + 8) : '') +
    `<g transform="translate(0 ${bar})">${left}</g><g transform="translate(${pw + gap} ${bar})">${right}</g></svg>` };
}

export async function renderEditPreview(changes: Record<string, unknown>[], after: HouseDocument, opt: PreviewOptions): Promise<PreviewSummary> {
  const t0 = performance.now();
  const before = loadHouse(opt.source, { dir: opt.dir, lenient: true }).house;
  const next = loadHouse(after.toString(), { dir: opt.dir, lenient: true }).house;
  const ids = changedIds(changes);
  const floorOf = (h: typeof before, id: string) => h.floors.find(f => rectOf(f, id));
  const floorId = opt.floor ?? ids.map(id => floorOf(next, id) ?? floorOf(before, id)).find(Boolean)?.id ??
    ([...next.floors].sort((a, b) => a.z - b.z).find(f => f.z >= 0) ?? next.floors[0])?.id;
  const fb = before.floors.find(f => f.id === floorId), fa = next.floors.find(f => f.id === floorId);
  if (!fa || !fb) throw Error('Choose a floor from: ' + next.floors.map(f => f.id).join(', '));
  const rb = ids.map(id => rectOf(fb, id)).filter((r): r is Rect => !!r), ra = ids.map(id => rectOf(fa, id)).filter((r): r is Rect => !!r);
  const changed = hull([...rb, ...ra]);
  const frame = frameOf(changed, fb, fa);
  const notes: string[] = [];
  if (!changed) notes.push('no changed id has a footprint on this floor: whole floor framed');
  const r3 = (n: number) => Number(n.toFixed(3));
  const base = { file: opt.out, view: opt.view, floor: floorId!, changedIds: ids.slice(0, 20), changedBoundsMetres: changed?.map(r3) as Rect | undefined,
    frameMetres: frame.map(r3) as Rect };
  const labels = (side: string): [string, string] => [`BEFORE · ${floorId}`, `AFTER (proposed, not written) · ${side}`];
  let png: Uint8Array, W: number, H: number;
  if (opt.view === 'plan') {
    const font = findFont();
    const w = frame[2] - frame[0], h = frame[3] - frame[1], k = Math.sqrt(300_000 / (w * h));
    const layers = font ? DEFAULT_LAYERS : DEFAULT_LAYERS.filter(l => l !== 'labels');
    if (!font) notes.push('no font for PNG text (set HOME_STUDIO_FONT): labels and room names dropped');
    const pw = Math.floor(w * k), ph = Math.floor(h * k);
    const s = sheet(panel(fb, frame, k, rb, '#b04a3a', true, layers), panel(fa, frame, k, ra, '#e07b00', false, layers), pw, ph,
      font ? labels(`${ids.length} changed`) : undefined, font?.family);
    W = s.W; H = s.H;
    png = await rasterise(s.svg, W, font);
  } else {
    ({ png, W, H } = await render3d(opt, after.toString(), fa.id, frame, ids, labels(`${ids.length} changed`), notes));
  }
  await writeFile(opt.out, png, { flag: 'wx' });
  return { ...base, bytes: png.byteLength, width: W, height: H, ms: Math.round(performance.now() - t0), notes };
}

/** 3D: the existing headless Chrome path. Both panels use one camera frame; changed items are tinted orange in the after panel. */
async function render3d(opt: PreviewOptions, afterText: string, floor: string, frame: Rect, ids: string[],
  labels: [string, string], notes: string[]): Promise<{ png: Uint8Array; W: number; H: number }> {
  const { chromium } = await import('playwright-core');
  const { serveEditor } = await import('../app/server.ts');
  const dir = await realpath(opt.dir);
  const pw = 720, ph = 540;
  const server = serveEditor(() => new Map());
  try {
    const browser = await chromium.launch({
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
      args: ['--enable-unsafe-swiftshader'] });
    try {
      const page = await browser.newPage({ viewport: { width: pw, height: ph } });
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
    } finally { await browser.close(); }
  } finally { server.stop(true); }
}

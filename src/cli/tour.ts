// home-studio tour <house> [-o DIR] [--json] [--max N] [--ignore a,b] [--no-images]   (H10, #269)
// An automated inspection tour: the geometric defect detectors (core/inspect) ranked, each finding with its
// reference, severity, one-line reason and, with -o, a framed thumbnail. All thumbnails come from ONE headless
// Chrome session (the editor's viewer: a 3/4 view fitted to the finding's box, walls cut as the floor view cuts
// them), written beside a contact sheet (index.html) and findings.json.
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { loadHouse, problemText } from '../core/index.ts';
import { DETECTORS, houseIgnore, inspectHouse, type Finding, type InspectReport } from '../core/inspect/index.ts';

export const TOUR_HELP = `usage: home-studio tour <house.yaml> [-o DIR] [--json] [--max N] [--ignore id,id] [--no-images] [--width PX]
Defects, worst first (severity x size): ${DETECTORS.join(', ')}.
Repeats of the same thing fold into one ("and 5 similar"). --ignore (and the house's inspect: {ignore: [...]}) takes refs, places, finding keys or detectors.
-o DIR writes findings.json, index.html (a contact sheet) and one framed PNG per finding (one Chrome session);
--no-images skips the PNGs. Exit 2 when a high-severity finding is left.`;

/** How high the camera looks down from, by detector: low enough to see a gap under a floating thing or a slot in a wall. */
const ELEVATION: Record<Finding['detector'], number> = { floating: 18, clipping: 40, stairs: 30, terrain: 40, surfaces: 20, doors: 55, windows: 30, walkway: 70, placement: 45 };

/** The finding's things: the first tinted orange, the second blue. */
const TINTS = [0xff6a00, 0x1e7bff];
/** Below this standard deviation of luminance (0..255) a picture is one flat colour. */
export const FLAT = 6;

/** The standard deviation of a PNG's luminance, decoded by the page itself. */
export async function spread(page: import('playwright-core').Page, png: Uint8Array): Promise<number> {
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let s = 0, s2 = 0;
    const n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) { const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; s += l; s2 += l * l; }
    return Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2));
  }, Buffer.from(png).toString('base64'));
}

export interface Thumb { file: string; width: number; height: number; /** luminance standard deviation (flat below FLAT) */ spread: number }

/** One PNG per finding, all from one Chrome. Returns the files by finding key; a finding that cannot be framed has none. */
export async function renderThumbnails(houseFile: string, text: string, findings: Finding[], outDir: string, width = 400): Promise<Map<string, Thumb>> {
  const height = Math.round(width * 0.75);
  const out = new Map<string, Thumb>();
  if (!findings.length) return out;
  const { launchChrome, closeChrome } = await import('./chrome.ts');
  const { serveEditor } = await import('../app/server.ts');
  const base = dirname(houseFile);
  const server = serveEditor(() => new Map());
  try {
    const browser = await launchChrome();
    try {
      const page = await browser.newPage({ viewport: { width, height }, locale: 'en-US' });
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== server.url.origin) return route.abort();
        if (!url.pathname.startsWith('/models/')) return route.continue();
        const path = await realpath(resolve(base, decodeURIComponent(url.pathname.slice(8)))).catch(() => '');
        if (!path.startsWith(base + sep) || !path.toLowerCase().endsWith('.glb')) return route.abort();
        return route.fulfill({ path });
      });
      await page.goto(server.url + '?view=floor');
      await page.addStyleTag({ content: '#viewport {position:fixed;inset:0;z-index:100} #viewport > :not(canvas) {display:none!important}' });
      await page.evaluate((text) => {
        const { ed, vp } = (window as any).studio;
        vp.drawing = false;
        vp.gridOverride = false;
        vp.resize();
        ed.load(text, { name: 'tour', label: 'tour', handle: null, readFile: async (name: string) => {
          const r = await fetch('/models/' + encodeURIComponent(name));
          if (!r.ok) throw Error('Missing model: ' + name);
          return new Uint8Array(await r.arrayBuffer());
        } });
      }, text);
      await page.waitForFunction(() => { const { ed } = (window as any).studio; return ed.ready || ed.error; }, null, { timeout: 60000 });
      await page.evaluate(async () => {
        const { ed, vp } = (window as any).studio;
        if (ed.error) throw Error(ed.error);
        for (let i = 0; i < 300 && !vp.framed; i++) await new Promise(r => setTimeout(r, 20));
      });
      let n = 0;
      for (const f of findings) {
        n++;
        const shoot = (elevation: number, ground: boolean) => page.evaluate(async ({ floor, box, interior, from, elevation, ground, uids, tints }) => {
          const { vp } = (window as any).studio;
          const fi = vp.floors.findIndex((x: { id: string }) => x.id === floor);
          if (fi < 0 && floor !== 'site') return false;
          vp.setSite(floor === 'site');    // the garden's findings: the whole plot
          if (fi >= 0) vp.changeFloor(fi);
          if (fi >= 0) vp.setRoof(!interior);           // from outside: the house whole with its roofs; inside: the floor cut as the floor view cuts it
          // the garden's ground would stand between a low camera and the house on a slope: only a terrain finding shows it
          vp.root.traverse((o: any) => { if (o.userData?.role === 'ground') o.visible = ground; });
          // vp.focusBox's fit, from the finding's own side and height: house (x, y, z) is world (x, z, -y)
          const m = 0.35, c = [(box[0] + box[3]) / 2, (box[1] + box[4]) / 2, (box[2] + box[5]) / 2];
          const size = [box[3] - box[0] + 2 * m, box[4] - box[1] + 2 * m, box[5] - box[2] + 2 * m];
          const e = elevation * Math.PI / 180, h = Math.hypot(from[0], from[1]) || 1;
          const norm = (v: number[]) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return v.map(x => x / l); };
          const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
          const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
          const back = norm([from[0] / h * Math.cos(e), Math.sin(e), -from[1] / h * Math.cos(e)]);
          const right = norm(cross([0, 1, 0], back)), up = cross(back, right);
          const cam = vp.persp, tan = Math.tan(cam.fov * Math.PI / 360);
          let distance = 0;
          for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
            const p = [x * size[0] / 2, z * size[2] / 2, -y * size[1] / 2];
            const span = Math.max(Math.abs(dot(p, right)) / cam.aspect, Math.abs(dot(p, up)));
            distance = Math.max(distance, dot(p, back) + span / tan);
          }
          const target = [c[0], c[2], -c[1]];
          vp.controls.target.set(target[0], target[1], target[2]);
          cam.position.set(target[0] + back[0] * distance * 1.04, target[1] + back[1] * distance * 1.04, target[2] + back[2] * distance * 1.04);
          vp.controls.update();
          // the finding's things tinted (the first orange, the second blue): copies of their materials, put back after the shot
          const w = window as any;
          for (const [o, m] of w.__tourTinted ?? []) o.material = m;
          w.__tourTinted = [];
          uids.forEach((uid: string, i: number) => {
            for (const obj of vp.objectsWhere((x: any) => x.uid === uid || String(x.uid ?? '').startsWith(uid + '/'))) obj.traverse((o: any) => {
              if (!o.isMesh || !o.material) return;
              w.__tourTinted.push([o, o.material]);
              const tint = (mat: any) => {
                const m = mat.clone();
                if (m.color) m.color.setHex(tints[i % tints.length]);
                if (m.emissive) { m.emissive.setHex(tints[i % tints.length]); m.emissiveIntensity = 0.25; }
                return m;
              };
              o.material = Array.isArray(o.material) ? o.material.map(tint) : tint(o.material);
            });
          });
          vp.requestRender();
          for (let i = 0; i < 3; i++) await new Promise<void>(r => requestAnimationFrame(() => r()));
          return true;
        }, { floor: f.floor, box: f.box, interior: f.interior, from: f.from ?? [-0.32, -1], elevation, ground, uids: f.uids ?? [], tints: TINTS });
        // a picture that is nearly one flat colour (the camera inside the ground or a wall) is shot again from higher up, without the ground
        let png: Buffer | null = null, sd = 0;
        for (const [elevation, ground] of [[ELEVATION[f.detector], f.detector === 'terrain' || f.floor === 'site'], [60, false]] as [number, boolean][]) {
          if (!await shoot(elevation, ground)) break;
          png = await page.locator('#viewport canvas').screenshot({ type: 'png' });
          if ((sd = await spread(page, png)) >= FLAT) break;
        }
        if (!png) continue;
        const file = `${String(n).padStart(2, '0')}-${f.detector}.png`;
        await writeFile(join(outDir, file), png);
        out.set(f.key, { file, width, height, spread: Math.round(sd * 10) / 10 });
      }
    } finally { await closeChrome(browser); }
  } finally { server.stop(true); }
  return out;
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const COLOUR = { high: '#c0392b', medium: '#d68910', low: '#7f8c8d' };

/** The contact sheet: one card per finding, worst first, its thumbnail beside its reference and reason. */
export function contactSheet(name: string, report: InspectReport, thumbs: Map<string, Thumb>): string {
  const c = report.counts;
  const cards = report.findings.map((f, i) => {
    const t = thumbs.get(f.key);
    return `<figure class="card">${t ? `<img src="${esc(t.file)}" width="${t.width}" height="${t.height}" alt="${esc(f.ref)}">` : '<div class="none">no image</div>'}
<figcaption><b>${i + 1}</b> <span class="sev" style="background:${COLOUR[f.severity]}">${f.severity}</span> <span class="det">${f.detector}</span>
<code>${esc(f.ref)}</code>${f.place ? ` <code class="place">${esc(f.place)}</code>` : ''} <span class="floor">floor ${esc(f.floor)}</span>
<p>${esc(f.reason)}</p>${f.similar ? `<p class="similar">also: ${f.similar.refs.map(r => `<code>${esc(r)}</code>`).join(' ')}</p>` : ''}</figcaption></figure>`;
  }).join('\n');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Inspection tour: ${esc(name)}</title>
<style>
body{font:14px/1.4 system-ui,sans-serif;margin:24px;color:#222;background:#f4f4f2}
h1{font-size:20px;margin:0 0 4px} .sum{color:#555;margin:0 0 16px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(400px,1fr));gap:16px}
.card{margin:0;background:#fff;border-radius:6px;overflow:hidden;box-shadow:0 1px 3px #0002}
.card img,.none{display:block;width:100%;height:auto;aspect-ratio:4/3;background:#ddd}
.none{display:flex;align-items:center;justify-content:center;color:#888}
figcaption{padding:8px 10px} figcaption p{margin:6px 0 0}
.sev{color:#fff;border-radius:3px;padding:0 6px;font-size:12px;text-transform:uppercase}
.det{font-weight:600} .floor,.place{color:#666;font-size:12px} .similar{font-size:12px;color:#555}
</style></head><body>
<h1>Inspection tour: ${esc(name)}</h1>
<p class="sum">${c.total} finding(s): ${c.high} high, ${c.medium} medium, ${c.low} low${c.folded ? `; ${c.folded} repeat(s) folded` : ''}${c.ignored ? `; ${c.ignored} ignored` : ''}${report.truncated ? `; ${report.truncated} more not shown` : ''}</p>
<div class="grid">
${cards || '<p>No defects found.</p>'}
</div></body></html>
`;
}

export function tourText(report: InspectReport): string {
  const c = report.counts;
  const head = `${c.total} finding(s): ${c.high} high, ${c.medium} medium, ${c.low} low${c.folded ? `; ${c.folded} repeat(s) folded` : ''}${c.ignored ? `; ${c.ignored} ignored` : ''}${report.truncated ? `; ${report.truncated} more (--max)` : ''}`;
  return [head, ...report.findings.map((f, i) => `${String(i + 1).padStart(2)}. ${f.severity.toUpperCase().padEnd(6)} ${f.detector.padEnd(8)} ${f.ref}${f.place ? ` (${f.place})` : ''} [${f.floor}]: ${f.reason}`)].join('\n');
}

export async function runTour(argv: string[]): Promise<number> {
  const pos: string[] = [], ignore: string[] = [];
  let out = '', json = false, images = true, max: number | undefined, width = 400;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { console.log(TOUR_HELP); return 0; }
    else if (a === '-o' || a === '--out') out = argv[++i] ?? '';
    else if (a === '--json') json = true;
    else if (a === '--no-images') images = false;
    else if (a === '--max') max = Number(argv[++i]);
    else if (a === '--width') width = Number(argv[++i]);
    else if (a === '--ignore') ignore.push(...(argv[++i] ?? '').split(',').map(s => s.trim()).filter(Boolean));
    else if (a.startsWith('-')) { console.error(`tour: unknown flag ${a}\n${TOUR_HELP}`); return 1; }
    else pos.push(a);
  }
  if (pos.length !== 1 || (max !== undefined && !(max >= 1)) || !(width >= 64) || argv.includes('-o') && !out) { console.error(TOUR_HELP); return 1; }
  const file = resolve(pos[0]);
  const text = await readFile(file, 'utf8');
  const loaded = loadHouse(text, { dir: dirname(file), lenient: true });
  if (loaded.problems.length) { console.error(`${file}: ${problemText(loaded.problems)}`); return 2; }
  const report = inspectHouse(loaded.house, { max, ignore: [...houseIgnore(parseYaml(text)), ...ignore] });
  let thumbs = new Map<string, Thumb>();
  if (out) {
    const dir = resolve(out);
    await mkdir(dir, { recursive: true });
    if (images) thumbs = await renderThumbnails(file, text, report.findings, dir, width);
    const findings = report.findings.map(f => ({ ...f, image: thumbs.get(f.key)?.file }));
    await writeFile(join(dir, 'findings.json'), JSON.stringify({ ...report, house: file, findings }, null, 1) + '\n');
    await writeFile(join(dir, 'index.html'), contactSheet(loaded.house.name || pos[0], report, thumbs));
  }
  if (json) console.log(JSON.stringify({ ...report, findings: report.findings.map(f => ({ ...f, image: thumbs.get(f.key)?.file })), ...(out ? { out: resolve(out) } : {}) }));
  else console.log(tourText(report) + (out ? `\n-> ${join(resolve(out), 'index.html')}${images ? ` (${thumbs.size} image(s))` : ''}` : ''));
  return report.counts.high ? 2 : 0;
}

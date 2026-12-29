// home-studio seasons (#326, Q4): the same view of the house in several simulated seasons, side by side. Builds the
// house, mounts the dashboard viewer (src/viewer) in headless Chrome once, frames it with one camera (profiles.ts
// frameBox, CAMERA's 3/4 direction) and, for each date, sets the season (setSeason) and the same camera again before the
// shot, so every tile is seen from exactly the same place. Each tile is labelled "Simulated: <season>, <date> — not
// observed weather" with the sun hours on the facades that day (sun-study, the house's own walls and roofs as shade).
// Chrome only through src/cli/chrome.ts, closed with closeChrome.
import { parseArgs } from 'node:util';
import { dirname, join, resolve } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadHouse } from '../core/index.ts';
import { build, writeHouseGlb } from '../build.ts';
import { houseBox, studyDay } from '../core/sun-study.ts';
import { zonedTime, zoneOffset, type Zone } from '../core/solar.ts';
import { frameBox, PROFILES, profileName } from '../viewer/profiles.ts';
import { DEFAULT_PLACE, SEASON_DAYS, SEASON_NAMES, seasonLabel, seasonOf, type SeasonName } from '../viewer/season.ts';
import { findFont, rasterise } from './render-plan.ts';
import { plannedHouse } from '../core/part-states.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const LIBRARY = join(ROOT, 'library');
const HELP = `usage: home-studio seasons <house.yaml> -o sheet.png [--date-time 2027-01-15T15:00 ...] [--all] [--time HH:MM]
  [--tz ZONE|HOURS] [--profile draft|studio|presentation] [--width 640]
Simulated seasons side by side, one linked camera: foliage, snow, garden growth (items' planted), exterior lights, sun.
--all (default without --date-time): spring, summer, autumn, winter this year at --time (12:00). Times are the house's
clock (--tz, default longitude/15). Each tile: "Simulated: … — not observed weather" and sun hours on the facades.`;

export interface SeasonTile { season: SeasonName; date: string; label: string; facades: Record<string, number>; camera: unknown; info: any }

/** The UTC offset (minutes) and a browser time zone for a zone: IANA names as they are, whole hours as Etc/GMT∓N. */
export function browserZone(tz: Zone): string | undefined {
  if (typeof tz === 'string') return tz;
  return Number.isInteger(tz) ? (tz === 0 ? 'UTC' : `Etc/GMT${tz > 0 ? '-' : '+'}${Math.abs(tz)}`) : undefined;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function runSeasons(argv: string[], emit: (o: object) => void = (o) => console.log(JSON.stringify(o))): Promise<number> {
  let values, positionals;
  try {
    ({ values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
      out: { type: 'string', short: 'o' }, 'date-time': { type: 'string', multiple: true }, all: { type: 'boolean' }, time: { type: 'string' },
      tz: { type: 'string' }, profile: { type: 'string' }, width: { type: 'string' }, help: { type: 'boolean' },
    } }));
  } catch (e) { console.error((e as Error).message + '\n' + HELP); return 2; }
  if (values.help) { console.log(HELP); return 0; }
  if (positionals.length !== 1 || !values.out || !values.out.toLowerCase().endsWith('.png')) { console.error(HELP); return 2; }
  const prof = profileName(values.profile ?? 'draft');
  if (!prof) { console.error('--profile is draft, studio or presentation'); return 2; }
  const W = Math.round(Number(values.width ?? 640)), H = Math.round(W * 0.66);
  if (!(W >= 200 && W <= 2000)) { console.error('--width is 200 to 2000 px'); return 2; }

  const file = resolve(positionals[0]!), dir = dirname(file);
  const house = plannedHouse(loadHouse(await readFile(file, 'utf8'), { dir, lenient: true }).house);      // as planned: planned parts in, what they replace out (#935)
  const site = house.site;
  const located = Number.isFinite(site.latitude) && Number.isFinite(site.longitude);
  const place = located ? { latitude: Number(site.latitude), longitude: Number(site.longitude) } : { ...DEFAULT_PLACE };
  let tz: Zone = Math.round(place.longitude / 15);
  if (values.tz !== undefined) {
    tz = /^[+-]?\d+(\.\d+)?$/.test(values.tz) ? Number(values.tz) : values.tz;
    if (typeof tz === 'string') { try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { console.error(`unknown time zone '${tz}'`); return 2; } }
  }
  const time = values.time ?? '12:00';
  const tm = /^(\d\d?):(\d\d)$/.exec(time);
  if (!tm) { console.error('--time is HH:MM'); return 2; }
  // the moments: each --date-time on the house's clock, or each season's default day this year
  const shots: { season?: SeasonName; at: number; day: string }[] = [];
  for (const dt of (values['date-time'] ?? []).flatMap((v) => v.split(','))) {
    const m = /^(\d{4}-\d\d-\d\d)(?:T(\d\d?):(\d\d))?$/.exec(dt.trim());
    if (!m) { console.error(`bad --date-time '${dt}', want YYYY-MM-DDTHH:MM`); return 2; }
    shots.push({ at: zonedTime(m[1]!, m[2] ? Number(m[2]) * 60 + Number(m[3]) : Number(tm[1]) * 60 + Number(tm[2]), tz), day: m[1]! });
  }
  if (values.all || !shots.length) {
    const year = new Date(Date.now() + zoneOffset(Date.now(), tz) * 60000).getUTCFullYear();
    for (const s of SEASON_NAMES) {
      const [mo, d] = SEASON_DAYS[s], month = (mo + (place.latitude < 0 ? 6 : 0)) % 12;
      const day = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      shots.push({ season: s, at: zonedTime(day, Number(tm[1]) * 60 + Number(tm[2]), tz), day });
    }
  }

  // the camera: one 3/4 view that fits the house and its trees, for every tile
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const f of house.floors) {
    const [x0, y0, x1, y1] = houseBox(f);
    min[0] = Math.min(min[0]!, x0); min[1] = Math.min(min[1]!, y0); max[0] = Math.max(max[0]!, x1); max[1] = Math.max(max[1]!, y1);
    min[2] = Math.min(min[2]!, f.z); max[2] = Math.max(max[2]!, f.z + f.height + 3);   // the roof above the top floor
  }
  for (const it of site.outdoor ?? []) {
    if ((it.type !== 'tree' && it.type !== 'bush') || !it.at) continue;
    const [x, y] = it.at.map(Number) as [number, number], r = Number(it.r ?? 1);
    min[0] = Math.min(min[0]!, x - r); min[1] = Math.min(min[1]!, y - r); max[0] = Math.max(max[0]!, x + r); max[1] = Math.max(max[1]!, y + r);
  }
  const orbit = frameBox(min, max, W / H);
  const camera = { floor: 'outdoor', target: orbit.target, distance: orbit.distance, azimuth: orbit.azimuth, polar: orbit.polar };

  const t0 = performance.now();
  const reader = async (p: string) => new Uint8Array(await readFile(p.startsWith('library:') ? join(LIBRARY, p.slice(8)) : resolve(dir, p)));
  const built = await build(house, { readFile: reader });
  const glb = writeHouseGlb(built), twin = JSON.parse(JSON.stringify(built.twin));
  const bundle = await Bun.build({ entrypoints: [join(ROOT, 'src/viewer/index.ts')], format: 'esm', target: 'browser', external: ['three', 'three/*'] });
  if (!bundle.success) throw new Error('viewer build failed: ' + bundle.logs.join('\n'));
  const viewerJs = await bundle.outputs[0]!.text();
  const PAGE = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#222} #v{width:${W}px;height:${H}px}</style>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/":"/three/"}}</script>
<div id="v"></div><script type="module">import * as V from '/house-viewer.js'; window.V = V; window.ok = true;</script>`;
  const js = { headers: { 'content-type': 'text/javascript' } };
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch(req) {
      const p = decodeURIComponent(new URL(req.url).pathname);
      if (p === '/') return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
      if (p === '/house-viewer.js') return new Response(viewerJs, js);
      if (p.startsWith('/three/') && !p.includes('..')) return new Response(Bun.file(join(ROOT, 'node_modules', p)), js);
      if (p === '/h/house.glb') return new Response(new Blob([glb as BlobPart]));
      if (p === '/h/twin.json') return Response.json(twin);
      return new Response('not found', { status: 404 });
    },
  });
  const tiles: (SeasonTile & { png: Uint8Array })[] = [];
  const { launchChrome, closeChrome } = await import('./chrome.ts');
  try {
    const browser = await launchChrome();
    try {
      const page = await browser.newPage({ viewport: { width: W, height: H }, timezoneId: browserZone(tz) });
      page.setDefaultTimeout(120000);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`http://127.0.0.1:${server.port}/`);
      await page.waitForFunction(() => (window as any).ok);
      await page.evaluate(async ({ camera, place, profile }) => {
        const { V } = window as any;
        const v = V.mount(document.getElementById('v'), { model: { glbUrl: '/h/house.glb', twinUrl: '/h/twin.json' }, profile, place,
          camera, statusBadge: false, features: { traffic: false } });
        (window as any).v = v;
        await v.ready;
      }, { camera, place, profile: prof });
      if (errors.length) throw new Error('viewer: ' + errors.join('; '));
      const years = new Set(shots.map((s) => s.day.slice(0, 4))).size > 1;   // the year only where it tells tiles apart
      for (const s of shots) {
        const date = new Date(s.at), season = s.season ?? seasonOf(new Date(s.day + 'T12:00:00'), place.latitude);
        const res = await page.evaluate(async ({ season, iso, camera }) => {
          const v = (window as any).v;
          v.setSeason({ season, date: iso, badge: false });
          v.setCamera(camera);                         // linked: every tile from the same camera
          const raf = () => new Promise((r) => requestAnimationFrame(r));
          for (let i = 0; i < 4; i++) { v.invalidate(); await raf(); }
          return { info: v.getSeason(), camera: v.getCamera() };
        }, { season, iso: date.toISOString(), camera });
        const png = new Uint8Array(await page.locator('#v').screenshot({ type: 'png' }));
        const facades: Record<string, number> = {};
        for (const w of studyDay(house, s.day, { ...place, north: site.geo?.north ?? 0, tz }).windows) facades[w.facing] = Math.max(facades[w.facing] ?? 0, w.hours);
        tiles.push({ season, date: date.toISOString(), label: seasonLabel(season, date, zoneOffset(s.at, tz), years), facades, camera: res.camera, info: res.info, png });
      }
    } finally { await closeChrome(browser); }
  } finally { server.stop(true); }

  // the sheet: tiles in a grid (two across from two up), each with its label and facade sun hours under it
  const cols = tiles.length >= 2 ? 2 : 1, rows = Math.ceil(tiles.length / cols), cap = 46, gap = 8;
  const SW = cols * W + (cols + 1) * gap, SH = rows * (H + cap) + (rows + 1) * gap;
  const font = findFont(), fam = font?.family ?? 'sans-serif';
  const parts = tiles.map((t, i) => {
    const x = gap + (i % cols) * (W + gap), y = gap + Math.floor(i / cols) * (H + cap + gap);
    const sun = Object.entries(t.facades).sort((a, b) => b[1] - a[1]).map(([f, h]) => `${f} ${h.toFixed(1)} h`).join(' · ') || 'no windows in outer walls';
    return `<image x="${x}" y="${y}" width="${W}" height="${H}" href="data:image/png;base64,${Buffer.from(t.png).toString('base64')}"/>
<rect x="${x}" y="${y + H}" width="${W}" height="${cap}" fill="#2b2b4a"/>
<text x="${x + 10}" y="${y + H + 19}" font-family="${fam}" font-size="15" font-weight="bold" fill="#fff">${esc(t.label)}</text>
<text x="${x + 10}" y="${y + H + 38}" font-family="${fam}" font-size="12" fill="#d8d8f0">Sun on facades (windows, house's own shade): ${esc(sun)}</text>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SW}" height="${SH}" viewBox="0 0 ${SW} ${SH}"><rect width="100%" height="100%" fill="#1d1d2e"/>${parts.join('\n')}</svg>`;
  const sheet = await rasterise(svg, SW, font);
  await writeFile(values.out, sheet);
  emit({ file: values.out, width: SW, height: SH, profile: prof, place: { ...place, located, tz }, camera,
    tiles: tiles.map(({ png: _, info, ...t }) => ({ ...t, snow: info?.snow, bare: info?.bare, lightsOn: info?.lightsOn, sun: info?.sun, grown: info?.grown })),
    ms: Math.round(performance.now() - t0) });
  return 0;
}

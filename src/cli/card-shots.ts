// Pictures of the card on made-up states (#396): the house built in memory and shown by the dashboard's own viewer
// (src/viewer) in one headless Chrome, a fresh mount per picture, so none depends on the one before it.
//
// Never Home Assistant: the page is served by this process and holds only the viewer, the built house and the made-up
// states; everything else it might ask for is refused twice (the page's policy and the browser's routes). Nothing here
// reads the saved connection (test/card-shots.test.ts).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { build, writeHouseGlb } from '../build.ts';
import type { ContextBuilding } from '../core/geo.ts';
import { toSite, type SiteFrame } from '../core/frame.ts';
import { loadHouse } from '../core/index.ts';
import { stuckIn, type Stuck } from '../geom/camera-place.ts';
import type { SceneNode } from '../geom/scene.ts';
import type { Wish } from '../core/notes.ts';
import type { House } from '../core/spec.ts';
import { sunSite } from '../core/sun-day.ts';
import { wishTarget } from '../core/wish-targets.ts';
import { usedEntities } from '../ha/match.ts';   // which entities a house file names: text only, no connection
import type { BuildingMode, CameraState, StateMap, Twin, TwinLayer } from '../viewer/contract.ts';
import { frameOfFloor } from '../viewer/frames.ts';
import { frameBox, type RenderProfileName } from '../viewer/profiles.ts';
import { DEFAULT_PLACE } from '../viewer/season.ts';
import { toOrbit } from '../viewer/view-tween.ts';
import { cardSource, readCardStates, SHOT_KINDS, type CardPlace } from './card-states.ts';
import { standAt, standInPage, type Stand } from './card-stand.ts';
import { exists, modelReader, needModels } from './model-files.ts';
import { focusBox3 } from './render-plan.ts';
import { browserZone } from './seasons.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** One picture: its file name (without .png), what it shows and where from. No camera: the card's own view of the floor. */
export interface CardShot {
  name: string; of: string; floor: string;
  camera?: Pick<CameraState, 'target' | 'distance' | 'azimuth' | 'polar'>;
  cutaway?: boolean; layers?: TwinLayer[]; building?: BuildingMode;
  /** where the camera was put, when the command said so itself (`camera:`) */
  eye?: [number, number, number];
  /** from exactly there, with this lens (#931) */
  stand?: Stand;
}
/** The picture `preview --camera` makes. */
export const standShot = (stand: Stand): CardShot => ({ name: 'camera', of: 'camera', floor: stand.room ?? 'outdoor', eye: stand.eye, stand });

type Box = [number, number, number, number, number, number];
/** A box in a floor's own metres as the camera that fits it, from the card's usual direction. `air`: metres left round it. */
function frame(b: Box, at: SiteFrame | undefined, aspect: number, air: number): NonNullable<CardShot['camera']> {
  const corners = [[b[0], b[1]], [b[3], b[1]], [b[3], b[4]], [b[0], b[4]]].map((p) => toSite(at, p));
  const xs = corners.map((p) => p[0]), ys = corners.map((p) => p[1]);
  return frameBox([Math.min(...xs) - air, Math.min(...ys) - air, b[2]], [Math.max(...xs) + air, Math.max(...ys) + air, b[5]], aspect);
}

/** `[name=]kind[:what]` as a picture of this house. Throws with the choices when the house has no such thing. */
export function parseShot(text: string, house: House, twin: Twin, aspect: number): CardShot {
  const named = /^([A-Za-z0-9][\w-]{0,79})=(.+)$/.exec(text), of = (named?.[2] ?? text).trim();
  const name = named?.[1] ?? of.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  const cut = of.indexOf(':'), kind = cut < 0 ? of : of.slice(0, cut), what = cut < 0 ? '' : of.slice(cut + 1);
  const floors = house.floors.map((f) => f.id), none = (thing: string, have: string[]) => new Error(`--shot ${text}: no ${thing} '${what}' (${have.join(', ') || 'the house has none'})`);
  if (!name) throw new Error(`--shot ${text}: give the picture a name: name=${of}`);
  if ((of === 'all' || of === 'outdoor')) return { name, of, floor: of };
  if (what) {
    if (kind === 'floor') {
      if (!floors.includes(what)) throw none('floor', floors);
      return { name, of, floor: what };
    }
    if (kind === 'room') {
      const rooms = house.floors.flatMap((f) => f.rooms.map((r) => ({ f, key: r.key })));
      const hits = rooms.filter((r) => r.key === what || `${r.f.id}/${r.key}` === what);
      if (!hits.length) throw none('room', rooms.map((r) => `${r.f.id}/${r.key}`));
      if (hits.length > 1) throw new Error(`--shot ${text}: several rooms are called '${what}': ${hits.map((r) => `room:${r.f.id}/${r.key}`).join(', ')}`);
      const { f, key } = hits[0]!;
      return { name, of, floor: f.id, camera: frame(focusBox3(f, key)!, frameOfFloor(twin, f.id), aspect, 0.3) };
    }
    if (kind === 'item') {
      const f = house.floors.find((x) => focusBox3(x, what));
      if (!f) throw new Error(`--shot ${text}: no item, wall or room '${what}' (inspect lists the ids)`);
      return { name, of, floor: f.id, camera: frame(focusBox3(f, what)!, frameOfFloor(twin, f.id), aspect, 0.8) };
    }
    if (kind === 'view') {
      const v = house.views?.find((x) => x.id === what);
      if (!v) throw none('saved view', (house.views ?? []).map((x) => x.id));
      return { name, of, floor: v.floor ?? 'all', camera: toOrbit(v.camera), ...(v.cutaway !== undefined ? { cutaway: v.cutaway } : {}), ...(v.layers ? { layers: v.layers } : {}), ...(v.building ? { building: v.building } : {}) };
    }
    if (kind === 'camera') {
      const [floor, at, more] = what.split(':'), n = (at ?? '').split(',').map((x) => (x.trim() ? Number(x) : NaN));
      if (more !== undefined || (n.length !== 6 && n.length !== 7) || !n.every(Number.isFinite) || [0, 1, 2].every((i) => n[i] === n[i + 3])) throw new Error(`--shot ${text}: camera:FLOOR:x,y,z,tx,ty,tz[,FOV], where it stands and what it looks at, in metres, and its lens in degrees`);
      if (![...floors, 'all', 'outdoor'].includes(floor!)) throw new Error(`--shot ${text}: no floor '${floor}' (${[...floors, 'all', 'outdoor'].join(', ')})`);
      if (n.length === 7) {
        let stand: Stand;
        try { stand = standAt(house, n.slice(0, 3) as [number, number, number], n.slice(3, 6) as [number, number, number], n[6]); } catch (e) { throw new Error(`--shot ${text}: ${(e as Error).message.replace('--fov', 'the lens')}`); }
        return { ...standShot(stand), name, of, floor: stand.room ?? floor! };
      }
      return { name, of, floor: floor!, eye: n.slice(0, 3) as [number, number, number], camera: toOrbit({ position: n.slice(0, 3) as [number, number, number], target: n.slice(3) as [number, number, number] }) };
    }
  }
  throw new Error(`--shot ${text}: use ${SHOT_KINDS}`);
}

/** Where a wish's picture was taken: the spot the wish keeps, else the thing it is about, else the whole house. */
export type WishPlace = 'spot' | 'thing' | 'house';

/** One picture per wish, named by its number. A register wish keeps a spot but no camera: it is seen from the card's
 *  usual direction, close enough to see what is round it. */
export function wishShots(wishes: readonly Wish[], card: Pick<Card, 'house' | 'twin' | 'raw' | 'findItem'>, aspect: number): (CardShot & { place: WishPlace })[] {
  const elements = (card.twin.elements ?? []) as Parameters<typeof wishTarget>[0]['elements'];
  const floors = [...card.house.floors].sort((a, b) => a.z - b.z);
  return wishes.map((w) => {
    const t = wishTarget({ raw: card.raw, elements, findItem: card.findItem }, w.el), onFloor = t && floors.find((f) => f.id === t.floor);
    // the card writes 0,0,0 when it does not know where
    const spot = w.at?.length === 3 && w.at.every(Number.isFinite) && w.at.some((v) => v !== 0) ? w.at : null;
    const own = t?.at ?? null, at = spot ?? (own && [...toSite(onFloor ? frameOfFloor(card.twin, onFloor.id) : undefined, own), own[2]!]);
    if (!at) return { name: w.n, of: w.el, floor: 'all', place: 'house' as const };
    const [x, y, z] = at as [number, number, number];
    const named = w.el.split(':')[1], floor = onFloor?.id ?? (t ? 'outdoor' : floors.find((f) => f.id === named)?.id ?? floors.findLast((f) => f.z <= z + 0.05)?.id ?? 'all');
    return { name: w.n, of: w.el, floor, camera: frameBox([x - 1.8, y - 1.8, z - 0.6], [x + 1.8, y + 1.8, z + 0.6], aspect), place: spot ? 'spot' as const : 'thing' as const };
  });
}

/** The house, built once for all its pictures. */
export interface Card { file: string; house: House; raw: any; twin: Twin; glb: Uint8Array; nodes: readonly SceneNode[]; findItem: (uid: string) => any; warnings: string[] }
export async function buildCard(houseFile: string): Promise<Card> {
  const file = resolve(houseFile), dir = dirname(file);
  const { house, document, warnings } = loadHouse(await readFile(file, 'utf8'), { dir, lenient: true });
  await needModels(house.floors, dir);
  const built = await build(house, { readFile: modelReader(dir), lenient: true });
  return { file, house, raw: document.raw(), twin: JSON.parse(JSON.stringify(built.twin)) as Twin, glb: writeHouseGlb(built), nodes: built.nodes, findItem: (uid) => document.findItem(uid) ?? null, warnings };
}

/** The first picture whose camera can see nothing, and what it stands in (#932). */
export async function stuckShot(card: Pick<Card, 'house' | 'nodes' | 'twin'>, shots: readonly CardShot[]): Promise<{ eye: [number, number, number]; stuck: Stuck } | null> {
  if (!shots.some((s) => s.eye)) return null;
  const [{ gather }, { aroundModel }] = await Promise.all([import('../photo/scene.ts'), import('../photo/stand.ts')]);
  const around = { ...aroundModel(gather(card.nodes)), neighbours: (card.twin.site as { context?: ContextBuilding[] } | undefined)?.context, within: true };
  for (const s of shots) if (s.eye) {
    // a floor is shown with the house cut open over it, unless one stands in a room of it with a lens of one's own
    const stuck = stuckIn(card.house, card.nodes, s.eye, { ...around, open: s.floor !== 'outdoor' });
    if (stuck) return { eye: s.eye, stuck };
  }
  return null;
}

/** The made-up states of a picture: everything the house binds, with the states file's on top. */
export interface CardWorld { states: StateMap; now: string; place: CardPlace; date: string; time: string; weather: string; set: number; unknown: string[]; ignored: string[] }
export async function cardWorld(card: Pick<Card, 'house' | 'raw' | 'twin'>, statesFile?: string, today = new Date()): Promise<CardWorld> {
  const at = sunSite(card.house.site), place: CardPlace = at ? { latitude: at.latitude, longitude: at.longitude, timeZone: browserZone(at.tz) } : { ...DEFAULT_PLACE, timeZone: 'UTC' };
  let given = null;
  if (statesFile !== undefined) {
    let v: unknown;
    const text = await readFile(statesFile, 'utf8');
    try { v = parseYaml(text); } catch (e) { throw new Error(`${statesFile}: ${(e as Error).message}`); }
    given = readCardStates(v, statesFile);
  }
  const { sim, unknown, ignored } = cardSource(card.twin, usedEntities(card.raw).keys(), place, given, statesFile, today);
  const m = sim.settings.minutes, two = (n: number) => String(n).padStart(2, '0');
  const sky = Object.entries(sim.snapshot()).find(([id]) => id.startsWith('weather.'))?.[1].state ?? '';
  return { states: sim.snapshot(), now: sim.now().toISOString(), place, date: sim.settings.date, time: `${two(Math.floor(m / 60))}:${two(m % 60)}`,
    weather: sky, set: Object.keys(given?.states ?? {}).length - unknown.length, unknown, ignored };
}

export interface DrawOptions { width: number; height: number; profile: RenderProfileName; layers?: TwinLayer[]; signal?: AbortSignal }
/** `settled` false: something still moved after 20 s, and the picture was taken anyway. */
export interface Drawn { shot: CardShot; png: Uint8Array; settled: boolean }

/** Every shot, from one browser start. */
export async function drawCard(card: Pick<Card, 'glb' | 'twin'>, world: CardWorld, shots: readonly CardShot[], o: DrawOptions): Promise<Drawn[]> {
  const bundle = await Bun.build({ entrypoints: [join(ROOT, 'src/viewer/index.ts')], format: 'esm', target: 'browser', external: ['three', 'three/*'] });
  if (!bundle.success) throw new Error('viewer build failed: ' + bundle.logs.join('\n'));
  const viewerJs = await bundle.outputs[0]!.text();
  const PAGE = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#222;overflow:hidden} #v{position:fixed;inset:0}</style>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/":"/three/"}}</script>
<div id="v"></div><script type="module">import * as V from '/house-viewer.js'; window.V = V; window.ok = true;</script>`;
  const js = { headers: { 'content-type': 'text/javascript' } };
  const policy = "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:";
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch(req) {
      const p = decodeURIComponent(new URL(req.url).pathname);
      if (p === '/') return new Response(PAGE, { headers: { 'content-type': 'text/html', 'content-security-policy': policy } });
      if (p === '/house-viewer.js') return new Response(viewerJs, js);
      if (p.startsWith('/three/') && !p.includes('..')) return new Response(Bun.file(join(ROOT, 'node_modules', p)), js);
      if (p === '/h/house.glb') return new Response(new Blob([card.glb as BlobPart]));
      if (p === '/h/twin.json') return Response.json(card.twin);
      return new Response('not found', { status: 404 });
    },
  });
  const origin = `http://127.0.0.1:${server.port}`, out: Drawn[] = [];
  try {
    o.signal?.throwIfAborted();
    const { launchChrome, closeChrome } = await import('./chrome.ts');
    const browser = await launchChrome(o.signal ? { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false } : {});
    let closing: Promise<void> | undefined;
    const close = () => (closing ??= closeChrome(browser));
    o.signal?.addEventListener('abort', close, { once: true });
    try {
      o.signal?.throwIfAborted();
      const page = await browser.newPage({ viewport: { width: o.width, height: o.height }, deviceScaleFactor: 1, timezoneId: world.place.timeZone, reducedMotion: 'reduce', serviceWorkers: 'block' });
      page.setDefaultTimeout(120_000);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('**/*', (route) => (route.request().url().startsWith(origin + '/') ? route.continue() : route.abort()));
      await page.goto(origin + '/');
      await page.waitForFunction(() => (window as any).ok);
      await page.evaluate(`window.stand = ${standInPage}`);
      for (const shot of shots) {
        await page.evaluate(({ shot, world, profile, layers }) => {
          const w = window as any, el = document.getElementById('v')!;
          w.card?.dispose();
          el.replaceChildren();
          // a source that never changes: the viewer contract's StateSource
          const states = { status: 'simulated', snapshot: () => world.states, subscribe: () => () => {} };
          const v = (w.card = w.V.mount(el, { model: { glbUrl: '/h/house.glb', twinUrl: '/h/twin.json' }, strict: true, profile, profileFallback: false, states,
            place: world.place, now: () => new Date(world.now), layers: shot.layers ?? layers ?? ['lighting'], dryRun: true,
            features: { traffic: false }, camera: { floor: shot.floor, ...shot.camera } }));
          w.shown = null;
          v.ready.then(() => {
            // walls as a new visitor's card has them, or as the saved view says
            v.setView({ ...v.getView(), cutaway: shot.cutaway ?? v.getView().cutaway, ...(shot.building && { building: shot.building }) }, { transition: 0 });
            if (shot.stand) w.stand(v.core, shot.stand);
            // quiet: nothing eases any more and the snow lies as deep as it will (rain and clouds never rest)
            const core = v.core, since = performance.now();
            let still = 0;
            const look = () => {
              const g = core._wx?.g, to = core._wx?.gTo;
              still = core._last === 0 && (!g || Object.keys(to).every((k) => g[k] === to[k])) ? still + 1 : 0;
              const late = performance.now() - since > 20_000;
              if (still >= 5 || late) { w.shown = { settled: !late }; return; }
              if (still < 2) v.invalidate();
              requestAnimationFrame(look);
            };
            requestAnimationFrame(look);
          }, (e: Error) => { w.shown = { error: e.message }; });
        }, { shot, world: { states: world.states, now: world.now, place: world.place }, profile: o.profile, layers: o.layers });
        await page.waitForFunction(() => (window as any).shown);
        const r = await page.evaluate(() => (window as any).shown as { settled: boolean; error?: string });
        if (r.error || errors.length) throw new Error(`the card could not show ${shot.of}: ${[r.error, ...errors].filter(Boolean).join('; ')}`);
        out.push({ shot, png: new Uint8Array(await page.screenshot({ type: 'png' })), settled: r.settled });
      }
      return out;
    } finally { o.signal?.removeEventListener('abort', close); await close(); }
  } finally { server.stop(true); }
}

/** Refuses before anything is drawn when a picture's file is there already, or two pictures would share one. */
export async function freshFiles(files: readonly string[]): Promise<void> {
  const twice = files.find((f, i) => files.indexOf(f) !== i);
  if (twice) throw new Error(`two pictures would both be ${twice}: name them (name=room:kitchen)`);
  const there: string[] = [];
  for (const f of files) if (await exists(f)) there.push(f);
  if (there.length) throw new Error(`EEXIST: file already exists: ${there.join(', ')}`);
}

/** Writes new files only, never over one. `secret`: for the owner's eyes alone (0600, a new folder 0700). */
export async function writeNew(files: readonly { path: string; data: Uint8Array }[], secret = false): Promise<void> {
  for (const { path } of files) await mkdir(dirname(path), { recursive: true, ...(secret ? { mode: 0o700 } : {}) });
  for (const { path, data } of files) await writeFile(path, data, { flag: 'wx', ...(secret ? { mode: 0o600 } : {}) });
}

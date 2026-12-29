// Thumbnails for everything the catalogue can place, drawn by the real builder in headless Chrome.
//   bun run thumbs [--force] [--only id,id] [--check]
// One 256x256 image per entry in library/thumbs/ (webp, or png when Chrome cannot write webp) and
// library/thumbs/index.json: id -> { file, size, bytes, hash }. An entry is drawn again only when
// the hash of its inputs (its item, its model file, the builder and this script) changed.
// Entries: every CATALOGUE type (id = type, e.g. "sofa"), every garden thing (id = its card's key) and every Kenney kit model ("kenney:loungeSofa").
// The old Blender thumbnails in library/kenney/thumbs/ are left alone (ha-home-studio's card uses them).
import { parseArgs } from 'node:util';
import { dirname, join, resolve } from 'node:path';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { CATALOGUE } from '../../src/app/catalogue.ts';
import { GARDEN_THINGS } from '../../src/app/garden-things.ts';
import { KITCHEN_THINGS } from '../../src/app/kitchen-things.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const OUT = join(ROOT, 'library/thumbs');
export const SIZE = 256;
const SUPERSAMPLE = 2;      // drawn at 512 and scaled down, for smooth edges

export interface ThumbEntry { id: string; file: string; item: Record<string, unknown>; glb?: string }
export interface IndexEntry { file: string; size: number; bytes: number; hash: string }
export interface ThumbIndex { version: 1; size: number; thumbs: Record<string, IndexEntry> }

/** Every entry that gets a thumbnail: the catalogue's types and the Kenney kit's models. */
export async function entries(): Promise<ThumbEntry[]> {
  const out: ThumbEntry[] = CATALOGUE.map(c => ({ id: c.type, file: c.type, item: { type: c.type, id: 'thumb', name: c.name, at: [0, 0] } }));
  // `exterior: false`: a pergola is the outside of the house, which is not drawn with a floor
  for (const g of GARDEN_THINGS) out.push({ id: g.type, file: g.type, item: { type: g.builds, id: 'thumb', name: g.name, at: [0, 0], ...g.extra, exterior: false } });
  for (const k of KITCHEN_THINGS) out.push({ id: k.type, file: k.type.replace('kitchen_unit:', 'kitchen/'), item: { type: k.builds, id: 'thumb', name: k.name, at: [0, 0], ...k.extra } });
  const kit = JSON.parse(await readFile(join(ROOT, 'library/kenney/index.json'), 'utf8')) as { models: { name: string; size: number[] }[] };
  for (const m of kit.models) {
    const name = m.name.replace(/^kenney:/, '');
    out.push({ id: m.name, file: 'kenney/' + name, glb: `library/kenney/${name}.glb`,
      item: { type: 'box', id: 'thumb', name, at: [0, 0], model: name, size: m.size } });
  }
  // the open model library (library/models/<id>/model.glb, `model: lib:<id>`); also copied to its thumb.webp
  const lib = JSON.parse(await readFile(join(ROOT, 'library/models/index.json'), 'utf8')) as { models: { id: string; name: string; size: number[] }[] };
  for (const m of lib.models) {
    out.push({ id: 'lib:' + m.id, file: 'models/' + m.id, glb: `library/models/${m.id}/model.glb`,
      item: { type: 'box', id: 'thumb', name: m.name, at: [0, 0], model: 'lib:' + m.id, size: m.size } });
  }
  return out;
}

const sha = (...parts: (string | Uint8Array)[]) => {
  const h = new Bun.CryptoHasher('sha256');
  for (const p of parts) { h.update(p); h.update('\0'); }
  return h.digest('hex').slice(0, 16);
};

/** Hash of what every picture depends on: the builder, the model reader and this script. */
async function globalHash() {
  const files: string[] = [];
  for (const dir of ['src/geom', 'src/io']) for (const f of (await readdir(join(ROOT, dir), { recursive: true })).sort()) if (f.endsWith('.ts')) files.push(join(dir, f));
  files.push('tools/thumbs/thumbs.ts');
  return sha(...await Promise.all(files.map(async f => new Uint8Array(await readFile(join(ROOT, f))))));
}

export async function inputHash(e: ThumbEntry, global: string) {
  return sha(global, JSON.stringify(e.item), e.glb ? new Uint8Array(await readFile(join(ROOT, e.glb))) : '');
}

export async function readIndex(): Promise<ThumbIndex> {
  try { return JSON.parse(await readFile(join(OUT, 'index.json'), 'utf8')); }
  catch { return { version: 1, size: SIZE, thumbs: {} }; }
}

/** Which entries need drawing: no image yet (or the file is gone), or inputs changed. */
export async function stale(all: ThumbEntry[], index: ThumbIndex, exists: (file: string) => Promise<boolean>): Promise<{ entry: ThumbEntry; hash: string }[]> {
  const g = await globalHash();
  const out: { entry: ThumbEntry; hash: string }[] = [];
  for (const entry of all) {
    const hash = await inputHash(entry, g), old = index.thumbs[entry.id];
    if (!old || old.hash !== hash || !await exists(old.file)) out.push({ entry, hash });
  }
  return out;
}

const houseYaml = (item: unknown) => JSON.stringify({ house: 'Thumb', site: { ground: false },
  floors: [{ id: 'main', z: 0, walls: [{ from: [200, 200], to: [201, 200] }], rooms: [], furniture: [item] }] });

/** Runs in the page: draws one house, frames the item three-quarter from the front, returns the image. */
async function drawInPage(text: string, size: number, scale: number) {
  const { ed, vp } = (window as any).studio;
  const V: any = vp.persp.position.constructor;         // the page's own three.js Vector3
  ed.load(text, { name: 'thumb', label: 'thumb', handle: null, readFile: async () => { throw Error('no file'); } });
  await new Promise(r => requestAnimationFrame(() => r(null)));
  for (let i = 0; !(ed.ready || ed.error); i++) { await new Promise(r => setTimeout(r, 15)); if (i > 2000) throw Error('build timeout'); }
  if (ed.error) throw Error(String(ed.error));
  vp.floor = 0;
  vp.root.updateMatrixWorld(true);
  // world-space box of everything drawn
  const lo = new V(1e9, 1e9, 1e9), hi = new V(-1e9, -1e9, -1e9);
  const keep = new Set<any>(vp.objectsWhere((u: any) => u.role === 'furniture' || u.role === 'ground_item'));
  vp.model.traverse((o: any) => { if (o.isMesh) o.visible = false; });
  for (const root of keep) root.traverse((o: any) => { if (o.isMesh) o.visible = true; });
  for (const root of keep) root.traverse((o: any) => {
    if (!o.isMesh || !o.visible || !o.geometry) return;
    o.geometry.computeBoundingBox();
    const b = o.geometry.boundingBox;
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
      const p = new V(x, y, z).applyMatrix4(o.matrixWorld);
      lo.min(p); hi.max(p);
    }
  });
  if (lo.x > hi.x) throw Error('nothing drawn');
  const centre = lo.clone().add(hi).multiplyScalar(0.5), dim = hi.clone().sub(lo);
  const cam = vp.persp;
  cam.fov = 26; cam.aspect = 1; cam.near = 0.05; cam.far = 200; cam.updateProjectionMatrix();
  // The front of an item at rot 0 faces house +y = world -z: look at it from the front, a little to the right and above.
  const dir = new V(0.72, 0.62, -1).normalize();
  const corners: any[] = [];
  for (const x of [lo.x, hi.x]) for (const y of [lo.y, hi.y]) for (const z of [lo.z, hi.z]) corners.push(new V(x, y, z));
  const target = centre.clone();
  let dist = Math.max(dim.x, dim.y, dim.z) * 3;
  const project = () => {
    cam.position.copy(target).addScaledVector(dir, dist);
    cam.up.set(0, 1, 0); cam.lookAt(target); cam.updateMatrixWorld(true); cam.updateProjectionMatrix();
    let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    for (const c of corners) { const p = c.clone().project(cam); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    return { x0, x1, y0, y1 };
  };
  for (let k = 0; k < 8; k++) {                         // refit: centre the projected box, then scale it to fill 86%
    const { x0, x1, y0, y1 } = project();
    const right = new V().setFromMatrixColumn(cam.matrixWorld, 0), up = new V().setFromMatrixColumn(cam.matrixWorld, 1);
    const m = dist * Math.tan(cam.fov * Math.PI / 360);   // metres per NDC unit at the target's depth
    target.addScaledVector(right, (x0 + x1) / 2 * m).addScaledVector(up, (y0 + y1) / 2 * m);
    dist *= (Math.max(x1 - x0, y1 - y0) / 2) / 0.86;
  }
  project();
  vp.controls.target.copy(target);
  // Soft light from above-left of the camera (the viewport's own sun and sky), no shadow maps.
  const sun = vp.scene.children.find((o: any) => o.isDirectionalLight);
  const right = new V().setFromMatrixColumn(cam.matrixWorld, 0);
  const r = dim.length();
  sun.position.copy(centre).addScaledVector(dir, r * 2).addScaledVector(right, -r * 1.6).add(new V(0, r * 2.2, 0));
  sun.target.position.copy(centre); sun.target.updateMatrixWorld(true);
  sun.castShadow = false;
  vp.renderer.shadowMap.enabled = false;
  vp.scene.background = null;
  vp.renderer.setClearColor(0x000000, 0);
  vp.renderer.render(vp.scene, cam);
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d')!;
  // a faint contact shadow under the object, from its footprint on the floor
  const foot = [[lo.x, lo.z], [hi.x, lo.z], [hi.x, hi.z], [lo.x, hi.z]].map(([x, z]) => new V(x, lo.y, z).project(cam));
  const sx = foot.map(p => (p.x + 1) / 2 * size), sy = foot.map(p => (1 - p.y) / 2 * size);
  const cx = sx.reduce((a, b) => a + b) / 4, cy = sy.reduce((a, b) => a + b) / 4;
  const rx = (Math.max(...sx) - Math.min(...sx)) / 2, ry = (Math.max(...sy) - Math.min(...sy)) / 2;
  g.save(); g.translate(cx, cy); g.scale(1, Math.max(0.2, ry / Math.max(rx, 1)));
  const rad = g.createRadialGradient(0, 0, 0, 0, 0, rx * 1.05);
  rad.addColorStop(0, 'rgba(40,36,30,0.28)'); rad.addColorStop(0.7, 'rgba(40,36,30,0.12)'); rad.addColorStop(1, 'rgba(40,36,30,0)');
  g.fillStyle = rad; g.beginPath(); g.arc(0, 0, rx * 1.05, 0, Math.PI * 2); g.fill(); g.restore();
  g.imageSmoothingQuality = 'high'; g.drawImage(vp.renderer.domElement, 0, 0, size, size);
  const blob: Blob = await new Promise(res => c.toBlob(b => res(b!), 'image/webp', 0.88));
  const out = blob.type === 'image/webp' ? blob : await new Promise<Blob>(res => c.toBlob(b => res(b!), 'image/png'));
  const bytes = new Uint8Array(await out.arrayBuffer());
  let str = ''; for (let i = 0; i < bytes.length; i += 8192) str += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { type: out.type, b64: btoa(str) };
}

export async function chromeAvailable(): Promise<boolean> {
  try {
    const { launchChrome, closeChrome } = await import('../../src/cli/chrome.ts');
    await closeChrome(await launchChrome()); return true;
  } catch { return false; }
}

export async function renderAll(todo: { entry: ThumbEntry; hash: string }[], index: ThumbIndex, log = (s: string) => console.log(s), out = OUT) {
  const { launchChrome, closeChrome } = await import('../../src/cli/chrome.ts');
  const { serveEditor } = await import('../../src/app/server.ts');
  const server = serveEditor(() => new Map());
  const px = SIZE * SUPERSAMPLE;
  try {
    const browser = await launchChrome();
    try {
      const page = await browser.newPage({ viewport: { width: px, height: px }, deviceScaleFactor: 1, locale: 'en-US' });
      page.on('pageerror', e => log('page error: ' + e.message));
      await page.route('**/*', r => new URL(r.request().url()).origin === server.url.origin ? r.continue() : r.abort());
      await page.goto(server.url + '?view=floor');
      await page.addStyleTag({ content: '#viewport {position:fixed;inset:0;z-index:100;width:' + px + 'px;height:' + px + 'px} #viewport > :not(canvas) {display:none!important}' });
      await page.evaluate(() => {
        const { vp } = (window as any).studio;
        vp.drawing = false; vp.gridOverride = false; vp.resize();
      });
      await mkdir(join(out, 'kenney'), { recursive: true });
      await mkdir(join(out, 'models'), { recursive: true });
      await mkdir(join(out, 'kitchen'), { recursive: true });
      for (const { entry, hash } of todo) {
        const r = await page.evaluate(`(${drawInPage.toString()})(${JSON.stringify(houseYaml(entry.item))}, ${SIZE}, ${SUPERSAMPLE})`) as
          { type: string; b64: string };
        const ext = r.type === 'image/webp' ? 'webp' : 'png';
        const file = `${entry.file}.${ext}`;
        const bytes = Buffer.from(r.b64, 'base64');
        await writeFile(join(out, file), bytes);
        if (entry.id.startsWith('lib:') && out === OUT) await writeFile(join(ROOT, 'library/models', entry.id.slice(4), `thumb.${ext}`), bytes);
        const old = index.thumbs[entry.id];
        if (old && old.file !== file) await rm(join(out, old.file), { force: true });
        index.thumbs[entry.id] = { file, size: SIZE, bytes: bytes.length, hash };
      }
    } finally { await closeChrome(browser); }
  } finally { server.stop(true); }
}

/** One image of every thumbnail with its id, on a light background and again on a dark one (to see the edges). */
export async function contactSheet(index: ThumbIndex, file: string) {
  const { launchChrome, closeChrome } = await import('../../src/cli/chrome.ts');
  const cells = await Promise.all(Object.entries(index.thumbs).map(async ([id, e]) => {
    const b = await readFile(join(OUT, e.file));
    return `<figure><img src="data:image/${e.file.split('.').pop()};base64,${b.toString('base64')}"><figcaption>${id}</figcaption></figure>`;
  }));
  const html = `<style>body{margin:0;display:grid;grid-template-columns:repeat(12,128px);font:9px sans-serif;background:#fff}
    figure{margin:0;width:128px;height:140px;text-align:center}figure:nth-child(odd){background:#f3f3f0}figure:nth-child(4n+2){background:#2b2d30;color:#ddd}
    img{width:128px;height:128px}figcaption{height:12px;overflow:hidden;white-space:nowrap}</style>${cells.join('')}`;
  const browser = await launchChrome();
  try {
    const page = await browser.newPage({ viewport: { width: 12 * 128, height: 800 } });
    await page.setContent(html);
    await page.screenshot({ path: file, fullPage: true });
  } finally { await closeChrome(browser); }
}

async function main() {
  const { values } = parseArgs({ options: { force: { type: 'boolean' }, only: { type: 'string' }, check: { type: 'boolean' }, sheet: { type: 'string' } } });
  const t0 = performance.now();
  const all = await entries();
  const index = await readIndex();
  const exists = (f: string) => Bun.file(f).exists();
  const want = values.only?.split(',');
  let todo = await stale(all, index, f => exists(join(OUT, f)));
  if (values.force) { const g = await globalHash(); todo = await Promise.all(all.map(async entry => ({ entry, hash: await inputHash(entry, g) }))); }
  if (want) todo = todo.filter(t => want.includes(t.entry.id));
  // drop images of entries that no longer exist
  const ids = new Set(all.map(e => e.id));
  for (const [id, e] of Object.entries(index.thumbs)) if (!ids.has(id)) { await rm(join(OUT, e.file), { force: true }); delete index.thumbs[id]; }
  console.log(`${all.length} entries, ${todo.length} to draw`);
  if (values.check) { process.exit(todo.length ? 1 : 0); }
  if (todo.length) {
    await renderAll(todo, index);
    index.thumbs = Object.fromEntries(all.filter(e => index.thumbs[e.id]).map(e => [e.id, index.thumbs[e.id]]));
    await writeFile(join(OUT, 'index.json'), JSON.stringify(index, null, 1) + '\n');
  }
  if (values.sheet) await contactSheet(index, values.sheet);
  const bytes = Object.values(index.thumbs).reduce((s, e) => s + e.bytes, 0);
  console.log(JSON.stringify({ drawn: todo.length, images: Object.keys(index.thumbs).length, totalBytes: bytes, ms: Math.round(performance.now() - t0) }));
}
if (import.meta.main) await main();

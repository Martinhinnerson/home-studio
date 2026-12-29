// `preview --compare VIEW` (#934): a saved view's photo and the model seen from the same camera, in one picture of its
// own. The camera's fov is the photo's vertical one, so the model is drawn in the photo's proportions. The page serves
// the editor's code only: the house, its models and the photo go to this tab alone, and nothing leaves the computer.
import { dirname, resolve, sep } from 'node:path';
import { readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { loadHouse } from '../core/index.ts';
import { viewPhotos } from '../core/view-photo.ts';
import { imageSize } from '../io/asset-inventory.ts';
import { exists, needModels } from './model-files.ts';
import { PROFILES, profileName } from '../viewer/profiles.ts';

const TAKES = ['compare', 'blend', 'out', 'width', 'fast', 'profile', 'json', 'view'];
const GAP = 8, MOST = 100 << 20;
const TYPE = (b: Uint8Array) => (b[0] === 0x89 ? 'image/png' : b[0] === 0xff ? 'image/jpeg' : 'image/webp');

/** The bytes of the view's photo. Every way it can be wrong is said in plain words, before anything is started. */
export async function photoOf(raw: any, view: { id: string; name?: string; camera: { ortho?: number } }, dir: string): Promise<{ path: string; bytes: Uint8Array }> {
  const path = viewPhotos(raw).get(view.id), call = `the view '${view.id}'`;
  if (view.camera.ortho !== undefined) throw Error(`${call} is a plan view: a photo is compared with a 3D view`);
  if (!path) throw Error(`${call} has no photo: give it one with {"op":"view.set","view":"${view.id}","photo":"photos/${view.id}.jpg"}`);
  const root = await realpath(dir), at = await realpath(resolve(dir, path)).catch(() => null);
  if (!at) throw Error(`the photo of ${call} is missing: there is no ${path} beside the house`);
  if (!at.startsWith(root + sep)) throw Error(`the photo of ${call}, ${path}, is a link that leads out of the house's folder`);
  const s = await stat(at);
  if (!s.isFile() || s.size > MOST) throw Error(`the photo of ${call}, ${path}, is ${s.isFile() ? 'larger than 100 MB' : 'not a file'}`);
  const bytes = new Uint8Array(await readFile(at));
  if (!imageSize(bytes)) throw Error(`the photo of ${call}, ${path}, is not a JPEG, PNG or WebP picture that can be read`);
  return { path, bytes };
}

export async function comparePreview(v: Record<string, any>, positionals: string[], emit: (summary: object) => void, signal?: AbortSignal): Promise<void> {
  const t0 = performance.now(), other = Object.keys(v).find((k) => !TAKES.includes(k) || (k === 'view' && v.view !== 'iso'));
  if (v.compare === undefined) throw Error('--blend needs --compare VIEW');
  if (other) throw Error(`--compare shows a saved view and its photo: it takes no --${other}`);
  if (positionals.length !== 1 || !v.out) throw Error('--compare needs a house and --out FILE.png');
  if (!v.out.toLowerCase().endsWith('.png')) throw Error('--compare makes a .png picture: --out FILE.png');
  const longest = Math.round(Number(v.width ?? (v.fast ? 720 : 1280)));
  if (!(longest >= 200 && longest <= 4000)) throw Error('--width is 200 to 4000 px: the longer side of each picture');
  const profile = PROFILES[profileName(v.profile ?? 'draft') ?? (() => { throw Error('--profile is draft, studio or presentation'); })()];
  const input = await realpath(positionals[0]!), dir = dirname(input), text = await readFile(input, 'utf8');
  const { house, warnings } = loadHouse(text, { dir, lenient: true }), views = house.views ?? [];
  const view = views.find((x) => x.id === v.compare) ?? views.find((x) => x.name === v.compare);
  if (!view) throw Error(views.length ? `no saved view '${v.compare}': ${views.map((x) => x.id).join(', ')}` : 'this house has no saved views');
  const photo = await photoOf(parse(text), view, dir);
  if (await exists(resolve(v.out))) throw Error(`EEXIST: file already exists: ${v.out}`);
  await needModels(house.floors, dir);

  const { launchChrome, closeChrome } = await import('./chrome.ts');
  const { serveEditor } = await import('../app/server.ts');
  const server = serveEditor(() => new Map());
  try {
    signal?.throwIfAborted();
    const browser = await launchChrome(signal ? { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false } : {});
    let closing: Promise<void> | undefined;
    const close = () => (closing ??= closeChrome(browser));
    signal?.addEventListener('abort', close, { once: true });
    try {
      signal?.throwIfAborted();
      // the browser turns a phone's picture the right way up, so it is asked for the size
      const url = (b: Uint8Array) => `data:${TYPE(b)};base64,${Buffer.from(b).toString('base64')}`;
      const sheet = await browser.newPage({ viewport: { width: longest, height: longest } });
      const [pw, ph] = await sheet.evaluate(async (src) => {
        const img = new Image();
        img.id = 'photo'; img.src = src;
        try { await img.decode(); } catch { return [0, 0]; }
        document.body.append(img);
        return [img.naturalWidth, img.naturalHeight];
      }, url(photo.bytes));
      if (!pw || !ph) throw Error(`the photo of the view '${view.id}', ${photo.path}, cannot be read as a picture`);
      const k = longest / Math.max(pw, ph), width = Math.max(1, Math.round(pw * k)), height = Math.max(1, Math.round(ph * k));

      const page = await browser.newPage({ viewport: { width, height }, locale: 'en-US' });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.route('**/*', async (route) => {
        const u = new URL(route.request().url());
        if (u.origin !== server.url.origin) return route.abort();
        if (!u.pathname.startsWith('/models/')) return route.continue();
        const path = await realpath(resolve(dir, decodeURIComponent(u.pathname.slice(8)))).catch(() => '');
        return path.startsWith(dir + sep) && path.toLowerCase().endsWith('.glb') ? route.fulfill({ path }) : route.abort();
      });
      await page.goto(server.url + '?view=floor');
      await page.addStyleTag({ content: '#viewport {position:fixed;inset:0;z-index:100} #viewport > :not(canvas) {display:none!important}' });
      await page.evaluate(({ text, shadows, ratio }) => {
        const { ed, vp } = (window as any).studio;
        vp.drawing = false;
        vp.renderer.shadowMap.enabled = shadows;
        vp.renderer.setPixelRatio(ratio);
        vp.gridOverride = false;
        vp.resize();
        ed.load(text, { name: 'preview', label: 'preview', handle: null, readFile: async (name: string) => {
          const r = await fetch('/models/' + encodeURIComponent(name));
          if (!r.ok) throw Error('Missing model: ' + name);
          return new Uint8Array(await r.arrayBuffer());
        } });
      }, { text, shadows: profile.shadows !== 'off', ratio: profile.name === 'presentation' ? 2 : 1 });
      await page.waitForFunction(() => { const { ed } = (window as any).studio; return ed.ready || ed.error; });
      const stood = await page.evaluate(async (id) => {
        const { ed, vp } = (window as any).studio;
        if (ed.error) throw Error(ed.error);
        for (let i = 0; i < 300 && !vp.framed; i++) await new Promise((r) => setTimeout(r, 20));
        document.dispatchEvent(new CustomEvent('saved-view-show', { detail: id }));      // as the Views panel shows it
        vp.resize();
        await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
        const p = vp.camera.position;
        return [p.x, -p.z, p.y];
      }, view.id);
      const off = Math.hypot(...view.camera.position.map((x, i) => x - stood[i]!));
      const model = await page.locator('#viewport canvas').screenshot({ type: 'png' });

      const wide = v.blend ? width : 2 * width + GAP;
      await sheet.setViewportSize({ width: wide, height });
      await sheet.evaluate(async ({ src, width, height, blend, gap }) => {
        const photo = document.getElementById('photo')!, img = new Image();
        img.src = src;
        await img.decode();
        document.body.style.cssText = 'margin:0;background:#fff;overflow:hidden';
        document.body.append(img);
        for (const e of [photo, img]) e.style.cssText = `position:absolute;top:0;left:0;width:${width}px;height:${height}px`;
        if (blend) img.style.opacity = '0.5'; else img.style.left = `${width + gap}px`;
      }, { src: url(model), width, height, blend: !!v.blend, gap: GAP });
      const png = await sheet.screenshot({ type: 'png' });
      await writeFile(v.out, png, { flag: 'wx' });
      emit({ file: v.out, bytes: png.byteLength, width: wide, height, view: 'compare', savedView: view.id, photo: photo.path,
        shows: v.blend ? 'the photo and the model over each other, half of each' : 'the photo to the left, the model to the right', each: [width, height], floor: view.floor, camera: view.camera,
        profile: profile.name, ms: Math.round(performance.now() - t0),
        warnings: [...(off > 0.05 ? [`the camera could not stand where the view says: ${off.toFixed(2)} m from it`] : []), ...warnings].slice(0, 3) });
    } finally { signal?.removeEventListener('abort', close); await close(); }
  } finally { server.stop(true); }
}

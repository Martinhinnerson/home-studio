// A quick look at a film (#936): the same frames by the editor's ordinary 3D view, in one headless Chrome. The house is
// opened once, as `preview` does; then only the camera moves. The page is served by this process and may ask for nothing else.
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { serveEditor } from '../app/server.ts';
import { closeChrome, launchChrome } from '../cli/chrome.ts';
import { toOwn } from '../core/frame.ts';
import type { Door, House } from '../core/spec.ts';
import { moveOf, type Move } from './doors.ts';
import { openFloor, type Moment } from './plan.ts';
import type { Pictures } from './pictures.ts';

/** `made`: what the house and its models are, for the pictures' names. */
export async function drawQuick(house: House, text: string, dir: string, made: string, doors: readonly Door[], moments: readonly Moment[], size: { width: number; height: number }, into: Pictures, signal?: AbortSignal): Promise<string[]> {
  const scene = createHash('sha256').update(made).update(JSON.stringify(doors.map((d) => d.src))).digest('hex'), todo = new Map<string, number>(), names: string[] = [];
  const wide = (c: Moment['camera']) => [...c.position, ...c.target, c.fov].map((v) => Math.round(v * 1e4) / 1e4);
  into.scene(1, 1);
  for (const [i, m] of moments.entries()) {
    const name = into.name(['quick', scene, size.width, size.height, openFloor(house, m), wide(m.camera)]);
    names.push(name);
    if (!todo.has(name) && !await into.has(name)) todo.set(name, i);
  }
  into.expect(todo.size, new Set(names).size - todo.size);
  if (!todo.size || signal?.aborted) return names;
  const server = serveEditor(() => new Map()), here = await realpath(dir);
  try {
    const browser = await launchChrome({ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
    let closing: Promise<void> | undefined;
    const close = () => (closing ??= closeChrome(browser));
    signal?.addEventListener('abort', close, { once: true });
    try {
      signal?.throwIfAborted();
      const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1, locale: 'en-US', serviceWorkers: 'block' });
      page.setDefaultTimeout(120_000);
      await page.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== server.url.origin) return route.abort();
        if (!url.pathname.startsWith('/models/')) return route.continue();
        const path = await realpath(resolve(here, decodeURIComponent(url.pathname.slice(8)))).catch(() => '');
        return path.startsWith(here + sep) && path.toLowerCase().endsWith('.glb') ? route.fulfill({ path }) : route.abort();
      });
      await page.goto(server.url + '?view=floor');
      await page.addStyleTag({ content: '#viewport {position:fixed;inset:0;z-index:100} #viewport > :not(canvas) {display:none!important}' });
      await page.evaluate((text) => {
        const { ed, vp } = (window as any).studio;
        vp.drawing = false; vp.gridOverride = false; vp.resize();
        ed.load(text, { name: 'film', label: 'film', handle: null, readFile: async (name: string) => { const r = await fetch('/models/' + encodeURIComponent(name)); if (!r.ok) throw Error('Missing model: ' + name); return new Uint8Array(await r.arrayBuffer()); } });
      }, text);
      await page.waitForFunction(() => { const { ed, vp } = (window as any).studio; return ed.error || (ed.ready && vp.framed); });
      const parts = await page.evaluate((srcs) => {
        const { ed, vp } = (window as any).studio, out: { extras: Record<string, unknown>; src: string }[] = [], found: unknown[] = [];
        if (ed.error) throw Error(ed.error);
        vp.setFilming({}); vp.renderer.setPixelRatio(1); vp.resize();
        vp.model.traverse((o: any) => { const x = o.userData; if (x?.role === 'door' && srcs.includes(x.src)) { found.push(o); out.push({ src: x.src, extras: { role: x.role, swing: x.swing, slide: x.slide } }); } });
        (window as any).filmDoors = found;
        return out;
      }, doors.map((d) => d.src));
      const by = new Map(doors.map((d) => [d.src, d])), moves: (Move | null)[] = parts.map((p) => moveOf(by.get(p.src)!, p.extras));
      await page.evaluate((moves) => {
        for (const [i, m] of moves.entries()) {
          const o = (window as any).filmDoors[i];
          if (!m) continue;
          if ('turn' in m) o.rotation.z += (m.turn * Math.PI) / 180;
          else if ('slide' in m) o.position.x += m.slide;
          else o.traverse((q: any) => q.layers.disableAll());
        }
      }, moves);
      const canvas = page.locator('#viewport canvas').first();
      for (const [name, i] of todo) {
        if (signal?.aborted) break;
        const m = moments[i]!, open = openFloor(house, m), k = house.floors.findIndex((f) => f.id === open), frame = open ? house.floors[k]!.frame : undefined;
        const own = (p: readonly number[]) => [...toOwn(frame, p), p[2]!] as [number, number, number];      // an open building is looked at in its own metres
        await page.evaluate(async ({ k, position: p, target: t, fov, grade }) => {
          const { vp } = (window as any).studio;
          if (k < 0) {
            if (!vp.site) { vp.siteZ = grade; vp.setSite(true); }
            // from outside the editor leaves out the upper half of inner walls and the rooms' own ceilings: here the camera also goes in
            for (const o of vp.objectsWhere((x: any) => x.upper || (x.role === 'ceiling' && x.finish))) o.visible = true;
          }
          else { if (vp.site) vp.setSite(false); if (vp.floor !== k) vp.changeFloor(k); if (!vp.wholeWalls) { vp.wholeWalls = true; vp.updateVisibility(); } }
          vp.controls.target.set(t[0], t[2], -t[1]); vp.persp.position.set(p[0], p[2], -p[1]);
          vp.persp.fov = fov; vp.persp.updateProjectionMatrix(); vp.controls.update(); vp.requestRender();
          await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
        }, { k, position: own(m.camera.position), target: own(m.camera.target), fov: m.camera.fov, grade: house.site.grade ?? 0 });
        await into.put(name, new Uint8Array(await canvas.screenshot({ type: 'png' })));
      }
    } catch (e) { if (!signal?.aborted) throw e; } finally { signal?.removeEventListener('abort', close); await close(); }
  } finally { server.stop(true); }
  return names;
}

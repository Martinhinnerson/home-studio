// home-studio cost --frame (#309): the built house in the dashboard viewer (src/viewer) in headless Chrome, software GL
// (SwiftShader), outside view at low quality, as a wall tablet starts. Reports the median and 90th percentile time
// between frames while the viewer redraws every frame, and what the renderer drew (renderer.info: calls, triangles).
// Software GL is far slower than a tablet's GPU: compare runs (before / after --profile) on one machine, not with a device.
// Chrome only through src/cli/chrome.ts, closed with closeChrome.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FrameStats } from './cost.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PAGE = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#222} #v{width:800px;height:600px}</style>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/":"/three/"}}</script>
<div id="v"></div><script type="module">import * as V from '/house-viewer.js'; window.V = V; window.ok = true;</script>`;

export interface FrameResult extends FrameStats { calls: number; triangles: number }

/** `shots`: a folder for a screenshot of each house (frame-N.png), to see that a --profile build looks the same. */
export async function measureFrames(houses: { glb: Uint8Array; twin: unknown }[], frames = 40, shots?: string, floor = 'outdoor'): Promise<FrameResult[]> {
  const bundle = await Bun.build({ entrypoints: [join(ROOT, 'src/viewer/index.ts')], format: 'esm', target: 'browser', external: ['three', 'three/*'] });
  if (!bundle.success) throw new Error('viewer build failed: ' + bundle.logs.join('\n'));
  const viewerJs = await bundle.outputs[0].text();
  const js = { headers: { 'content-type': 'text/javascript' } };
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch(req) {
      const p = decodeURIComponent(new URL(req.url).pathname);
      if (p === '/') return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
      if (p === '/house-viewer.js') return new Response(viewerJs, js);
      if (p.startsWith('/three/') && !p.includes('..')) return new Response(Bun.file(join(ROOT, 'node_modules', p)), js);
      const m = /^\/h\/(\d+)\/(house\.glb|twin\.json)$/.exec(p);
      const h = m && houses[Number(m[1])];
      if (h) return m![2] === 'house.glb' ? new Response(new Blob([h.glb as BlobPart])) : Response.json(h.twin);
      return new Response('not found', { status: 404 });
    },
  });
  const { launchChrome, closeChrome } = await import('./chrome.ts');
  const out: FrameResult[] = [];
  try {
    const browser = await launchChrome({ args: ['--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
    try {
      const page = await browser.newPage({ viewport: { width: 820, height: 620 } });
      page.setDefaultTimeout(180000);
      await page.goto(`http://127.0.0.1:${server.port}/`);
      await page.waitForFunction(() => (window as any).ok);
      for (let i = 0; i < houses.length; i++) {
        out.push(await page.evaluate(async ({ i, frames, floor }) => {
          const { V } = window as any;
          const el = document.getElementById('v')!;
          const v = V.mount(el, { model: { glbUrl: `/h/${i}/house.glb`, twinUrl: `/h/${i}/twin.json` }, quality: 'low', camera: { floor } });
          await v.ready;
          const raf = () => new Promise<number>((r) => requestAnimationFrame(r));
          for (let k = 0; k < 5; k++) { v.invalidate(); await raf(); }   // warm up: shaders compiled, shadows drawn
          const dt: number[] = [];
          let last = await raf();
          for (let k = 0; k < frames; k++) { v.invalidate(); const t = await raf(); dt.push(t - last); last = t; }
          const info = v.core._renderer.info.render;
          const res = { calls: info.calls, triangles: info.triangles };
          (window as any).lastV = v;
          dt.sort((a, b) => a - b);
          const q = (f: number) => Math.round(dt[Math.min(dt.length - 1, Math.floor(dt.length * f))] * 10) / 10;
          return { frames: dt.length, median: q(0.5), p90: q(0.9), ...res };
        }, { i, frames, floor }));
        if (shots) await page.locator('#v').screenshot({ path: join(shots, `frame-${i}.png`) });
        await page.evaluate(() => (window as any).lastV.dispose());
      }
    } finally { await closeChrome(browser); }
  } finally { server.stop(true); }
  return out;
}

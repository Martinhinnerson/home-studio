// The dashboard designer's server side (dashboard plan L9, src/app/designer.html). Development only.
//   GET /card/<house>/preview.html      the card's preview page (ha-home-studio preview/preview.html, made-up states)
//   GET /card/<house>/house.glb|twin.json   that house, built here from its house.yaml (once per server, per house)
//   GET /card/<house>/<file>            the card's own files (ha-home-studio custom_components/home_studio/frontend)
//   GET /designer/sample.json           the public Rounds fixture (test/fixtures/rounds/states.json): made-up states
// The card is found in HOME_STUDIO_FRONTEND, else a sibling or ~/Projects checkout of ha-home-studio (or its old folder name). Nothing is written.
import { exportReader } from '../io/project.ts';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, normalize, resolve, sep } from 'node:path';
import { loadHouse } from '../core/index.ts';
import { build, writeHouseGlb } from '../build.ts';

const ROOT = resolve(import.meta.dir, '../..');
const SAMPLE = join(ROOT, 'test/fixtures/rounds/states.json');

export function cardFrontend(): string | null {
  // the second is the old folder name ha-house3d, kept for older installations
  const tails = ['ha-home-studio', 'ha-house3d'].map((r) => r + '/custom_components/home_studio/frontend');
  const dirs = [process.env.HOME_STUDIO_FRONTEND, ...tails.flatMap((t) => [join(ROOT, '..', t), join(ROOT, '../../../..', t), join(homedir(), 'Projects', t)])];
  return dirs.find((d) => d && existsSync(join(d, 'home-studio-presets-core.js'))) ?? null;
}

const built = new Map<string, Promise<{ glb: Uint8Array; twin: string }>>();
function buildHouse(dir: string) {
  let p = built.get(dir);
  if (!p) {
    p = (async () => {
      const readFile = exportReader(join(dir, 'house.yaml'), async (f: string): Promise<Uint8Array> => {
        const file = Bun.file(f.startsWith('library:') ? join(ROOT, 'library', f.slice(8)) : join(dir, f));
        if (!(await file.exists())) throw new Error(`no file ${f}`);
        return new Uint8Array(await file.arrayBuffer());
      });
      const { house } = loadHouse(await Bun.file(join(dir, 'house.yaml')).text(), { dir, lenient: true });
      const r = await build(house, { readFile });
      return { glb: writeHouseGlb(r), twin: JSON.stringify(r.twin) };
    })();
    p.catch(() => built.delete(dir));
    built.set(dir, p);
  }
  return p;
}

const inside = (dir: string, rel: string): string | null => {
  let p: string;
  try { p = normalize(join(dir, decodeURIComponent(rel))); } catch { return null; }
  return p.startsWith(dir + sep) ? p : null;
};
const notFound = (why = 'not found') => new Response(why, { status: 404 });

export async function handleCard(req: Request, houses: Map<string, string>): Promise<Response> {
  const path = new URL(req.url).pathname;
  if (path === '/designer/sample.json') return new Response(Bun.file(SAMPLE));
  const m = /^\/card\/([^/]+)\/(.+)$/.exec(path);
  if (!m) return notFound();
  const front = cardFrontend();
  if (!front) return notFound('the card (ha-home-studio) was not found: set HOME_STUDIO_FRONTEND');
  const name = decodeURIComponent(m[1]!), file = m[2]!, dir = houses.get(name);
  if (!dir) return notFound('no house ' + name);
  if (file === 'preview.html') {
    const p = join(front, '../../../preview/preview.html');
    return existsSync(p) ? new Response(Bun.file(p), { headers: { 'content-type': 'text/html' } }) : notFound('no preview/preview.html');
  }
  if (file === 'house.glb' || file === 'twin.json') {
    try {
      const h = await buildHouse(dir);
      return file === 'house.glb' ? new Response(new Blob([h.glb as BlobPart]), { headers: { 'content-type': 'model/gltf-binary' } })
        : new Response(h.twin, { headers: { 'content-type': 'application/json' } });
    } catch (e) { return new Response(String(e), { status: 500 }); }
  }
  const p = inside(front, file);
  if (!p) return notFound();
  const f = Bun.file(p);
  return (await f.exists()) ? new Response(f) : notFound();
}

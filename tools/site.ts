// The online demo: `bun run build:site [folder]` (default out/site) writes the editor, the model library, the
// example houses and the project page (site/, as about/) as plain files. .github/workflows/pages.yml publishes it on GitHub Pages. It works in any subfolder.
// It can be installed as an app and works without a network after one visit (#632, docs/offline-site.md).
// The few answers the page asks a server for (src/app/server.ts) are files here: no tasks, no Home Assistant, no palettes.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build } from '../src/build.ts';
import { HouseDocument } from '../src/core/document.ts';
import { hashOf, type Listed, type SiteFiles } from '../src/app/sw-logic.ts';
import { LIB } from '../src/geom/furniture.ts';
import { pathOf } from '../src/geom/furniture-library.ts';
import { iconPng } from './site-icons.ts';
import { listExamples } from '../src/app/server.ts';
import { copyPdfjs } from '../src/app/pdfjs-server.ts';
import { nameFirstScripts } from '../src/app/first-scripts.ts';
import { packedRuntime, shareRuntime } from '../src/share/bundle.ts';
import { scriptHash } from '../src/share/files.ts';
import { PACKED_RUNTIME } from '../src/share/packed.ts';
import { viewPage } from '../src/share/view-page.ts';

const root = resolve(import.meta.dir, '..');

/** The way out: false publishes a sw.js that clears the kept files and removes itself, and pages that no longer ask for
 *  one. Never delete sw.js from the site instead: browsers then keep the old one. See docs/offline-site.md. */
export const OFFLINE = true;
/** The most that library models, their pictures and the PDF reader may take in the browser, together. */
export const LATER_LIMIT = 20 * 1048576;

export const MANIFEST = {
  name: 'Home Studio', short_name: 'Home Studio',
  description: 'Draw your house in 2D and 3D. It stays on this device.',
  // relative, so that a copy in any folder is its own app; without `id` the start address is the identity
  start_url: './', scope: './', display: 'standalone',
  theme_color: '#1d5c4b', background_color: '#efefe9',
  icons: [
    { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};

/** The model library's files kept from the first visit: what the example houses are drawn with, and what a plain
 *  `type: sofa` is drawn with (one of those missing could not be left out, as its item names no model). */
async function firstModels(examples: string[]): Promise<Set<string>> {
  const used = new Set<string>();
  for (const [pick] of Object.values(LIB)) for (const m of typeof pick === 'string' ? [pick] : [pick(0.9, 2), pick(1.6, 2)]) used.add(pathOf(m).glb.replace('library:', 'library/'));
  for (const n of examples) {
    const dir = join(root, 'examples', n), house = HouseDocument.parse(readFileSync(join(dir, 'house.yaml'), 'utf8')).house({ dir: '.' });
    await build(house, { lenient: true, readFile: async (p) => {
      if (!p.startsWith('library:')) return new Uint8Array(readFileSync(join(dir, p)));
      const path = 'library/' + p.slice('library:'.length);
      used.add(path);
      return new Uint8Array(readFileSync(join(root, path)));
    } });
  }
  return used;
}

/** Scripts of a tool few open, that only an import() asks for: kept when first used, as the library is. Furnish a room
 *  (#977): its planner and its card. The garden's year (#1014): it draws from the plant library, which is kept then too.
 *  And two that the published editor never asks for: the agent's chat (a server's) and Why did this change? (Home Assistant's panel). */
export const isLaterScript = (path: string, text: () => string): boolean => /^chunk-.*\.js$/.test(path) && /check:"furnish"|"fits-check"|library\/plants\/index\.json|\bas (?:mountAgentPanel|panelWhy)\b/.test(text());

/** Which files the service worker keeps from the first visit (`shell`) and which when first used (`later`). */
export async function siteFiles(out: string, first: ReadonlySet<string>): Promise<Pick<SiteFiles, 'shell' | 'later'>> {
  const shell: SiteFiles['shell'] = {}, later: SiteFiles['later'] = {};
  const paths = (readdirSync(out, { recursive: true, withFileTypes: true })).filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name).slice(out.length + 1).replaceAll('\\', '/')).sort();
  for (const p of paths) {
    if (p === 'sw.js' || p.startsWith('about/')) continue;      // the project page is an ordinary web page
    const bytes = new Uint8Array(readFileSync(join(out, p)));
    const listed: Listed = [await hashOf(bytes), bytes.length];
    // an example's README is for people reading the folder, never fetched by the editor (#1023)
    if ((/^(library|pdfjs)\//.test(p) && !first.has(p)) || /^examples\/[^/]+\/README\.md$/.test(p)
      || isLaterScript(p, () => new TextDecoder().decode(bytes))) later[p] = listed; else shell[p] = listed;
  }
  return { shell, later };
}

/** The view page needs only its own words in Swedish (its own and the shared page's, share-words.ts), not the editor's whole pack (half a megabyte of the first
 *  visit): lang/sv.ts is cut down to them when view.js is built. */
const viewSwedish: Bun.BunPlugin = {
  name: 'view-swedish',
  setup(b) {
    b.onResolve({ filter: /^#swedish$/ }, () => ({ path: join(root, 'src/app/lang/sv.ts') }));      // not the editor's, which is fetched later
    b.onLoad({ filter: /[\\/]lang[\\/]sv\.ts$/ }, async () => {
      const { words } = await import('../src/app/lang/sv.ts');
      const { VIEW_WORDS, VIEW_ERRORS } = await import('../src/app/view-words.ts');
      const { SHARE_WORDS, SHARE_LEFT_OUT } = await import('../src/app/share-words.ts');   // the shared house page inside it
      const keys = [...Object.values(VIEW_WORDS), ...Object.values(VIEW_ERRORS), ...SHARE_WORDS, ...SHARE_LEFT_OUT];
      const own = Object.fromEntries(keys.flatMap((k) => (words[k] ? [[k, words[k]]] : [])));
      return { contents: `export const words = ${JSON.stringify(own)};`, loader: 'ts' };
    });
  },
};

/** The house schema without its explanations: more than half of it, and only read by people and by editors of the file.
 *  Checking a house skips them (src/core/validate.ts). schema/house.schema.json itself keeps them. */
export const bareSchema = (text: string): string => JSON.stringify(JSON.parse(text, (k, v) => (k === 'description' && typeof v === 'string' ? undefined : v)));
/** The model library's list without what the editor never reads: the picture's place, whether the size was measured, and
 *  the licence when it is CC0, which the files panel says of a model without one. */
export const bareIndex = (text: string): string => JSON.stringify(JSON.parse(text, (k, v) => (k === 'thumb' || k === 'measured' || (k === 'licence' && v === 'CC0-1.0') ? undefined : v)));
/** The list of furniture pictures with what an address is made of (src/app/thumbs.ts): the file and the start of its hash. */
export const bareThumbs = (text: string): string => JSON.stringify({ thumbs: Object.fromEntries(Object.entries<{ file: string; hash: string }>(JSON.parse(text).thumbs).map(([id, { file, hash }]) => [id, { file, hash: hash.slice(0, 8) }])) });
const bareLists: Bun.BunPlugin = {
  name: 'bare-lists',
  setup(b) {
    b.onLoad({ filter: /[\\/]schema[\\/]house\.schema\.json$/ }, ({ path }) => ({ contents: bareSchema(readFileSync(path, 'utf8')), loader: 'json' }));
    b.onLoad({ filter: /[\\/]library[\\/]thumbs[\\/]index\.json$/ }, ({ path }) => ({ contents: bareThumbs(readFileSync(path, 'utf8')), loader: 'json' }));
    b.onLoad({ filter: /[\\/]library[\\/]models[\\/]index\.json$/ }, ({ path }) => ({ contents: bareIndex(readFileSync(path, 'utf8')), loader: 'json' }));
  },
};

async function script(entry: string, dir = 'src/app', plugins: Bun.BunPlugin[] = []): Promise<string> {
  const r = await Bun.build({ entrypoints: [join(root, dir, entry)], target: 'browser', minify: true, format: 'iife', plugins });
  if (!r.success) throw new Error(r.logs.map(String).join('\n'));
  return r.outputs[0]!.text();
}

/** The manifest and icons, and sw.js: the service worker, or with `offline` false the one that removes it. */
async function addApp(out: string, examples: string[], offline: boolean): Promise<void> {
  mkdirSync(join(out, 'icons'), { recursive: true });
  for (const [name, size, corner] of [['icon-192', 192, 8], ['icon-512', 512, 8], ['maskable-512', 512, 0], ['apple-180', 180, 0]] as const)
    writeFileSync(join(out, 'icons', `${name}.png`), iconPng(size, corner));
  writeFileSync(join(out, 'manifest.webmanifest'), JSON.stringify(MANIFEST));
  const page = join(out, 'index.html'), html = readFileSync(page, 'utf8');
  const head = (version: string) => {
    const add = `<link rel="manifest" href="./manifest.webmanifest"><link rel="apple-touch-icon" href="./icons/apple-180.png">`
      + `<meta name="theme-color" content="#fdfcf9" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#1b201d" media="(prefers-color-scheme: dark)">`
      + (offline ? `<meta name="home-studio-version" content="${version}"><script type="module" src="./pwa.js"></script>` : '');
    // the page's indentation and empty lines go: it has no <pre>, <textarea> or template string to keep them for (#1023)
    const with_ = html.replace(/\n\s+/g, '\n').replace('<script type="module"', (m) => add + m);      // pwa.js runs before the editor's own script
    if (!with_.includes(add)) throw new Error('index.html has no module script to put the app before');
    writeFileSync(page, with_);
  };
  if (!offline) {
    rmSync(join(out, 'pwa.js'), { force: true });
    head('');
    writeFileSync(join(out, 'sw.js'), await script('sw-remove.ts'));
    return;
  }
  const models = await firstModels(examples), worker = await script('sw.ts');
  // the version is what all of it adds up to: the same content is the same version, whenever it is built
  const { shell, later } = await siteFiles(out, models);
  const version = await hashOf(new TextEncoder().encode(JSON.stringify([shell, later, LATER_LIMIT, worker])));
  head(version);
  const bytes = new Uint8Array(readFileSync(page));
  shell['index.html'] = [await hashOf(bytes), bytes.length];
  const files: SiteFiles = { version, shell, later, limit: LATER_LIMIT };
  writeFileSync(join(out, 'sw.js'), `const HOME_STUDIO_SITE=${JSON.stringify(files)};\n${worker}`);
}

export async function buildSite(out: string, { offline = OFFLINE, change }: { offline?: boolean; /** tests: edits the files as a later deploy would */ change?: (out: string) => void } = {}): Promise<void> {
  mkdirSync(out, { recursive: true });
  const app = await Bun.build({
    entrypoints: [join(root, 'src/app/index.html'), join(root, 'src/app/build-worker.ts'), join(root, 'src/app/pwa.ts')],
    outdir: out, target: 'browser', minify: true, splitting: true,
    naming: { entry: '[name].[ext]' }, plugins: [bareLists],
  });
  if (!app.success) throw new Error(app.logs.map(String).join('\n'));
  nameFirstScripts(out);      // the editor's scripts and the Swedish texts are asked for together (#910)
  cpSync(join(root, 'library'), join(out, 'library'), { recursive: true, filter: (p) => !p.endsWith('.ts') });
  copyPdfjs(out);   // fetched only when a PDF is opened (#477)
  const examples = listExamples(join(root, 'examples'));
  for (const n of examples) cpSync(join(root, 'examples', n), join(out, 'examples', n), { recursive: true });
  // the project page (site/, plain files) at <out>/about/
  cpSync(join(root, 'site'), join(out, 'about'), { recursive: true });
  mkdirSync(join(out, 'api'), { recursive: true });
  const answer = (name: string, body: unknown) => writeFileSync(join(out, 'api', name), JSON.stringify(body));
  answer('examples', examples);
  answer('features', { tasks: false, ha: false });
  answer('palettes', { palettes: [], warnings: [], readOnly: true });
  // the shared read-only page's code (File > Share a view, #645), and view.html which opens a view from elsewhere
  writeFileSync(join(out, PACKED_RUNTIME), await packedRuntime());      // packed: the offline copy keeps it as it is (#989)
  writeFileSync(join(out, 'view.js'), await script('view.ts', 'src/share', [viewSwedish]));
  writeFileSync(join(out, 'view.html'), viewPage(scriptHash(await shareRuntime())));
  change?.(out);
  await addApp(out, examples, offline);
}

if (import.meta.main) {
  const out = resolve(process.argv[2] ?? join(root, 'out/site'));
  // Only ever clear the default folder; a named one must be new or empty.
  if (!process.argv[2]) rmSync(out, { recursive: true, force: true });
  else { mkdirSync(out, { recursive: true }); if (readdirSync(out).length) { console.error(`${out} is not empty`); process.exit(2); } }
  await buildSite(out);
  console.log(`site: ${out}`);
}

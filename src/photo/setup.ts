// `home-studio photo setup` (#823): fetches and prepares what photos are made with, once, into one folder outside the
// project. Only macOS on Apple silicon: the renderer needs its graphics chip. Nothing about the house is sent anywhere.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BLOODSHOT, DENOISER, GROUNDS, type GroundName, groundUrls, SKY, shapesUrl, treeTexture, treeUrl, TREES, type TreeName, type TreeSource } from './assets.ts';
import { thin, trim, type TriMesh } from './foliage.ts';
import { toLinear, toSrgb, writePng } from './image.ts';
import { readHdr, splitSky, writeHdr } from './sky.ts';
import { packTree, type Tree, type TreePart } from './tree-file.ts';
import { readPng } from '../io/png-read.ts';

export class PhotoError extends Error {}
const HERE = dirname(fileURLToPath(import.meta.url));
export const FILM = join(HERE, 'photo.blood');
/** Bump when the prepared files change. */
const PREPARED = 1;

export const photoDir = (): string => process.env.HOME_STUDIO_PHOTO ?? join(homedir(), '.cache', 'home-studio', 'photo');
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
export const assetDir = (dir = photoDir()): string => join(dir, `assets-${PREPARED}`);
/** The renderer's program: a new one is built when the film source or Bloodshot's version changes. */
export const rendererPath = async (dir = photoDir()): Promise<string> => join(dir, `renderer-${BLOODSHOT.version}-${sha(await readFile(FILM)).slice(0, 12)}`);

export const denoiserPath = (dir = photoDir()): string => join(dir, `denoiser-${DENOISER.version}`, 'lib', 'libOpenImageDenoise.dylib');

/** Why photos cannot be made on this computer, or null. */
export function unsupported(platform: string = process.platform, arch: string = process.arch): string | null {
  return platform === 'darwin' && arch === 'arm64' ? null : 'realistic photos need a Mac with Apple silicon; use `home-studio preview` here';
}
export const treesReady = (dir = photoDir()): TreeName[] => (Object.keys(TREES) as TreeName[]).filter((k) => existsSync(join(assetDir(dir), `${k}.tree`)));
/** Ground pictures that are not there yet, with their mean colour beside them; a setup from before #829 has the first four in sky.json. */
const groundsMissing = (dir: string): GroundName[] => (Object.keys(GROUNDS) as GroundName[]).filter((k) => !existsSync(join(assetDir(dir), `${k}.json`)) && !(!('px' in GROUNDS[k]) && existsSync(join(assetDir(dir), 'sky.json'))));
export async function ready(dir = photoDir()): Promise<boolean> {
  return existsSync(await rendererPath(dir)) && existsSync(denoiserPath(dir)) && existsSync(join(assetDir(dir), 'sky.json')) && !groundsMissing(dir).length && treesReady(dir).length === Object.keys(TREES).length;
}

/** What setup will fetch, in megabytes: what is not there yet. */
export async function downloadSize(dir = photoDir()): Promise<number> {
  const at = assetDir(dir), renderer = existsSync(await rendererPath(dir)), have = treesReady(dir);
  const bytes = (renderer ? 0 : 90e6 + (existsSync(join(dir, `bloodshot-${BLOODSHOT.version}`)) ? 0 : BLOODSHOT.bytes)) + (existsSync(denoiserPath(dir)) ? 0 : DENOISER.bytes) + (existsSync(join(at, 'sky.json')) ? 0 : SKY.bytes)
    + groundsMissing(dir).reduce((n, k) => n + ('px' in GROUNDS[k] ? 8e6 : 3e6), 0) + (Object.keys(TREES) as TreeName[]).reduce((n, k) => n + (have.includes(k) ? 0 : TREES[k].bytes + 6e6), 0);
  return Math.max(1, Math.round(bytes / 1e6));
}

/** What to say when `ready` is false: never set up, or set up for an earlier version whose renderer has to be built again. */
export async function notReady(dir = photoDir()): Promise<string> {
  return !existsSync(await rendererPath(dir)) && existsSync(denoiserPath(dir)) && existsSync(join(assetDir(dir), 'sky.json'))
    ? `the photo renderer has changed since it was built on this Mac: run \`home-studio photo setup --yes\` once (about ${await downloadSize(dir)} MB and a minute or two)`
    : 'photos are not set up on this Mac yet: run `home-studio photo setup`';
}

type Log = (s: string) => void;

async function fetchBytes(url: string, range?: [number, number], signal?: AbortSignal): Promise<Uint8Array> {
  for (let tries = 0; ; tries++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': 'asset-fetch/1.0', ...(range ? { range: `bytes=${range[0]}-${range[1]}` } : {}) }, signal });
      if (r.status !== (range ? 206 : 200)) throw new PhotoError(`${url}: the server answered ${r.status}`);
      const b = new Uint8Array(await r.arrayBuffer());
      if (range && b.length !== range[1] - range[0] + 1) throw new PhotoError(`${url}: the download was cut short`);
      return b;
    } catch (e) { if (tries >= 2 || signal?.aborted) throw e; await Bun.sleep(1000 * (tries + 1)); }
  }
}
function checked(b: Uint8Array, want: string, what: string): Uint8Array {
  const got = sha(b);
  if (got !== want) throw new PhotoError(`${what}: not the file expected (checksum ${got}); nothing was installed from it`);
  return b;
}

/** Runs a program without a shell; its output comes back, and the end of it when it fails. It gets a few plain settings
 *  and nothing else of the person's environment, which may hold keys. */
async function run(cmd: string[], cwd?: string, signal?: AbortSignal): Promise<string> {
  const p = Bun.spawn(cmd, { cwd, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', signal,
    env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: homedir(), TMPDIR: tmpdir(), LANG: 'en_US.UTF-8' } });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new PhotoError(`${cmd[0]!.split('/').pop()} failed: ${(err || out).trim().slice(-1200)}`);
  return out + err;
}

/** Any picture macOS can read, as sRGB pixels: by `sips`, through a PNG. */
async function pixels(b: Uint8Array): Promise<{ width: number; height: number; rgba: Uint8Array }> {
  const at = join(tmpdir(), `home-studio-photo-${crypto.randomUUID()}`);
  try {
    await writeFile(at, b);
    await run(['/usr/bin/sips', '-s', 'format', 'png', at, '--out', at + '.png']);
    return readPng(new Uint8Array(await readFile(at + '.png')));
  } finally { await rm(at, { force: true }); await rm(at + '.png', { force: true }); }
}

/** The picture with its light multiplied, and its mean colour in linear light afterwards. */
async function lighter(b: Uint8Array, by: number): Promise<{ png: Uint8Array; mean: number[] }> {
  const { width, height, rgba } = await pixels(b), rgb = new Uint8Array(width * height * 3), mean = [0, 0, 0];
  const table = Float32Array.from({ length: 256 }, (_, i) => Math.min(1, toLinear(i / 255) * by)), code = Uint8Array.from(table, (v) => Math.round(toSrgb(v) * 255));
  for (let i = 0; i < width * height; i++) for (let c = 0; c < 3; c++) { const v = rgba[i * 4 + c]!; rgb[i * 3 + c] = code[v]!; mean[c] += table[v]!; }
  return { png: writePng(width, height, rgb), mean: mean.map((v) => v / (width * height)) };
}

/** One tree of a Poly Haven glTF: only its own parts of the (large) geometry file are fetched. */
async function fetchTree(t: TreeSource, signal?: AbortSignal): Promise<Tree> {
  const text = checked(await fetchBytes(treeUrl(t.at, `${t.at}_1k.gltf`), undefined, signal), t.gltf, `${t.at}.gltf`), g = JSON.parse(new TextDecoder().decode(text));
  const node = g.nodes.find((n: any) => n.name === t.node);
  if (!node) throw new PhotoError(`${t.at}: no ${t.node}`);
  const prims: any[] = g.meshes[node.mesh].primitives, bin = g.buffers[0].uri as string;
  const uvOf = (p: any) => `TEXCOORD_${g.materials[p.material].pbrMetallicRoughness.baseColorTexture.texCoord ?? 0}`;
  const wanted = [...new Set(prims.flatMap((p) => [p.attributes.POSITION, p.attributes.NORMAL, p.attributes[uvOf(p)], p.indices]))].map((i: number) => g.accessors[i].bufferView as number);
  const views = [...new Set(wanted)].sort((a, b) => a - b), got = new Map<number, Uint8Array>(), hash = createHash('sha256');
  const STEP = 16 << 20;
  for (const v of views) {
    const { byteOffset: from = 0, byteLength: n } = g.bufferViews[v], out = new Uint8Array(n), jobs: number[] = [];
    for (let k = 0; k < n; k += STEP) jobs.push(k);
    for (let j = 0; j < jobs.length; j += 4) await Promise.all(jobs.slice(j, j + 4).map(async (k) => out.set(await fetchBytes(treeUrl(t.at, bin), [from + k, from + Math.min(k + STEP, n) - 1], signal), k)));
    hash.update(out); got.set(v, out);
  }
  const sum = hash.digest('hex');
  if (sum !== t.geometry) throw new PhotoError(`${t.at}: not the geometry expected (checksum ${sum}); nothing was installed from it`);
  const read = (i: number, size: number): Float32Array | Uint32Array => {
    const a = g.accessors[i], b = got.get(a.bufferView)!, at = b.byteOffset + (a.byteOffset ?? 0), n = a.count * size;
    const bytes = b.buffer.slice(at, at + n * (a.componentType === 5123 ? 2 : 4)) as ArrayBuffer;
    return a.componentType === 5126 ? new Float32Array(bytes) : a.componentType === 5123 ? Uint32Array.from(new Uint16Array(bytes)) : new Uint32Array(bytes);
  };
  const parts: TreePart[] = [], pictures = new Map<string, Promise<Uint8Array>>();
  const pinned = async (name: string, url: string) => checked(await fetchBytes(url, undefined, signal), t.pictures[name] ?? 'none', name);
  const picture = (i: number) => {
    const name = (g.images[g.textures[i].source].uri as string).replace(/^textures\//, '');
    let p = pictures.get(name);
    if (!p) pictures.set(name, p = pinned(name, treeTexture(t.at, name)));
    return p;
  };
  for (const p of prims) {
    const m = g.materials[p.material], c = m.pbrMetallicRoughness.baseColorTexture, move = c.extensions?.KHR_texture_transform, leaf = (m.name as string).endsWith(t.loose);
    let mesh: TriMesh = { pos: read(p.attributes.POSITION, 3) as Float32Array, nrm: read(p.attributes.NORMAL, 3) as Float32Array, uv: read(p.attributes[uvOf(p)], 2) as Float32Array, idx: read(p.indices, 1) as Uint32Array };
    if (move) mesh.uv = mesh.uv.map((v, i) => v * (move.scale?.[i % 2] ?? 1) + (move.offset?.[i % 2] ?? 0));
    if (leaf) mesh = thin(trim(mesh, readPng(await pinned(t.shapes, shapesUrl(t.at, t.shapes)))), t);
    const color = await lighter(await picture(c.index), leaf ? t.leaf : t.bark);
    parts.push({ ...mesh, leaf, color: color.png, normal: await picture(m.normalTexture.index) });
  }
  return { parts };
}

async function prepareAssets(dir: string, log: Log, signal?: AbortSignal) {
  const to = assetDir(dir);
  await mkdir(to, { recursive: true });
  const missing = groundsMissing(dir);
  // written beside its place and then moved, so a file that is there is whole
  const put = async (name: string, b: Uint8Array | string) => { const at = join(to, name); await writeFile(at + '.part', b); await rename(at + '.part', at); };
  if (!existsSync(join(to, 'sky.json'))) {
    log('sky');
    const s = splitSky(readHdr(checked(await fetchBytes(SKY.url, undefined, signal), SKY.sha256, 'the sky')));
    await put('dome.hdr', writeHdr(s.dome));
    await put('sky.json', JSON.stringify({ sunTurn: s.sunTurn, beam: s.beam, sunHeight: s.sunHeight }));
  }
  if (missing.length) log('ground');
  for (const name of missing) {
    const g = GROUNDS[name], [c, n] = await Promise.all(groundUrls(g.at, 'px' in g ? g.px : undefined).map(async (u, i) => checked(await fetchBytes(u, undefined, signal), g.sha256[i]!, `${g.at} picture`)));
    await put(`${name}.jpg`, c!); await put(`${name}-normal.jpg`, n!);
    await put(`${name}.json`, JSON.stringify({ mean: (await lighter(c!, 1)).mean }));
  }
  for (const [name, t] of Object.entries(TREES)) {
    if (existsSync(join(to, `${name}.tree`))) continue;
    log(`${name} (${Math.round(t.bytes / 1e6)} MB)`);
    await put(`${name}.tree`, packTree(await fetchTree(t, signal)));
  }
}

/** Fetches a .tar.gz and puts what its one folder holds at `to`, whole or not at all. */
async function unpack(dir: string, from: { url: string; sha256: string }, to: string, signal?: AbortSignal) {
  const work = await mkdtemp(join(dir, 'work-')), tar = join(work, 'download.tar.gz'), out = join(work, 'out');
  try {
    await writeFile(tar, checked(await fetchBytes(from.url, undefined, signal), from.sha256, from.url.split('/').pop()!));
    await mkdir(out); await run(['/usr/bin/tar', '-xzf', tar, '-C', out, '--strip-components', '1']);
    await rename(out, to);
  } finally { await rm(work, { recursive: true, force: true }); }
}

async function buildRenderer(dir: string, log: Log, signal?: AbortSignal) {
  const out = await rendererPath(dir), src = join(dir, `bloodshot-${BLOODSHOT.version}`);
  if (existsSync(out)) return;
  try { await run(['/usr/bin/xcrun', '--find', 'clang']); } catch { throw new PhotoError('Apple\'s command line tools are needed once: run `xcode-select --install`, then setup again'); }
  if (!existsSync(join(src, 'scripts', 'bloodshot'))) { log(`Bloodshot ${BLOODSHOT.version}`); await unpack(dir, BLOODSHOT, src, signal); }
  const script = join(src, 'scripts', 'bloodshot');
  log('its compiler (checked by its own checksums)');
  await run([script, 'setup'], src, signal);
  log('building the renderer (about a minute)');
  await copyFile(FILM, join(src, 'src/examples/flagship/home_studio_photo.blood'));
  await run([script, 'build', 'home_studio_photo'], src, signal);
  await copyFile(join(src, 'target/home_studio_photo'), out + '.part');
  await chmod(out + '.part', 0o755);
  await rename(out + '.part', out);
}

export async function setup(log: Log = () => {}, dir = photoDir(), signal?: AbortSignal): Promise<void> {
  const why = unsupported();
  if (why) throw new PhotoError(why);
  await mkdir(dir, { recursive: true });
  await prepareAssets(dir, log, signal);
  if (!existsSync(denoiserPath(dir))) { log(`Open Image Denoise ${DENOISER.version}`); await unpack(dir, DENOISER, join(dir, `denoiser-${DENOISER.version}`), signal); }
  await buildRenderer(dir, log, signal);
}

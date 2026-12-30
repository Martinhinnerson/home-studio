// The home styles for the editor (#978): library/styles/editor/index.json, every style of library/styles with its picture,
// and one small picture per style, library/styles/editor/<id>.webp, of the made-up room tools/styles/room.yaml with the
// style put on it, drawn by home-studio's own renderer (the iso preview in headless Chrome).
//   bun tools/styles/pictures.ts [--only id,id] [--force]   draw what changed (or the given ones), then write the index
//   bun tools/styles/pictures.ts --check                     exit 1 when the index does not match the styles
// A picture is drawn again only when the hash of its inputs (the style, the room, this script) changed.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { stageCommands } from '../../src/app/commands.ts';
import { HouseDocument } from '../../src/core/document.ts';
import { normalize } from '../../src/core/normalize.ts';
import { planStyle } from '../../src/core/style-apply.ts';
import { libraryModels } from '../../src/cli/library.ts';
import { loadStyles, STYLES_DIR } from '../../src/cli/styles.ts';
import type { HomeStyle } from '../../src/core/home-style.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
export const EDITOR_DIR = join(STYLES_DIR, 'editor');
export const INDEX = join(EDITOR_DIR, 'index.json');
const ROOM = join(HERE, 'room.yaml');
/** The picture's size: small, a card's width on a phone at twice its pixels. */
export const PICTURE = { width: 320, height: 240, quality: 0.8 };

export interface StyleIndexEntry { style: unknown; picture: { file: string; hash: string; bytes: number } }
export interface StyleIndex { about: string; version: 1; styles: StyleIndexEntry[] }

const hex = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const styleText = (id: string) => readFileSync(join(STYLES_DIR, `${id}.json`), 'utf8');
/** What a picture is made from: the style's look (not its names and words), the room and this script. */
export const inputHash = (id: string) => {
  const { name: _n, names: _ns, description: _d, descriptions: _ds, household: _h, ...look } = JSON.parse(styleText(id));
  return hex(JSON.stringify(look) + readFileSync(ROOM, 'utf8') + readFileSync(fileURLToPath(import.meta.url), 'utf8'));
};

/** Where the picture is taken from: a corner of the room, looking at the window, the kitchen and the dining table. */
const CAMERA = ['--camera', '0.5,0.35,1.75', '--target', '3.6,3.3,0.9', '--fov', '62'];

/** The kitchen along the room's back wall, put together as the kitchen builder does (#939). */
const KITCHEN = [
  { op: 'kitchen.add', run: 'kitchen', unit: 'base_drawers', w: 0.6, floor: 'ground', start: [3.3, 3.9], rot: 180 },
  { op: 'kitchen.add', run: 'kitchen', unit: 'base_door', w: 0.8, sink: true },
  { op: 'kitchen.add', run: 'kitchen', unit: 'base_oven', w: 0.6, hob: true },
  { op: 'kitchen.add', run: 'kitchen', unit: 'tall_fridge', w: 0.6 },
  { op: 'kitchen.add', run: 'kitchen', unit: 'wall_door', w: 0.6 },
  { op: 'kitchen.add', run: 'kitchen', unit: 'wall_door', w: 0.8 },
  { op: 'kitchen.add', run: 'kitchen', unit: 'wall_hood', w: 0.6 },
];

/** The room with the style on it, as house text. */
export function styledRoom(style: HomeStyle): string {
  const room = stageCommands(readFileSync(ROOM, 'utf8'), KITCHEN as never, false).document.toString();
  const raw = HouseDocument.parse(room).raw();
  const roles = new Map(libraryModels().map((m) => [m.id, Object.keys(m.roles ?? {})]));
  const plan = planStyle(raw, normalize(raw), style, { modelRoles: roles });
  return plan.ops.length ? stageCommands(room, plan.ops as never, false, { maxOps: plan.ops.length }).document.toString() : room;
}

async function draw(styles: HomeStyle[]): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  if (!styles.length) return out;
  const { runPreview } = await import('../../src/cli/preview.ts');
  const { launchChrome, closeChrome } = await import('../../src/cli/chrome.ts');
  const dir = mkdtempSync(join(tmpdir(), 'hs-style-pictures-'));
  const pngs = new Map<string, string>();
  try {
    for (const s of styles) {
      const house = join(dir, `${s.id}.yaml`), png = join(dir, `${s.id}.png`);
      writeFileSync(house, styledRoom(s));
      await runPreview([house, '--out', png, '--width', String(PICTURE.width * 2), '--profile', 'studio', ...CAMERA], () => {});
      pngs.set(s.id, png);
      console.log(`drawn ${s.id}`);
    }
    // to webp, at half the size: Chrome writes it
    const browser = await launchChrome();
    try {
      const page = await browser.newPage();
      for (const [id, png] of pngs) {
        const b64 = readFileSync(png).toString('base64');
        const webp: string = await page.evaluate(async ({ b64, w, h, q }) => {
          const img = new Image();
          img.src = 'data:image/png;base64,' + b64;
          await img.decode();
          const c = document.createElement('canvas');
          c.width = w; c.height = h;
          const g = c.getContext('2d')!;
          g.imageSmoothingQuality = 'high';
          g.drawImage(img, 0, 0, w, h);
          const blob: Blob = await new Promise((res) => c.toBlob((x) => res(x!), 'image/webp', q));
          if (blob.type !== 'image/webp') throw Error('this Chrome cannot write webp');
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let s = ''; for (const x of bytes) s += String.fromCharCode(x);
          return btoa(s);
        }, { b64, w: PICTURE.width, h: PICTURE.height, q: PICTURE.quality });
        out.set(id, new Uint8Array(Buffer.from(webp, 'base64')));
      }
    } finally { await closeChrome(browser); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  return out;
}

export function readIndex(): StyleIndex | null {
  try { return JSON.parse(readFileSync(INDEX, 'utf8')); } catch { return null; }
}

/** The index as it should be for these styles and pictures; null pictures: as the index has them. */
export async function indexOf(styles: HomeStyle[], old: StyleIndex | null, drawn = new Map<string, Uint8Array>()): Promise<StyleIndex> {
  const entries: StyleIndexEntry[] = [];
  for (const s of styles) {
    const hash = await inputHash(s.id), bytes = drawn.get(s.id);
    const was = old?.styles.find((e) => (e.style as HomeStyle).id === s.id)?.picture;
    entries.push({ style: JSON.parse(styleText(s.id)), picture: bytes ? { file: `${s.id}.webp`, hash, bytes: bytes.length } : was ?? { file: `${s.id}.webp`, hash: '', bytes: 0 } });
  }
  return { about: 'The home styles for the editor, with a picture of each; written by `bun tools/styles/pictures.ts` (#978)', version: 1, styles: entries };
}

/** What is wrong with the index: a style missing, its text not the file's, a picture missing or out of date. */
export async function indexProblems(): Promise<string[]> {
  const styles = loadStyles(), index = readIndex(), out: string[] = [];
  if (!index) return ['library/styles/editor/index.json is missing'];
  const ids = index.styles.map((e) => (e.style as HomeStyle).id);
  if (JSON.stringify(ids) !== JSON.stringify(styles.map((s) => s.id))) out.push(`the index has ${ids.join(', ')}, the styles are ${styles.map((s) => s.id).join(', ')}`);
  for (const s of styles) {
    const e = index.styles.find((x) => (x.style as HomeStyle).id === s.id);
    if (!e) continue;
    if (JSON.stringify(e.style) !== JSON.stringify(JSON.parse(styleText(s.id)))) out.push(`${s.id}: the index's copy is not the file's`);
    if (!existsSync(join(EDITOR_DIR, e.picture.file))) out.push(`${s.id}: no picture`);
    else if (e.picture.hash !== await inputHash(s.id)) out.push(`${s.id}: the picture is out of date`);
  }
  return out;
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { only: { type: 'string' }, force: { type: 'boolean' }, check: { type: 'boolean' } } });
  if (values.check) {
    const p = await indexProblems();
    for (const x of p) console.log(x);
    if (p.length) { console.log('run: bun tools/styles/pictures.ts'); process.exit(1); }
    console.log('the styles index is up to date');
    process.exit(0);
  }
  const styles = loadStyles(), old = readIndex(), only = values.only?.split(',');
  const todo: HomeStyle[] = [];
  for (const s of styles) {
    const was = old?.styles.find((e) => (e.style as HomeStyle).id === s.id)?.picture;
    if (only ? only.includes(s.id) : values.force || !was || was.hash !== await inputHash(s.id) || !existsSync(join(EDITOR_DIR, was.file))) todo.push(s);
  }
  const drawn = await draw(todo);
  mkdirSync(EDITOR_DIR, { recursive: true });
  for (const [id, bytes] of drawn) writeFileSync(join(EDITOR_DIR, `${id}.webp`), bytes);
  writeFileSync(INDEX, JSON.stringify(await indexOf(styles, old, drawn), null, 1) + '\n');
  console.log(`${drawn.size} drawn, ${styles.length} styles in library/styles/editor/index.json`);
}

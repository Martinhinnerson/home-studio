// `preview --view plan --floor site --underlay` (#930): the placed reference picture (an aerial photo, a scanned site
// plan: a floor's `underlay`) under the site plan, so that outlines can be checked against it. The picture is drawn in
// full, where the editor's plan has it; what the plan fills is made see-through, and every outline is drawn over it in a
// colour that shows on a photo: the walls, dashed the roof's edge (which is what a photo from above shows), and the
// garden. The plan without the option is not touched: this works on the finished drawing.
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { baseFloor } from '../app/plan-site.ts';
import type { House, P2, Rect, Underlay } from '../core/spec.ts';
import { corners, isMapImage, NO_CROP } from '../core/underlay.ts';
import { houseShape } from '../geom/house-outline.ts';
import { imageSize } from '../io/asset-inventory.ts';
import { siteObjects } from './render-marks.ts';
import type { PlanResult } from './render-plan.ts';

const MOST_BYTES = 64 * 1024 * 1024, MOST_PIXELS = 64_000_000;
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const f3 = (n: number) => Number(n.toFixed(3));

const FILL = 0.12, BAND = 0.35;
/** A stroke at least this wide (metres) is a surface: a road, a hedge, a path. */
const WIDE = 0.2;
const SHAPES = /<(g|path|rect|circle|ellipse|polygon|polyline|line)((?:\s[^<>]*?)?)(\/?)>/g;

/** The drawing with its surfaces see-through; lines, texts and marks stay as they are. */
export function seeThrough(svg: string): string {
  return svg.replace(SHAPES, (_, name: string, attrs: string, end: string) => {
    const get = (k: string) => new RegExp(`\\s${k}="([^"]*)"`).exec(attrs)?.[1];
    const fade = (k: string, by: number) => { const was = get(k); attrs = (was === undefined ? attrs : attrs.replace(new RegExp(`\\s${k}="[^"]*"`), '')) + ` ${k}="${f3((was === undefined ? 1 : Number(was) || 0) * by)}"`; };
    const fill = get('fill'), stroke = get('stroke');
    if (fill && fill !== 'none') fade('fill-opacity', FILL);
    if (stroke && stroke !== 'none' && Number(get('stroke-width')) >= WIDE) fade('stroke-opacity', BAND);
    return `<${name}${attrs}${end}>`;
  });
}

export const COLOURS = { walls: '#ffe23d', roof: '#ff9d2e', garden: '#7df3ff' };
/** The outlines, about 1.5 pixels wide with a dark edge: they show on grass, roofs and water alike. */
function outlines(house: House, raw: unknown, r: PlanResult): string {
  const px = 1 / r.pxPerMetre, ring = (p: readonly (readonly number[])[]) => `M${p.map(([x, y]) => `${f3(x!)} ${f3(y!)}`).join('L')}Z`;
  const draw = (paths: string[], colour: string, dash = '') => !paths.length ? '' : ([[3.4, '#10151a', 0.75], [1.5, colour, 1]] as const).map(([w, c, o]) =>
    `<path d="${paths.join('')}" fill="none" stroke="${c}" stroke-opacity="${o}" stroke-width="${(w * px).toFixed(4)}" stroke-linejoin="round"${dash}/>`).join('');
  const garden = siteObjects(house, r.layers).flatMap((o) => o.shapes.flatMap((s) => {
    if ('poly' in s) return [ring(s.poly)];
    if ('rects' in s) return s.rects.map(([a, b, c, d]) => ring([[a, b], [c, b], [c, d], [a, d]]));
    const [x, y, rx, ry] = s.ellipse.map(f3) as [number, number, number, number];
    return [`M${f3(x - rx)} ${y}a${rx} ${ry} 0 1 0 ${f3(2 * rx)} 0a${rx} ${ry} 0 1 0 ${f3(-2 * rx)} 0Z`];
  }));
  const shape = r.layers.includes('rooms') || r.layers.includes('walls') ? houseShape(house, raw) : undefined;
  const walls: P2[][] = shape ? [...(shape.main ? [shape.main] : []), ...shape.others] : [];
  const eaves = shape?.variants.filter((v) => v.eaves && !v.simple) ?? [], roof = eaves.find((v) => !v.roofs.length) ?? eaves[0];
  return `<g class="plan-outlines" transform="scale(1 -1)">${draw(garden, COLOURS.garden)}${draw(roof ? [ring(roof.ring)] : [], COLOURS.roof, ` stroke-dasharray="${f3(7 * px)} ${f3(4 * px)}"`)}${draw(walls.map(ring), COLOURS.walls)}</g>`;
}

export interface Reference { floor: string; image: string; credit?: string; width: number; warnings?: string[] }

/** The floor whose picture lies under the site plan: the ground floor's, else the only one there is. */
function pictureOf(house: House): { floor: string; underlay: Underlay } {
  const own = house.floors.length ? baseFloor(house) : undefined;
  const all = house.floors.filter((f) => f.underlay), f = own?.underlay ? own : all.length === 1 ? all[0] : undefined;
  if (!f?.underlay) throw Error(all.length ? `--underlay: the ground floor has no reference picture, and ${all.map((x) => x.id).join(', ')} have one each` : '--underlay: the house has no reference picture (geo fetch-photo, or underlay.set in an edit)');
  if (isMapImage(f.underlay.image)) throw Error('--underlay: this picture is a map that is fetched each time and never kept. Use a picture in the house\'s folder (geo fetch-photo, or underlay.set)');
  return { floor: f.id, underlay: f.underlay };
}

/** The site plan `r` with the picture under it. `dir`: the house's folder; `png`: the plan becomes a PNG; `text`:
 *  whether the credit can be written (it is always returned). */
export async function overReference(r: PlanResult, house: House, raw: unknown, dir: string, o: { png: boolean; text: boolean }): Promise<{ plan: PlanResult; used: Reference }> {
  const { floor, underlay: u } = pictureOf(house), root = await realpath(dir);
  const path = await realpath(resolve(root, u.image)).catch(() => { throw Error(`--underlay: the picture ${u.image} is missing`); });
  if (!path.startsWith(root + sep)) throw Error(`--underlay: the picture ${u.image} lies outside the house's folder`);
  if ((await stat(path)).size > MOST_BYTES) throw Error(`--underlay: the picture ${u.image} is larger than ${MOST_BYTES / 1048576} MB`);
  const bytes = await readFile(path), size = imageSize(bytes), kind = extname(path).toLowerCase();
  if (!size || !size.width || !size.height) throw Error(`--underlay: ${u.image} is not a PNG, JPEG or WebP picture`);
  if (size.width * size.height > MOST_PIXELS) throw Error(`--underlay: the picture ${u.image} is ${size.width} x ${size.height} pixels: at most ${MOST_PIXELS / 1e6} million`);
  if (kind === '.webp' && o.png) throw Error('--underlay: a WebP picture can only be drawn in an .svg: --out FILE.svg, or keep the picture as PNG or JPEG');

  const aspect = size.height / size.width, w = u.width, h = w * aspect, [cl, ct, cr, cb] = u.crop ?? NO_CROP;
  const kept = `${f3(-w / 2 + cl * w)} ${f3(-h / 2 + ct * h)} ${f3((1 - cl - cr) * w)} ${f3((1 - ct - cb) * h)}`, [kx, ky, kw, kh] = kept.split(' ');
  const type = bytes[0] === 0x89 ? 'png' : bytes[0] === 0xff ? 'jpeg' : 'webp';
  const image = `<image x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" preserveAspectRatio="none" href="data:image/${type};base64,${bytes.toString('base64')}"/>`;
  const placed = `<g transform="scale(1 -1)"><g class="plan-reference-picture" transform="translate(${u.at[0]} ${u.at[1]}) rotate(${u.rot}) scale(1 -1)"><svg x="${kx}" y="${ky}" width="${kw}" height="${kh}" viewBox="${kept}" preserveAspectRatio="none">${image}</svg></g></g>`;

  const [x0, y0, x1, y1]: Rect = r.extent, q = corners(u, aspect, u.crop), warnings: string[] = [];
  if (Math.max(...q.map((p) => p[0])) < x0 || Math.min(...q.map((p) => p[0])) > x1 || Math.max(...q.map((p) => p[1])) < y0 || Math.min(...q.map((p) => p[1])) > y1) warnings.push('the reference picture does not reach the part that is drawn');
  // the credit belongs to the picture: in the corner of what is drawn, whatever the crop
  const s = Math.min((y1 - y0) / 45, (x1 - x0) / Math.max(20, (u.credit?.length ?? 0) * 0.6));
  const credit = u.credit && o.text ? `<text x="${f3(x1 - s / 2)}" y="${f3(-y0 - s / 2)}" text-anchor="end" font-family="sans-serif" font-size="${f3(s)}" fill="#222" stroke="#fff" stroke-width="${f3(s / 5)}" paint-order="stroke">${esc(u.credit)}</text>` : '';
  // <svg><rect paper/>…plan…</svg>
  const body = /^(<svg [^>]*><rect [^>]*\/>)([\s\S]*)<\/svg>$/.exec(r.svg);
  if (!body) throw Error('--underlay: the plan could not be laid over the picture');
  return { plan: { ...r, svg: `${body[1]}${placed}${seeThrough(body[2]!)}${outlines(house, raw, r)}${credit}</svg>` },
    used: { floor, image: u.image, ...(u.credit ? { credit: u.credit } : {}), width: w, ...(warnings.length ? { warnings } : {}) } };
}

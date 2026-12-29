// A wall elevation (#235): one face of a wall seen from a side, with its openings, the things standing
// against it and their heights above the floor. Item boxes come from the same builder as the model, so
// no Chrome is needed.
import { lenText } from '../core/display-units.ts';
import type { Floor, House, Item, P2, Rect, Side, Wall } from '../core/spec.ts';
import { buildThing, type ThingContext } from '../geom/furniture.ts';
import { Materials } from '../geom/materials.ts';
import type { SceneNode } from '../geom/scene.ts';
import { openingLines } from '../geom/opening-lines.ts';
import { resolveOpening } from '../geom/openings.ts';
import type { ReadFile } from '../io/contracts.ts';
import { itemFootprint } from '../app/plan-items.ts';
import { badgeSvg, idColour, placeBadges, type Mark } from './marks.ts';
import { wallIds } from './render-marks.ts';
import { wallTop } from '../core/wall-top.ts';

export interface ElevationObject extends Mark {
  left: number; width: number;      // metres from the left end of the face as seen
  z0: number; z1: number;           // metres above the floor
  offset?: number;                  // openings: as the house file has it, from the wall's `from` point
  gap?: number;                     // items: metres from the face
  nominal?: boolean;                // items: its model could not be built, so its box is its size or 1 m
}
export interface ElevationResult {
  svg: string; width: number; height: number; pxPerMetre: number;
  wall: string; side: Side; floor: string;
  face: { length: number; height: number };
  objects: ElevationObject[];
  marks: Mark[];
  approximate: string[];
  /** the same frame with the wall face and everything on it one flat colour each on black, unsmoothed (--idmap) */
  idmap: { svg: string; background: string; colours: Record<string, { id: string; kind: string; n?: number }> };
}

const DIRS: Record<Side, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };
const REACH = .15;     // an item this near the face stands against the wall
const BADGE = 9.5;
const r3 = (n: number) => Math.round(n * 1000) / 1000 || 0;
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export function findWall(house: House, raw: any, id: string, floor?: string): { floor: Floor; wall: Wall; id: string } {
  const hits = house.floors.filter(f => !floor || f.id === floor).flatMap(f => f.walls.map(wall => ({ floor: f, wall, id: wallIds(raw, f.id, wall).id })))
    .filter(h => h.id === id || h.wall.src === id);
  if (hits.length !== 1) throw Error(`${hits.length ? 'More than one wall is' : 'No wall is'} '${id}'${floor ? ` on floor ${floor}` : ''}. Use a wall id from inspect --kind wall`);
  return hits[0];
}

/** The centre line and thickness of a wall. */
function axis(w: Wall): { a: P2; b: P2; t: number } {
  if (w.angle != null) {
    const c = Math.cos(w.angle * Math.PI / 180), s = Math.sin(w.angle * Math.PI / 180), [x, y] = w.origin!;
    return { a: [x, y], b: [x + c * w.length!, y + s * w.length!], t: w.thickness! };
  }
  const [x0, y0, x1, y1] = w.rect;
  return w.horiz ? { a: [x0, (y0 + y1) / 2], b: [x1, (y0 + y1) / 2], t: y1 - y0 } : { a: [(x0 + x1) / 2, y0], b: [(x0 + x1) / 2, y1], t: x1 - x0 };
}

/** The world vertices of a built thing. */
function vertices(nodes: SceneNode[], out: [number, number, number][] = [], at: [number, number, number, number] = [0, 0, 0, 0]) {
  for (const node of nodes) {
    const turn = at[3] * Math.PI / 180, c = Math.cos(turn), s = Math.sin(turn);
    const [lx, ly, lz] = node.loc ?? [0, 0, 0];
    const here: [number, number, number, number] = [at[0] + lx * c - ly * s, at[1] + lx * s + ly * c, at[2] + lz, at[3] + (node.rot ?? 0)];
    const q = here[3] * Math.PI / 180, qc = Math.cos(q), qs = Math.sin(q);
    for (const g of node.mesh?.groups.values() ?? []) for (let i = 0; i < g.pos.length; i += 3) {
      const [x, y, z] = [g.pos[i], g.pos[i + 1], g.pos[i + 2]];
      out.push([here[0] + x * qc - y * qs, here[1] + x * qs + y * qc, here[2] + z]);
    }
    if (node.children) vertices(node.children, out, here);
  }
  return out;
}

async function itemPoints(it: Item, ctx: ThingContext): Promise<{ points: [number, number, number][]; nominal?: boolean }> {
  try {
    const built = await buildThing(it, ctx);
    const points = vertices([...built.nodes, ...built.exterior ?? []]);
    if (points.length) return { points };
  } catch { /* a missing model or unknown type: its stated box stands in */ }
  const p = itemFootprint(it);
  if (!p) return { points: [] };
  const c = Math.cos(p.rot * Math.PI / 180), s = Math.sin(p.rot * Math.PI / 180);
  const z = Number(it.z ?? 0), h = Number(it.size?.[2] ?? it.h ?? 1);
  return { nominal: true, points: [-1, 1].flatMap(i => [-1, 1].flatMap(j => [z, z + h].map(height =>
    [p.x + i * p.w / 2 * c - j * p.d / 2 * s, p.y + i * p.w / 2 * s + j * p.d / 2 * c, height] as [number, number, number]))) };
}

export async function elevationPreview(house: House, raw: any, opt: { wall: string; side: Side; floor?: string; pixels?: number; readFile: ReadFile; family: string }): Promise<ElevationResult> {
  const { floor: f, wall: w, id } = findWall(house, raw, opt.wall, opt.floor);
  const { a, b, t } = axis(w);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]), dir: P2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  let normal: P2 = [-dir[1], dir[0]];
  const toward = normal[0] * DIRS[opt.side][0] + normal[1] * DIRS[opt.side][1];
  if (Math.abs(toward) < .3) {
    const sides = (Object.keys(DIRS) as Side[]).filter(s => Math.abs(normal[0] * DIRS[s][0] + normal[1] * DIRS[s][1]) >= .3);
    throw Error(`Wall ${id} has no ${opt.side} side: choose --side ${sides.join(' or ')}`);
  }
  if (toward < 0) normal = [-normal[0], -normal[1]];
  const right: P2 = [-normal[1], normal[0]];                       // the viewer's right, facing the wall
  const along = (x: number, y: number) => (x - a[0]) * right[0] + (y - a[1]) * right[1];
  const out = (x: number, y: number) => (x - a[0]) * normal[0] + (y - a[1]) * normal[1] - t / 2;
  const u0 = Math.min(along(...a), along(...b)), length = len;
  const sign = right[0] * dir[0] + right[1] * dir[1] > 0 ? 1 : -1;  // +1: `from` is at the left
  const height = wallTop(w, f);
  const approximate = new Set<string>();
  if (f.ceiling != null) approximate.add('drawn with a flat top: the sloped ceiling is not shown');
  else if (w.outer) approximate.add('drawn with a flat top: roof gables are not shown');

  // openings: their axis coordinate (x, y, or u on an angled wall) to metres from the left end
  const local = (c: number): number => w.angle != null ? along(a[0] + dir[0] * c, a[1] + dir[1] * c) - u0
    : along(w.horiz ? c : a[0], w.horiz ? a[1] : c) - u0;
  const ids = wallIds(raw, f.id, w).openings;
  const fileOpenings: any[] = raw?.floors?.find((x: any) => String(x.id) === f.id)?.walls?.[Number(/\[(\d+)\]$/.exec(w.src)![1])]?.openings ?? [];
  type Drawn = Omit<ElevationObject, 'n'> & { outline?: P2[]; lines?: [number, number, number, number][]; far: number };
  const drawn: Drawn[] = w.ops.map((op, i) => {
    const r = resolveOpening(op, f), p = local(r.a), q = local(r.b);
    const entry = fileOpenings.find((o, j) => (o?.id ?? `${id}.openings[${j}]`) === ids[i]?.id);
    return { id: ids[i]?.id ?? `${w.src}.openings[${i}]`, kind: op.kind, name: ids[i]?.name ?? op.kind,
      left: Math.min(p, q), width: r.width, z0: r.sill, z1: r.leaf ?? r.head, offset: Number(entry?.offset), far: -1,
      ...(op.outline ? { outline: op.outline.map(([c, z]) => [local(c), z] as P2) } : {}),
      ...((l) => (l ? { lines: [...l.glass, ...l.bars, ...(l.leaf ? [{ a: l.leaf[0], b: l.leaf[1], z0: 0, z1: r.leaf ?? r.head }] : []),
        ...l.joints.map((u) => ({ a: u, b: u, z0: 0, z1: r.leaf ?? r.head }))].map((q) => [Math.min(local(q.a), local(q.b)), q.z0, Math.abs(q.b - q.a), q.z1] as [number, number, number, number]) } : {}))(openingLines(op, r.sill, r.head, house.openingStyles)) };
  });

  const ctx: ThingContext = { house, floor: f, z: 0, zBase: 0, ground: false, mats: new Materials(house.materials, true), readFile: opt.readFile };
  for (const [kind, list] of [['item', f.furniture], ['device', f.devices]] as const) {
    for (const it of list) {
      const { points, nominal } = await itemPoints(it, ctx);
      if (!points.length) continue;
      const us = points.map(p => along(p[0], p[1]) - u0), ds = points.map(p => out(p[0], p[1])), zs = points.map(p => p[2]);
      const near = Math.min(...ds), far = Math.max(...ds), lo = Math.min(...us), hi = Math.max(...us), z1 = Math.max(...zs);
      // on this side of the wall (its middle), near the face, alongside it, and more than a floor covering
      if ((near + far) / 2 < -t / 2 || near > REACH || Math.min(hi, length) - Math.max(lo, 0) < .05 || z1 < .05) continue;
      drawn.push({ id: it.uid, kind, name: it.name ?? it.type, left: lo, width: hi - lo, z0: Math.min(...zs), z1,
        gap: Math.max(0, near), far, ...(nominal ? { nominal } : {}) });
    }
  }
  if (f.lamps.length) approximate.add('lamps are not drawn');
  if (drawn.some(d => d.nominal)) approximate.add('dashed boxes: the model could not be built, so its stated size stands in');
  drawn.sort((p, q) => p.left - q.left || p.z0 - q.z0 || (p.id < q.id ? -1 : 1));
  const objects = drawn.map(({ outline: _o, lines: _l, far: _f, ...o }, i): ElevationObject =>
    ({ ...o, n: i + 1, left: r3(o.left), width: r3(o.width), z0: r3(o.z0), z1: r3(o.z1), ...(o.gap === undefined ? {} : { gap: r3(o.gap) }) }));

  // --- drawing, in pixels ---
  const span = Math.max(length, ...objects.map(o => o.left + o.width)) - Math.min(0, ...objects.map(o => o.left));
  const from = Math.min(0, ...objects.map(o => o.left));
  const tall = Math.max(height, ...objects.map(o => o.z1));
  const budget = Math.max(40_000, opt.pixels ?? 400_000);
  const k = Math.min(Math.sqrt(budget * .6 / ((span + .8) * (tall + .5))), 260);
  const ml = 58, mt = 26, mb = 46;
  const width = Math.max(420, Math.ceil(ml + span * k + 20));
  const columns = width >= 640 ? 2 : 1, rows = Math.ceil(objects.length / columns);
  const drawingBottom = Math.ceil(mt + tall * k);
  const imageHeight = drawingBottom + mb + (rows ? rows * 17 + 8 : 0);
  const X = (u: number) => Number((ml + (u - from) * k).toFixed(1)), Y = (z: number) => Number((mt + (tall - z) * k).toFixed(1));
  const rect = (u: number, z0: number, wd: number, z1: number, attrs: string) =>
    `<rect x="${X(u)}" y="${Y(z1)}" width="${Number((wd * k).toFixed(1))}" height="${Number(((z1 - z0) * k).toFixed(1))}" ${attrs}/>`;
  const label = (x: number, y: number, s: string, attrs = '') =>
    `<text x="${x}" y="${y}" font-family="${esc(opt.family)}" font-size="12" fill="#1b1b1b" ${attrs}>${esc(s)}</text>`;
  let body = `<rect width="${width}" height="${imageHeight}" fill="#ffffff"/>` +
    rect(0, 0, length, height, 'fill="#e9e5dc" stroke="#2f343c" stroke-width="2"');
  // openings are holes in the wall; things stand in front, the farthest from the wall on top
  for (const o of drawn.filter(d => d.far < 0)) {
    const style = `fill="${o.kind === 'window' ? '#cfe3ee' : o.kind === 'door' ? '#d8c3a5' : '#ffffff'}" stroke="#2f343c" stroke-width="1.5"`;
    body += o.outline ? `<path d="M${o.outline.map(([u, z]) => `${X(u)} ${Y(z)}`).join('L')}Z" ${style}/>` : rect(o.left, o.z0, o.width, o.z1, style);
    for (const [u, z0, wd, z1] of o.lines ?? []) body += rect(u, z0, wd, z1, 'fill="none" stroke="#2f343c" stroke-width="0.8"');   // its panes, side lights and panels (#883)
  }
  for (const o of drawn.filter(d => d.far >= 0).sort((p, q) => p.far - q.far || (p.id < q.id ? -1 : 1))) {
    body += rect(o.left, o.z0, o.width, o.z1, `fill="#7fa58f" fill-opacity=".35" stroke="#3d5e4b" stroke-width="1.5"${o.nominal ? ' stroke-dasharray="5 3"' : ''}`);
  }
  body += `<path d="M${ml - 8} ${Y(0)}H${width - 8}" stroke="#2f343c" stroke-width="2.5"/>`;
  // heights: the floor, the top and every bottom and top edge, skipping ones too close to read
  const heights: number[] = [];
  for (const z of [0, r3(height), ...objects.flatMap(o => [o.z1, o.z0])]) if (z >= 0 && heights.every(h => Math.abs(h - z) * k >= 13)) heights.push(z);
  for (const z of heights) body += `<path d="M${ml - 8} ${Y(z)}H${ml - 2}" stroke="#2f343c"/>` + label(ml - 11, Y(z) + 4, z.toFixed(2), 'text-anchor="end"');
  body += `<path d="M${X(0)} ${drawingBottom + 12}H${X(length)}M${X(0)} ${drawingBottom + 7}v10M${X(length)} ${drawingBottom + 7}v10" stroke="#2f343c" fill="none"/>` +
    label((X(0) + X(length)) / 2, drawingBottom + 30, `${lenText(length, 2)} · seen from the ${{ n: 'north', s: 'south', e: 'east', w: 'west' }[opt.side]} · heights above the floor`, 'text-anchor="middle"');
  const targets = objects.map(o => ({ key: String(o.n), anchor: [X(o.left + o.width / 2), Y((o.z0 + o.z1) / 2)] as [number, number],
    box: [X(o.left), Y(o.z1), X(o.left + o.width), Y(o.z0)] as Rect }));
  const placed = placeBadges(targets, width, drawingBottom + 4, BADGE);
  for (const o of objects) {
    const p = placed.get(String(o.n));
    if (p) body += badgeSvg(o.n, p, targets[o.n - 1].anchor, BADGE, opt.family);
  }
  const colours: ElevationResult['idmap']['colours'] = {};
  const flat = (what: { id: string; kind: string }, n?: number) => {
    const colour = idColour(Object.keys(colours).length);
    colours[colour] = { id: what.id, kind: what.kind, ...(n === undefined ? {} : { n }) };
    return `fill="${colour}"`;
  };
  let flats = rect(0, 0, length, height, flat({ id, kind: 'wall' }));
  // drawn in the picture's order: openings, then the things, the farthest from the wall on top
  for (const d of [...drawn.filter(d => d.far < 0), ...drawn.filter(d => d.far >= 0).sort((p, q) => p.far - q.far || (p.id < q.id ? -1 : 1))]) {
    const style = flat(d, placed.get(String(drawn.indexOf(d) + 1)) ? drawn.indexOf(d) + 1 : undefined);
    flats += d.outline ? `<path d="M${d.outline.map(([u, z]) => `${X(u)} ${Y(z)}`).join('L')}Z" ${style}/>` : rect(d.left, d.z0, d.width, d.z1, style);
  }
  const idmap = { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${imageHeight}" viewBox="0 0 ${width} ${imageHeight}" shape-rendering="crispEdges">` +
    `<rect width="${width}" height="${imageHeight}" fill="#000000"/>${flats}</svg>`, background: '#000000', colours };
  objects.forEach((o, i) => {
    const name = o.name.length > 20 ? o.name.slice(0, 19) + '…' : o.name;
    body += label(12 + (i % columns) * (width / columns), drawingBottom + mb + 8 + Math.floor(i / columns) * 17,
      `${o.n}  ${name}  ${o.width.toFixed(2)} wide, z ${o.z0.toFixed(2)}–${o.z1.toFixed(2)}`);
  });
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${imageHeight}" viewBox="0 0 ${width} ${imageHeight}">${body}</svg>`,
    width, height: imageHeight, pxPerMetre: Number(k.toFixed(2)), wall: id, side: opt.side, floor: f.id,
    face: { length: r3(length), height: r3(height) }, objects,
    marks: objects.filter(o => placed.has(String(o.n))).map(({ n, id, kind, name }) => ({ n, id, kind, name })),
    approximate: [...approximate], idmap };
}

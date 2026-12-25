// What a plan preview shows as objects (#235): their ids as inspect gives them, their plan shapes, the
// number badges over a crop and the ID map. No Chrome.
import type { Floor, House, Item, P2, Rect, Wall } from '../core/spec.ts';
import { baseFloor, labelPoint } from '../app/plan-site.ts';
import { footprint as featureShapes, itemFootprint as outdoorFootprint, shapeOf } from '../geom/site-features.ts';
import { deviceSymbols, DEVICE_SYMBOL_RADIUS } from '../app/plan-devices.ts';
import { itemFootprint } from '../app/plan-items.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { wallFrame } from '../geom/openings.ts';
import { badgeSvg, idColour, placeBadges, type Mark, type Target, type Unlabelled } from './marks.ts';
import type { Layer, PlanResult } from './render-plan.ts';

export const MARK_KINDS = ['items', 'openings', 'stairs', 'sensors', 'walls', 'rooms', 'features'] as const;
export type MarkKind = typeof MARK_KINDS[number];
export const DEFAULT_MARK_KINDS: MarkKind[] = ['items', 'openings', 'stairs', 'sensors'];
export const SITE_MARK_KINDS: MarkKind[] = ['features', 'items'];   // --floor site
export const DEFAULT_MAX_MARKS = 40;
const BADGE = 9.5;   // px radius

type Shape = { poly: P2[] } | { ellipse: [number, number, number, number, number] } | { rects: Rect[] };
export interface PlanObject {
  id: string; kind: string; name: string; group: MarkKind; shapes: Shape[]; box: Rect; anchor: P2;
  spots?: boolean;    // separate pieces (a lamp's points, a fence's stretches): labelled at one of them, not at their middle
  wide?: boolean;     // an area (a room, a lawn): a badge on it hides nothing
}

const bounds = (pts: P2[]): Rect => [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])),
  Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
const corners = ([x0, y0, x1, y1]: Rect): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
function turned(x: number, y: number, pts: P2[], deg: number): P2[] {
  const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180);
  return pts.map(([u, v]) => [x + u * c - v * s, y + u * s + v * c]);
}
const shapePoints = (s: Shape): P2[] => {
  if ('poly' in s) return s.poly;
  if ('rects' in s) return s.rects.flatMap(corners);
  const [x, y, rx, ry, rot] = s.ellipse;
  const c = Math.cos(rot * Math.PI / 180), q = Math.sin(rot * Math.PI / 180);
  const dx = Math.hypot(rx * c, ry * q), dy = Math.hypot(rx * q, ry * c);
  return [[x - dx, y - dy], [x + dx, y + dy]];
};

/** A wall's piece from a to b on its own axis (the whole footprint without them), as a polygon. */
export function wallPiece(w: Wall, a?: number, b?: number): P2[] {
  const [x0, y0, x1, y1] = w.rect;
  if (w.angle != null) {
    const h = w.thickness! / 2, u = a ?? 0, v = b ?? w.length!;
    return turned(w.origin![0], w.origin![1], corners([u, -h, v, h]), w.angle);
  }
  return corners(w.horiz ? [a ?? x0, y0, b ?? x1, y1] : [x0, a ?? y0, x1, b ?? y1]);
}

/** The durable ids of a wall and its openings, as inspect names them. `raw` is the house file's data. */
export function wallIds(raw: any, floor: string, w: Wall): { id: string; openings: { id: string; src: string; name?: string }[] } {
  const index = Number(/\[(\d+)\]$/.exec(w.src)?.[1]);
  const entry = raw?.floors?.find((f: any) => String(f.id) === floor)?.walls?.[index];
  const own = entry && !Array.isArray(entry) && typeof entry.id === 'string' && entry.id ? entry.id as string : undefined;
  const list: any[] = entry && !Array.isArray(entry) && Array.isArray(entry.openings) ? entry.openings : [];
  const sign = wallFrame(w).sign;
  // the normalized openings are sorted along the axis: the file's are matched by their offsets
  const order = list.map((o, j) => [j, sign * Number(o?.offset)]).sort((p, q) => p[1] - q[1]);
  return { id: own ?? w.src, openings: order.map(([j]) => {
    const o = list[j];
    // src is the position the built scene's doors carry
    return { id: typeof o?.id === 'string' && o.id ? o.id : `${own ?? w.src}.openings[${j}]`, src: `${w.src}.openings[${j}]`, name: o?.name ?? o?.door?.name };
  }) };
}

/** Everything the plan draws that can be named, back to front. */
export function planObjects(f: Floor, raw: any, layers: Layer[]): PlanObject[] {
  const out: PlanObject[] = [];
  const has = (l: Layer) => layers.includes(l);
  const add = (group: MarkKind, kind: string, id: string, name: string, shapes: Shape[], anchor?: P2, spots?: boolean) => {
    if (!shapes.length) return;
    const box = bounds(shapes.flatMap(shapePoints));
    if (box.every(Number.isFinite)) out.push({ group, kind, id, name, shapes, box, anchor: anchor ?? [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], spots });
  };
  if (has('rooms')) for (const room of f.rooms) {
    const [x, y] = roomGeometry(room).label;
    add('rooms', 'room', room.key, room.name || room.key, room.points ? [{ poly: room.points }] : [{ rects: room.rects }], [x, y - .45]);
  }
  if (has('walls')) {
    for (const w of f.walls) add('walls', 'wall', wallIds(raw, f.id, w).id, '', [{ poly: wallPiece(w) }]);
    for (const w of f.walls) {
      const ids = wallIds(raw, f.id, w).openings;
      w.ops.forEach((op, i) => {
        const { id, name } = ids[i] ?? { id: `${w.src}.openings[${i}]`, name: undefined };
        add('openings', op.kind, id, name ?? op.kind, [{ poly: wallPiece(w, op.a, op.b) }]);
      });
    }
  }
  if (has('furniture')) for (const st of f.stairs) add('stairs', 'stair', st.src, st.shape ?? 'straight', [{ rects: [st.rect] }]);
  const symbols = has('devices') ? deviceSymbols(f) : [];
  const dot = ([x, y]: number[]): Shape => ({ ellipse: [x, y, DEVICE_SYMBOL_RADIUS, DEVICE_SYMBOL_RADIUS, 0] });
  // the order itemSvg draws in: by height, rugs first
  const sorted = (items: Item[]) => [...items].sort((a, b) => Number(a.z ?? 0) - Number(b.z ?? 0) || Number(b.type === 'rug') - Number(a.type === 'rug'));
  const items = (list: Item[], kind: string) => {
    for (const it of sorted(list)) {
      const p = itemFootprint(it), shapes: Shape[] = [];
      if (p) shapes.push(['cylinder', 'round_table', 'plant'].includes(it.type) ? { ellipse: [p.x, p.y, p.w / 2, p.d / 2, p.rot] }
        : { poly: turned(p.x, p.y, corners([-p.w / 2, -p.d / 2, p.w / 2, p.d / 2]), p.rot) });
      if (kind === 'device') for (const s of symbols) if (s.kind === 'device' && s.uid === it.uid) shapes.push(...s.points.map(dot));
      add('items', kind, it.uid, it.name ?? it.type, shapes);
    }
  };
  if (has('furniture')) items(f.furniture, 'item');
  if (has('devices')) {
    items(f.devices, 'device');
    for (const lamp of f.lamps) {
      const s = symbols.find(x => x.kind === 'lamp' && x.uid === lamp.uid);
      if (s) add('items', 'lamp', lamp.uid, String(lamp.name ?? lamp.entity ?? 'lamp'), s.points.map(dot), undefined, true);
    }
    for (const s of symbols) if (s.kind === 'motion' || s.kind === 'leak' || s.kind === 'power') {
      add('sensors', s.kind, s.src!, s.label ?? s.kind, s.points.map(dot), undefined, true);
    }
  }
  return out;
}

/** The part of an object inside the crop, or undefined when it is outside it. */
function clip(box: Rect, crop: Rect): Rect | undefined {
  const r: Rect = [Math.max(box[0], crop[0]), Math.max(box[1], crop[1]), Math.min(box[2], crop[2]), Math.min(box[3], crop[3])];
  const enough = (i: 0 | 1) => r[i + 2] - r[i] >= Math.min(.05, box[i + 2] - box[i]) - 1e-9;
  return r[0] <= r[2] && r[1] <= r[3] && enough(0) && enough(1) ? r : undefined;
}

/** Image pixels per metre and the mapping the SVG's viewBox does (xMidYMid meet). */
function frame(p: PlanResult) {
  const [x, y, u, v] = p.extent, w = u - x, h = v - y;
  const k = Math.min(p.width / w, p.height / h), ox = (p.width - w * k) / 2, oy = (p.height - h * k) / 2;
  return { k, ox, oy, px: (X: number, Y: number): [number, number] => [ox + (X - x) * k, oy + (v - Y) * k] };
}

/** The visible objects of the chosen groups, numbered in reading order (north to south, west to east).
 *  Numbers depend on the house and the crop only, never on the image's size. */
export function numbered(objects: PlanObject[], crop: Rect, groups: MarkKind[]) {
  const band = (y: number) => Math.round(y * 4);
  return objects.filter(o => groups.includes(o.group)).flatMap(o => {
    const box = o.spots ? o.shapes.map(s => bounds(shapePoints(s))).find(b => clip(b, crop)) : o.box;
    const seen = box && clip(box, crop);
    if (!seen) return [];
    const inside = !o.spots && o.anchor[0] >= crop[0] && o.anchor[0] <= crop[2] && o.anchor[1] >= crop[1] && o.anchor[1] <= crop[3];
    const anchor: P2 = inside ? o.anchor : [(seen[0] + seen[2]) / 2, (seen[1] + seen[3]) / 2];
    return [{ ...o, seen, anchor }];
  }).sort((a, b) => band(b.anchor[1]) - band(a.anchor[1]) || a.anchor[0] - b.anchor[0] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((o, i) => ({ ...o, n: i + 1 }));
}

export const PRIORITY: Record<MarkKind, number> = { items: 0, openings: 1, features: 1, stairs: 2, sensors: 2, walls: 3, rooms: 4 };

type MarkOptions = { kinds?: MarkKind[]; max?: number; family: string };
type Marked = { svg: string; marks: Mark[]; unlabelled?: Unlabelled };

/** The box of a printed name of `length` characters at a label point, so badges keep off it. */
const nameBox = ([x, y]: number[], length: number, size = .2): Rect => {
  const half = Math.max(length * size * .25, .27);
  return [x - half, y - size * 1.5, x + half, y + size * .85];
};

export function labelled(plan: PlanResult, objects: PlanObject[], names: Rect[], opt: Required<Pick<MarkOptions, 'kinds'>> & MarkOptions): Marked {
  const max = opt.max ?? DEFAULT_MAX_MARKS;
  const all = numbered(objects, plan.extent, opt.kinds);
  const chosen = [...all].sort((a, b) => PRIORITY[a.group] - PRIORITY[b.group] || a.n - b.n).slice(0, max);
  const { k, ox, oy, px } = frame(plan);
  const box = ([x0, y0, x1, y1]: Rect): Rect => [...px(x0, y1), ...px(x1, y0)];
  const targets: Target[] = chosen.map(o => ({ key: String(o.n), anchor: px(...o.anchor),
    box: o.wide ? [...px(...o.anchor), ...px(...o.anchor)] : box(o.seen) }));
  const placed = placeBadges(targets, plan.width, plan.height, BADGE, plan.layers.includes('labels') ? names.map(box) : []);
  const shown = chosen.filter(o => placed.has(String(o.n))).sort((a, b) => a.n - b.n);
  const overlay = shown.map(o => badgeSvg(o.n, placed.get(String(o.n))!, px(...o.anchor), BADGE, opt.family)).join('');
  const [x, , , v] = plan.extent, scale = Number((1 / k).toFixed(8));
  const svg = plan.svg.replace(/<\/svg>$/, () => `<g data-marks="1" transform="translate(${x - ox * scale} ${-v - oy * scale}) scale(${scale})">${overlay}</g></svg>`);
  const left = all.filter(o => !placed.has(String(o.n)));
  return { svg, marks: shown.map(({ n, id, kind, name }) => ({ n, id, kind, name })),
    ...(left.length ? { unlabelled: { count: left.length, ids: left.slice(0, 6).map(o => o.id),
      hint: `narrow with --focus <room or item> or --bounds=x0,y0,x1,y1, pick --mark-kinds (${MARK_KINDS.join(',')}), or raise --max-marks or --pixels` } } : {}) };
}

export function markPlan(plan: PlanResult, f: Floor, raw: any, opt: MarkOptions): Marked {
  const names = f.rooms.map(room => nameBox(roomGeometry(room).label, (room.name || room.key).length));
  return labelled(plan, planObjects(f, raw, plan.layers), names, { ...opt, kinds: opt.kinds ?? DEFAULT_MARK_KINDS });
}

/** What the site plan shows that can be named: the garden's features (ids as inspect gives them) and
 *  the outdoor things. The house's footprint is not one: its parts are marked on its floors' plans. */
/** `p` when the house does not cover it, else the first point of a grid over the outline that shows. */
function shows(p: P2, outline: P2[], [x0, y0, x1, y1]: Rect): P2 {
  const under = ([x, y]: P2) => x > x0 - .6 && x < x1 + .6 && y > y0 - .6 && y < y1 + .9;
  if (!under(p)) return p;
  const inside = ([x, y]: P2) => outline.reduce((odd, [ax, ay], i) => {
    const [bx, by] = outline[(i + 1) % outline.length];
    return (ay > y) !== (by > y) && x < ax + (y - ay) / (by - ay) * (bx - ax) ? !odd : odd;
  }, false);
  const [a, b, c, d] = bounds(outline);
  for (const j of [1, 7, 3, 5]) for (const i of [1, 7, 3, 5]) {
    const q: P2 = [a + (c - a) * i / 8, b + (d - b) * j / 8];
    if (inside(q) && !under(q)) return q;
  }
  return p;
}

export function siteObjects(house: House, layers: Layer[]): PlanObject[] {
  const out: PlanObject[] = [];
  const add = (o: Omit<PlanObject, 'box' | 'anchor'> & { anchor?: P2 }) => {
    if (!o.shapes.length) return;
    const box = bounds(o.shapes.flatMap(shapePoints));
    if (box.every(Number.isFinite)) out.push({ ...o, box, anchor: o.anchor ?? [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] });
  };
  for (const f of house.site.features ?? []) {
    // a thin line (a fence, a kerb) is at least 0.1 m across here, or the ID map would lose it
    const quads = featureShapes(f.shape === 'area' ? f : { ...f, width: Math.max(f.width ?? 0, .1) }) as P2[][];
    const area = f.shape === 'area';
    // an area under the house (a lawn all round it) is labelled where it shows, not on the house
    const [x, y] = area ? shows(labelPoint(f), shapeOf(f) as P2[], house.site.footprint) : shapeOf(f)[0];
    add({ group: 'features', kind: f.type, id: f.uid, name: f.name ?? f.type, shapes: quads.map(poly => ({ poly })),
      ...(area ? { anchor: [x, y - .45] as P2, wide: true } : { spots: true }) });
  }
  if (layers.includes('furniture')) for (const it of house.site.outdoor) {
    const at = it.at?.map(Number), circle = (c: number[], r: number): Shape => ({ ellipse: [c[0], c[1], r, r, 0] });
    let shapes: Shape[] = [], spots = false;
    if ((it.type === 'tree' || it.type === 'bush') && at) shapes = [circle(at, Number(it.r ?? (it.type === 'tree' ? 1.5 : .5)))];
    else if (it.type === 'stones' && Array.isArray(it.points)) { shapes = (it.points as number[][]).map(p => circle(p, .22)); spots = true; }
    else {
      const q = outdoorFootprint(it) ?? (at ? outdoorFootprint({ ...it, size: [Number(it.r ?? .5) * 2, Number(it.r ?? .5) * 2] }) : null);
      if (q) shapes = [{ poly: q as P2[] }];
    }
    add({ group: 'items', kind: it.type, id: it.uid, name: String(it.name ?? it.type), shapes, spots });
  }
  return out;
}

export function markSite(plan: PlanResult, house: House, opt: MarkOptions): Marked {
  const names: Rect[] = (house.site.features ?? []).filter(f => f.type !== 'kerb' && f.type !== 'edging')
    .map(f => nameBox(labelPoint(f), f.name.length, .3));
  for (const it of house.site.outdoor) if (it.at && it.name) names.push(nameBox(it.at.map(Number), String(it.name).length, .22));
  const [x0, y0, x1, y1] = house.site.footprint;
  names.push(nameBox([(x0 + x1) / 2, (y0 + y1) / 2], house.name.length, .4));
  return labelled(plan, siteObjects(house, plan.layers), names, { ...opt, kinds: opt.kinds ?? SITE_MARK_KINDS });
}

/** The same frame with every object one flat colour on black, unsmoothed, and the colour's lookup. */
export function idMap(plan: PlanResult, f: Floor, raw: any, marks: Mark[] = []) {
  return colourMap(plan, planObjects(f, raw, plan.layers), marks);
}
export function siteIdMap(plan: PlanResult, house: House, marks: Mark[] = []) {
  // the house is drawn over the garden: black, so no pixel of it is taken for the lawn under it
  const f = baseFloor(house), over: Shape[] = !(plan.layers.includes('rooms') || plan.layers.includes('walls')) ? []
    : [...f.rooms.map((r): Shape => r.points ? { poly: r.points } : { rects: r.rects }), ...f.walls.map((w): Shape => ({ poly: wallPiece(w) }))];
  return colourMap(plan, siteObjects(house, plan.layers), marks, over);
}

function colourMap(plan: PlanResult, objects: PlanObject[], marks: Mark[], over: Shape[] = []):
  { svg: string; background: string; colours: Record<string, { id: string; kind: string; n?: number }> } {
  const colours: Record<string, { id: string; kind: string; n?: number }> = {};
  const num = (v: number) => Number(v.toFixed(5));
  const rect = ([x, y, u, v]: Rect) => `M${num(x)} ${num(y)}H${num(u)}V${num(v)}H${num(x)}Z`;
  const draw = (s: Shape) => 'poly' in s ? `<path d="M${s.poly.map(p => p.map(num).join(' ')).join('L')}Z"/>`
    : 'rects' in s ? `<path d="${s.rects.map(rect).join('')}"/>`
    : `<ellipse cx="${num(s.ellipse[0])}" cy="${num(s.ellipse[1])}" rx="${num(s.ellipse[2])}" ry="${num(s.ellipse[3])}" transform="rotate(${s.ellipse[4]} ${num(s.ellipse[0])} ${num(s.ellipse[1])})"/>`;
  const body = objects.filter(o => (o.spots ? o.shapes.some(s => clip(bounds(shapePoints(s)), plan.extent)) : clip(o.box, plan.extent))).map((o, i) => {
    const colour = idColour(i), mark = marks.find(m => m.id === o.id && m.kind === o.kind);
    colours[colour] = { id: o.id, kind: o.kind, ...(mark ? { n: mark.n } : {}) };
    return `<g fill="${colour}">${o.shapes.map(draw).join('')}</g>`;
  }).join('');
  const [x, y, u, v] = plan.extent, w = u - x, h = v - y;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${-v} ${w} ${h}" width="${plan.width}" height="${plan.height}" shape-rendering="crispEdges">` +
    `<rect x="${x - w}" y="${-v - h}" width="${3 * w}" height="${3 * h}" fill="#000000"/><g transform="scale(1 -1)">${body}<g fill="#000000">${over.map(draw).join('')}</g></g></svg>`;
  return { svg, background: '#000000', colours };
}

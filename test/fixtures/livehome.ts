// A made-up Live Home 3D project for the importer's tests (#504): a small two-storey cabin with a cellar room, drawn at an
// angle on its plot. Written here piece by piece; nothing comes from a real project.
import { zipEntries } from '../../src/io/archive.ts';

type P2 = [number, number];
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
let guid = 0;
const id = () => `G-${++guid}`;
export const el = (tag: string, attrs: Record<string, string | number>, ...kids: string[]) =>
  `<${tag}${Object.entries(attrs).map(([k, v]) => ` ${k}="${esc(String(v))}"`).join('')}${kids.length ? `>${kids.join('')}</${tag}>` : '/>'}`;
export const place = (x: number, y: number, z = 0, deg = 0, scale?: string) => {
  const h = deg * Math.PI / 360;
  return el('place', { location: `${x},${y},${z}`, direction: `0,0,${Math.sin(h)},${Math.cos(h)}`, ...(scale ? { scale } : {}) });
};
export const contour = (p: P2[], close = true) => `0 ${p.map(([x, y], i) => `${i ? 'L' : 'M'} ${x},${y}`).join(' ')}${close ? ' Z' : ''}`;

export interface Hole { kind: 'Door' | 'Window' | 'none'; at: number; width: number; low: number; high: number; shape?: string; owner?: boolean }
/** A wall from a to b with its openings `at` metres from a, as the storey's products. */
export function wall(a: P2, b: P2, thickness: number | string, holes: Hole[] = [], extra: Record<string, string | number> = {}): string {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]), deg = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI, r = deg * Math.PI / 180;
  const made = holes.map((h) => {
    const g = id();
    return { g, xml: el('Opening', { class: 'Opening', GUID: g, materialContour: h.shape ?? contour([[-h.width / 2, 0], [h.width / 2, 0], [h.width / 2, h.high - h.low], [-h.width / 2, h.high - h.low]]) },
      place(a[0] + Math.cos(r) * (h.at + h.width / 2), a[1] + Math.sin(r) * (h.at + h.width / 2), h.low, deg),
      ...(h.kind === 'none' ? [] : [el('openingFillings', {}, el('item', { class: h.kind }))])), owned: h.owner !== false };
  });
  const refs = made.filter((m) => m.owned);
  return el('Wall', { class: 'Wall', GUID: id(), control0: '0,0', control1: `${L / 2},0`, control2: `${L},0`, thickness, ...extra }, place(a[0], a[1], 0, deg),
    el('openings', { count: refs.length, ...Object.fromEntries(refs.map((m, i) => [`_${i}`, m.g])) })) + made.map((m) => m.xml).join('');
}
export const room = (p: P2[], name = '') => el('RoomSlab', { class: 'RoomSlab', ...(name ? { customName: name } : {}), materialContour: contour(p) }, place(0, 0));
/** A roof over a rectangle: `sides` in the order of its edges from the south one, each [kind, pitch]. */
export function roof([x0, y0, x1, y1]: number[], sides: [number, number][], name = ''): string {
  const w = x1! - x0!, d = y1! - y0!, way = ['1,0,0', '0,1,0', '-1,0,0', '0,-1,0'];
  return el('Roof', { class: 'Roof', ...(name ? { customName: name } : {}), customContour: contour([[0, 0], [w, 0], [w, d], [0, d]]) }, place(x0!, y0!, 0),
    el('products', {}, ...sides.map(([kind, pitch], i) => el('RoofSide', { class: 'RoofSide', roofBaseLen: i % 2 ? d : w, roofBaseOri: way[i]! },
      el('roofAttributes', { count: 1, _0: `${kind},${kind ? 0 : 1 / Math.tan(pitch * Math.PI / 180)}` })))));
}
export const thing = (name: string, kind = 'Furniture') => el('Furniture', { class: kind, customName: name, sortHeight: 0.8 }, place(1, 1));
export const storey = (z: number, height: number | string, ...prods: string[]) => el('BuildingStorey', { class: 'BuildingStorey', storeyHeight: height }, place(0, 0, z), el('products', {}, ...prods));
export const project = (storeys: string[], o: { deg?: number; z?: number; at?: P2; site?: string[]; aux?: string[] } = {}) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<!-- made up -->\n` + el('root', { version: 1 }, el('Project', {}, el('Site', { class: 'Site' },
    el('products', {}, el('Building', { class: 'Building' }, place(...(o.at ?? [0, 0]), o.z ?? 0, o.deg ?? 0), el('products', {}, ...storeys)), ...(o.site ?? [])),
    el('auxiliaryProducts', {}, ...(o.aux ?? [])))));
/** The zip Live Home 3D would write: project.xml, with a picture and a model beside it. */
export const lhzd = (xml: string, others: [string, Uint8Array][] = [['preview.png', new Uint8Array(40)], ['models/chair.bin', new Uint8Array(400)]]) =>
  zipEntries([...others, ['project.xml', new TextEncoder().encode(xml)]]);

const box = (x0: number, y0: number, x1: number, y1: number): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
/** The cabin: 8 by 6 m, two rooms and a kitchen below, one room above, a gable roof with 0.4 m eaves. */
export function cabin(deg = 17): string {
  const outer = (win: Hole[], door: Hole[]) => [
    wall([0, 0], [8, 0.012], 0.3, win), wall([8, 0], [8, 6], 0.3), wall([8, 6], [0, 6], 0.3, door), wall([0, 6], [0, 0], 0.3)];
  const ground = storey(0, 2.5,
    ...outer([{ kind: 'Window', at: 1, width: 1.4, low: 0.8, high: 2.1 }, { kind: 'Window', at: 5.5, width: 1.2, low: 0, high: 2.1 }], [{ kind: 'Door', at: 2, width: 0.9, low: 0, high: 2.05 }]),
    wall([5, 0.15], [5, 5.85], 0.12, [{ kind: 'Door', at: 1, width: 0.8, low: 0, high: 2.05 }]),
    wall([5, 3], [8, 3], 0.12, [{ kind: 'none', at: 1, width: 1, low: 0, high: 2.1 }]),
    room(box(0.15, 0.15, 4.94, 5.85), 'Big & <b>bright</b> room'), room(box(5.06, 0.15, 7.85, 2.94), 'Kitchen'), room(box(5.06, 3.06, 7.85, 5.85)),
    room(box(2, -3, 6, -0.2), 'Sun deck'),
    thing('Pine table'), thing('Blue sofa'), thing('Straight stairs', 'Stairs'));
  const upper = storey(2.8, 2.4, ...outer([{ kind: 'Window', at: 3, width: 1.6, low: 0.9, high: 2.1 }], []), room(box(0.15, 0.15, 7.85, 5.85), 'Loft'),
    roof([-0.55, -0.55, 8.55, 6.55], [[0, 35], [1, 0], [0, 35], [1, 0]]));
  const cellar = storey(-2.4, 2.1, room(box(0.2, 0.2, 4, 5.8), 'Store'));
  const line = (p: P2[], z: number, closed: boolean) => el('IsoGeoPath', { class: 'IsoGeoPath', isoPath: contour(p, closed), isoPathClosed: closed ? 1 : 0 }, place(0, 0, z));
  return project([ground, upper, cellar], { deg, z: 0.4, at: [30, -12],
    site: [el('TerrainPathway', { class: 'TerrainPathway', pathwayPath: '0 M 25,-20 L 28,-22 C 29,-23 31,-23 32,-22', pathwayWidth: 1.2 }, place(0, 0)),
      el('Terrain', { class: 'Terrain' }, place(0, 0), el('representations', {}, el('rep', {}, el('items', {}, el('item', { shape2D: contour(box(44, -20, 50, -14)) })))), el('contourHeights', { count: 4, _0: 0, _1: 0.8, _2: 1.2, _3: 0.3 })),
      el('Terrain', { class: 'Terrain' }, place(0, 0), el('representations', {}, el('rep', {}, el('items', {}, el('item', { shape2D: contour(box(0, -40, 60, 20)) })))), el('contourHeights', { count: 4, _0: 0, _1: 0, _2: 0, _3: 0 })),
      el('Group', { class: 'Group', customName: 'Plants' }, place(0, 0), el('products', {}, thing('Birch'), thing('Birch')))],
    aux: [line([[20, 6], [40, 8]], 0.5, false)] });
}

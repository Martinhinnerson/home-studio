// The collision picture (#235): the plan with only what overlaps or blocks something highlighted and
// numbered. The findings are the inspection tour's (core/inspect), its ignore list included: no rules of
// its own here, only which of them are about one thing in another's way, and how to draw them.
import type { Floor, House, P2, Rect } from '../core/spec.ts';
import { houseIgnore, inspectHouse, type Finding } from '../core/inspect/index.ts';
import { floorScene } from '../geom/clearance.ts';
import { wallId } from '../geom/wall-graph.ts';
import { baseFloor } from '../app/plan-site.ts';
import { MARK_KINDS, labelled, numbered, planObjects, siteObjects, wallIds, wallPiece, type PlanObject } from './render-marks.ts';
import type { PlanResult } from './render-plan.ts';
import type { Collision, Mark, Unlabelled } from './marks.ts';

/** One pair per thing in the way. `floor` is a floor id or 'site'. */
export function collisionPairs(house: House, raw: unknown, floor: string): Omit<Collision, 'n'>[] {
  const walls = new Set(house.floors.flatMap(f => f.walls.flatMap(w => [w.src, wallId(w)])));
  const report = inspectHouse(house, { ignore: houseIgnore(raw), detail: true });
  const out = new Map<string, Omit<Collision, 'n'>>();
  for (const f of report.findings) {
    const kind = kindOf(f, walls);
    if (!kind || f.floor !== floor) continue;
    const [a, ...rest] = f.ids;
    // a walkway's size indoors is the width it needs, not a measure of anything in it
    const metres = (m: number) => (kind === 'walkway' && f.floor !== 'site' ? null : m);
    const others: [string | null, number][] = f.reaches ?? (rest.length ? rest.map((id): [string, number] => [id, f.size]) : [[null, f.size]]);
    for (const [b, size] of others) {
      const key = `${kind}|${a}|${b}`;
      if (!out.has(key)) out.set(key, { kind, a, b, metres: metres(size), severity: f.severity, reason: f.reason });
    }
  }
  return [...out.values()];
}

/** Which findings are one thing overlapping or blocking another; floating, slopes, windows and the like are not. */
function kindOf(f: Finding, walls: Set<string>): Collision['kind'] | undefined {
  if (f.detector === 'doors') return 'door-swing';
  if (f.detector === 'walkway') return 'walkway';
  if (f.detector === 'clipping') return f.ids.slice(1).some(id => walls.has(id)) || f.key.includes(':wall:') ? 'inside-wall' : 'overlap';
  if (f.detector === 'placement' && f.ids.length > 1) return 'inside-wall';   // through a wall
}

/** What a finding's id names on this plan: the object the marked preview would number, under the same id. */
function resolver(house: House, raw: any, floor: Floor | undefined): (id: string) => PlanObject | undefined {
  const by = new Map<string, PlanObject>();
  const put = (id: string, o: PlanObject) => { if (!by.has(id)) by.set(id, o); };
  const base = floor ?? baseFloor(house);
  const own = planObjects(base, raw, floor ? ['walls', 'furniture', 'devices'] : ['walls']);
  const site = siteObjects(house, ['furniture']);
  // the floor's own first (on the site: the garden's)
  for (const o of floor ? [...own, ...site] : [...site, ...own]) put(o.id, o);
  for (const w of base.walls) {
    const ids = wallIds(raw, base.id, w), wall = own.find(o => o.group === 'walls' && o.id === ids.id);
    if (wall) { put(w.src, wall); put(wallId(w), wall); }
    for (const o of ids.openings) {
      const found = own.find(x => x.group === 'openings' && x.id === o.id);
      if (found) put(o.src, found);
    }
  }
  const fixed = (id: string, kind: string, name: string, rects: Rect[] | undefined, poly?: P2[]) => {
    const pts: P2[] = poly ?? rects!.flatMap(([x0, y0, x1, y1]): P2[] => [[x0, y0], [x1, y1]]);
    const box: Rect = [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
    put(id, { id, kind, name, group: 'items', shapes: [poly ? { poly } : { rects: rects! }], box, anchor: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] });
  };
  if (floor) {
    for (const k of floor.blocks ?? []) fixed(k.src, 'block', k.name ?? 'block', undefined, k.points as P2[]);
    for (const w of floor.wells ?? []) fixed(w.src ?? '', w.kind ?? 'opening', w.kind ?? 'opening', w.rects);
  }
  return id => by.get(id);
}

const num = (v: number) => Number(v.toFixed(5));
const path = (pts: P2[]) => `M${pts.map(p => p.map(num).join(' ')).join('L')}Z`;
function shapeSvg(s: PlanObject['shapes'][number], attrs: string): string {
  if ('poly' in s) return `<path d="${path(s.poly)}" ${attrs}/>`;
  if ('rects' in s) return s.rects.map(([x0, y0, x1, y1]) => `<path d="${path([[x0, y0], [x1, y0], [x1, y1], [x0, y1]])}" ${attrs}/>`).join('');
  const [x, y, rx, ry, rot] = s.ellipse;
  return `<ellipse cx="${num(x)}" cy="${num(y)}" rx="${num(rx)}" ry="${num(ry)}" transform="rotate(${rot} ${num(x)} ${num(y)})" ${attrs}/>`;
}

/** The way through and the swing of every door a pair names. */
function doorZones(pairs: Omit<Collision, 'n'>[], floor: Floor | undefined): P2[][] {
  const doors = new Set(pairs.filter(p => p.kind === 'door-swing').flatMap(p => [p.a, p.b]));
  return floor ? floorScene(floor).doors.filter(z => doors.has(z.id)).flatMap(z => [z.swing, z.passage]).filter(z => z.length > 2) : [];
}

/** A crop wide enough for everything the picture highlights, when the plan's own frame cuts any of it (a
 *  planter outside the door it blocks); undefined when all of it is inside. */
export function collisionFrame(extent: Rect, house: House, raw: unknown, floor: Floor | undefined): Rect | undefined {
  const pairs = collisionPairs(house, raw, floor?.id ?? 'site'), find = resolver(house, raw, floor);
  const boxes = pairs.flatMap(p => [p.a, p.b]).flatMap(id => { const o = id === null ? undefined : find(id); return o ? [o.box] : []; });
  for (const z of doorZones(pairs, floor)) boxes.push([Math.min(...z.map(p => p[0])), Math.min(...z.map(p => p[1])), Math.max(...z.map(p => p[0])), Math.max(...z.map(p => p[1]))]);
  const out: Rect = [...extent];
  for (const [x0, y0, x1, y1] of boxes) {
    // room for the outline and a number badge
    if (x0 < extent[0]) out[0] = Math.min(out[0], x0 - .4);
    if (y0 < extent[1]) out[1] = Math.min(out[1], y0 - .4);
    if (x1 > extent[2]) out[2] = Math.max(out[2], x1 + .4);
    if (y1 > extent[3]) out[3] = Math.max(out[3], y1 + .4);
  }
  return out.some((v, i) => v !== extent[i]) ? out : undefined;
}

export interface CollisionPlan { svg: string; marks: Mark[]; unlabelled?: Unlabelled; collisions: Collision[] }

/** `floor` undefined: the site plan. */
export function markCollisions(plan: PlanResult, house: House, raw: any, floor: Floor | undefined, family: string): CollisionPlan {
  const pairs = collisionPairs(house, raw, floor?.id ?? 'site');
  const find = resolver(house, raw, floor);
  const involved = new Map<string, PlanObject>(), partner = new Map<PlanObject, P2>();
  for (const p of pairs) {
    const a = find(p.a), b = p.b === null ? undefined : find(p.b);
    for (const [o, other] of [[a, b], [b, a]] as const) {
      if (!o) continue;
      involved.set(`${o.kind}|${o.id}`, o);
      // a long wall is labelled beside what is in it, not at its middle
      if (o.group === 'walls' && other && !partner.has(o)) partner.set(o, other.anchor);
    }
  }
  const objects = [...involved.values()].map(o => {
    const near = partner.get(o);
    return near ? { ...o, anchor: [Math.max(o.box[0], Math.min(o.box[2], near[0])), Math.max(o.box[1], Math.min(o.box[3], near[1]))] as P2 } : o;
  });
  const n = new Map(numbered(objects, plan.extent, [...MARK_KINDS]).map(o => [`${o.kind}|${o.id}`, o.n]));
  const collisions = pairs.map((p): Collision => {
    const a = find(p.a), b = p.b === null ? undefined : find(p.b);
    // the ids inspect gives (a door's finding names its place in the wall)
    return { ...p, a: a?.id ?? p.a, b: b?.id ?? p.b, n: [a, ...(p.b === null ? [] : [b])].map(o => (o && n.get(`${o.kind}|${o.id}`)) ?? null) };
  });

  const zones = doorZones(pairs, floor);
  const [x, y, u, v] = plan.extent, w = u - x, h = v - y;
  const wash = `<rect x="${num(x - w)}" y="${num(-v - h)}" width="${num(3 * w)}" height="${num(3 * h)}" fill="#ffffff" fill-opacity=".55"/>`;
  const marked = zones.map(z => `<path d="${path(z)}" fill="#c92a2a" fill-opacity=".08" stroke="#c92a2a" stroke-width=".02" stroke-dasharray=".08 .05"/>`).join('') +
    objects.map(o => o.shapes.map(s => shapeSvg(s, 'fill="#e8590c" fill-opacity=".4" stroke="#a61e1e" stroke-width=".03"')).join('')).join('');
  const size = Math.min(w / 28, .3);
  const none = !pairs.length && plan.layers.includes('labels')
    ? `<text x="${num((x + u) / 2)}" y="${num(-v + size * 1.6)}" text-anchor="middle" font-family="${family.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}" font-size="${num(size)}" font-weight="bold" fill="#1b1b1b">No collisions found</text>` : '';
  const svg = plan.svg.replace(/<\/svg>$/, () => `<g data-collisions="1">${wash}<g transform="scale(1 -1)">${marked}</g>${none}</g></svg>`);
  const r = labelled({ ...plan, svg }, objects, [], { kinds: [...MARK_KINDS], max: Infinity, family });
  return { ...r, collisions };
}

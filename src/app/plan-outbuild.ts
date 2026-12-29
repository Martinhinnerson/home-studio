// The site plan's outbuildings (#122): each detached building's lowest floor (rooms, walls, doors and its
// name), the canopies (a roof on posts: its outline, ridge and posts) and the ramps (the drive, its
// retaining walls and an arrow down the slope with the gradient). SVG in house metres, no y flip.
import type { House, Ramp } from '../core/spec.ts';
import { buildings, rampSlope } from '../core/outbuild.ts';
import { Materials } from '../geom/materials.ts';
import { mitres } from '../geom/site-shape.ts';
import { rampOutline } from '../geom/outbuild.ts';
import { wallSvg } from './plan-walls.ts';
import { toSite, type SiteFrame } from '../core/frame.ts';
import { roofFloor } from '../geom/site.ts';

type P = [number, number];
const f3 = (n: number) => Number(n.toFixed(3));
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const d = (p: P[], closed = true) => 'M' + p.map(([x, y]) => `${f3(x)} ${f3(y)}`).join(' L') + (closed ? 'Z' : '');
const label = (x: number, y: number, text: string, size = 0.28) =>
  `<text transform="translate(${f3(x)} ${f3(y)}) scale(1 -1)" text-anchor="middle" font-family="sans-serif" font-size="${size}" stroke="white" stroke-width="${f3(size / 3)}" paint-order="stroke" fill="#3a3a3a">${esc(text)}</text>`;

/** A building's drawing in its own coordinates, put where it stands (#603). */
const placed = (f: SiteFrame | undefined, svg: string) => (f && svg ? `<g transform="translate(${f3(f.at[0])} ${f3(f.at[1])}) rotate(${f3(f.rot)})">${svg}</g>` : svg);

function colour(house: House, key: string, fallback: string): string {
  try { return esc(String(new Materials(house.materials).get(key).color)); } catch { return fallback; }
}

function rampSvg(house: House, r: Ramp, named = true): string {
  const out: string[] = [];
  const m = mitres(r.points, false), h = r.width / 2;
  const at = (u: number) => r.points.map((q, i) => [q[0] + m[i][0] * u, q[1] + m[i][1] * u] as P);
  out.push(`<path data-ramp="${esc(r.uid)}" data-uid="${esc(r.uid)}" d="${d(rampOutline(r))}" fill="#8d8a84"/>`);
  out.push(`<path d="${d([...at(-h), ...at(h).reverse()])}" fill="${colour(house, r.material, '#c9c7c2')}" stroke="#00000040" stroke-width=".03"/>`);
  // an arrow down the slope, along the centre line, and the gradient
  const [a, b] = [r.points[0], r.points[r.points.length - 1]];
  const n = r.points.length, e = r.points[n - 2], L = Math.hypot(b[0] - e[0], b[1] - e[1]) || 1, u: P = [(b[0] - e[0]) / L, (b[1] - e[1]) / L];
  const tip: P = [b[0] - u[0] * 0.4, b[1] - u[1] * 0.4], s = 0.25;
  const down = r.levels[n - 1] <= r.levels[0];
  const line = down ? r.points : [...r.points].reverse();
  out.push(`<path d="${d(line.map((p) => p as P), false)}" fill="none" stroke="#555" stroke-width=".04" stroke-dasharray=".25 .12"/>`);
  if (down) out.push(`<path d="M${f3(tip[0])} ${f3(tip[1])} L${f3(tip[0] - u[0] * s - u[1] * s)} ${f3(tip[1] - u[1] * s + u[0] * s)} L${f3(tip[0] - u[0] * s + u[1] * s)} ${f3(tip[1] - u[1] * s - u[0] * s)}Z" fill="#555"/>`);
  if (named) out.push(label((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 0.1, `${r.name} ${Math.round(rampSlope(r) * 10) / 10} %`, 0.24));
  return out.join('');
}

/** The markup. `withBuildings`: also the detached buildings (the site plan's house layer). `named`: with their names. */
export function outbuildSvg(house: House, withBuildings = true, named = true): string {
  const out: string[] = [];
  for (const r of house.site.ramps ?? []) out.push(rampSvg(house, r, named));
  if (withBuildings) {
    for (const [name, fs] of buildings(house.floors)) {
      const f = fs[0], own: string[] = [];
      for (const r of f.rooms) {
        const p = r.points ? d(r.points as P[]) : r.rects.map(([a, b, c, e]) => `M${a} ${b}H${c}V${e}H${a}Z`).join(' ');
        own.push(`<path data-room="${esc(r.key)}" data-building="${esc(name)}" d="${p}" fill="#fffdf8"/>`);
      }
      own.push(`<g data-building="${esc(name)}">${wallSvg(f)}</g>`);
      out.push(placed(f.frame, own.join('')));
      const ws = f.walls.map((w) => w.rect);
      if (named && ws.length) out.push(label(...toSite(f.frame, [(Math.min(...ws.map((q) => q[0])) + Math.max(...ws.map((q) => q[2]))) / 2, (Math.min(...ws.map((q) => q[1])) + Math.max(...ws.map((q) => q[3]))) / 2]), name, 0.32));
    }
  }
  for (const roof of house.site.roofs ?? []) {
    if (!roof.posts || !roof.rect) continue;
    const own: string[] = [];
    const [x0, y0, x1, y1] = roof.rect, o = roof.overhang, ag = new Set(roof.against ?? []);
    const q: [number, number, number, number] = [x0 - (ag.has('w') ? 0 : o), y0 - (ag.has('s') ? 0 : o), x1 + (ag.has('e') ? 0 : o), y1 + (ag.has('n') ? 0 : o)];
    own.push(`<path data-canopy="${esc(roof.name)}" d="M${q[0]} ${q[1]}H${q[2]}V${q[3]}H${q[0]}Z" fill="#6b6f73" fill-opacity=".18" stroke="#4a4e52" stroke-width=".04" stroke-dasharray=".2 .1"/>`);
    if (roof.type === 'gable' || roof.type === 'hip' || roof.type === 'gambrel' || roof.type === 'half-hip') {
      const axis = roof.ridge ?? (x1 - x0 >= y1 - y0 ? 'x' : 'y');
      own.push(axis === 'x' ? `<path d="M${q[0]} ${f3((y0 + y1) / 2)}H${q[2]}" stroke="#4a4e52" stroke-width=".03"/>` : `<path d="M${f3((x0 + x1) / 2)} ${q[1]}V${q[3]}" stroke="#4a4e52" stroke-width=".03"/>`);
    }
    const s = roof.posts.size;
    for (const [x, y] of roof.posts.at) own.push(`<rect x="${f3(x - s / 2)}" y="${f3(y - s / 2)}" width="${s}" height="${s}" fill="#2f3336"/>`);
    out.push(placed(roofFloor(roof, house)?.frame, own.join('')));
  }
  return out.join('');
}

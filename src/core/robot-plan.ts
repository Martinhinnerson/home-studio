// A robot's track as SVG marks on a plan (#949): the same signs as the 3D view (viewer/robots.ts). What is
// finished is a see-through tint as wide as the robot works, the latest stretch a solid line, the planned one dashed, no-go zones are red and hatched, the robot is a disc with an arrow the way it drives,
// the dock a house. Old data is grey and says its age. Pure: `project` gives a site point's place on the drawing in px.
import type { P2 } from './spec.ts';
import { latestPart, middleOf, SWATH, type RobotTrack } from './robot-track.ts';
import { robotTag } from './robot-words.ts';

type Tr = (text: string, vars?: Record<string, string | number>) => string;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const f = (n: number) => n.toFixed(1);

/** One run as path data; points closer than 1.5 px to the last one drawn are left out (not the ends). */
function run(points: readonly P2[], project: (p: P2) => P2, close = false): string {
  let d = '', last: P2 | null = null;
  points.forEach((q, i) => {
    const p = project(q);
    if (last && i < points.length - 1 && Math.abs(p[0] - last[0]) + Math.abs(p[1] - last[1]) < 1.5) return;
    d += `${last ? 'L' : 'M'}${f(p[0])} ${f(p[1])}`;
    last = p;
  });
  return points.length < 2 ? '' : d + (close ? 'Z' : '');
}

/** The tag: white on a dark pill, so that it reads over room names and lines. Its width is a guess from the letters. */
function tag(x: number, y: number, title: string, seen: string): string {
  const w = title.length * 7 + seen.length * 5.7 + 23;
  return `<g class="rb-tag"><rect x="${f(x - w / 2)}" y="${f(y - 11)}" width="${f(w)}" height="20" rx="10"/><text x="${f(x)}" y="${f(y + 3.5)}"><tspan>${esc(title)}</tspan><tspan class="rb-seen" dx="5">${esc(seen)}</tspan></text></g>`;
}

export function robotPlanMarkup(tracks: readonly RobotTrack[], project: (p: P2) => P2, now: number, tr: Tr): string {
  return tracks.map((t) => {
    const say = robotTag(t, now, tr), out: string[] = [];
    const path = (cls: string, d: string) => { if (d) out.push(`<path class="${cls}" d="${d}"/>`); };
    for (const a of t.areas) path(`rb-${a.kind}`, run(a.outline, project, true));
    const lines = (ls: readonly (readonly P2[])[]) => ls.map((l) => run(l, project)).join('');
    // px a metre is: the lines get thinner as one zooms out, so that narrow stripes stay stripes
    const [ox, oy] = project([0, 0]), [mx, my] = project([1, 0]), px = Math.hypot(mx - ox, my - oy), thin = Math.min(1, Math.max(0.35, px / 45));
    const line = (cls: string, d: string, width: number) => { if (d) out.push(`<path class="${cls}" d="${d}" style="stroke-width:${width.toFixed(2)}"/>`); };
    const planned = lines(t.route), mown = [...t.done, ...t.trail], latest = t.activity === 'docked' ? '' : lines(latestPart(t.trail.length ? t.trail : t.done));
    line('rb-mown', lines(mown), Math.max(1.5, SWATH[t.kind] * px));     // one path: where it crosses itself it is no darker
    line('rb-planned', planned, 1.6 * thin);
    line('rb-edge', latest, 5 * thin + 0.6); line('rb-driven', latest, 2.8 * thin + 0.4);
    if (t.dock) { const [x, y] = project(t.dock); out.push(`<g class="rb-dock" transform="translate(${f(x)} ${f(y)})"><circle r="9"/><path d="M-5.5 0L0 -5.5L5.5 0H3.6V4.5H-3.6V0Z"/></g>`); }
    if (t.base) { const [x, y] = project(t.base); out.push(`<g class="rb-base" transform="translate(${f(x)} ${f(y)})"><circle r="8"/><path d="M-1 5V-1L-3 -4L0 -6L3 -4L1 -1V5Z"/></g>`); }
    for (const a of t.areas) if (a.name && (a.kind === 'work' || a.kind === 'room') && a.outline.length > 2) { const [x, y] = project(middleOf(a.outline)); out.push(`<text class="rb-name" x="${f(x)}" y="${f(y)}">${esc(a.name)}</text>`); }
    if (t.position) {
      const p = t.position, at: P2 = [p.x, p.y], [x, y] = project(at);
      if (p.accuracy) { const [ex] = project([p.x + p.accuracy, p.y]), [, ny] = project([p.x, p.y + p.accuracy]), r = Math.max(Math.abs(ex - x), Math.abs(ny - y)); if (r > 14) out.push(`<circle class="rb-unsure" cx="${f(x)}" cy="${f(y)}" r="${f(r)}"/>`); }
      let turn = '';
      if (p.heading !== undefined) {
        const a = p.heading * Math.PI / 180, [hx, hy] = project([p.x + Math.cos(a), p.y + Math.sin(a)]);
        turn = `<path d="M0 -15L6 -7.5H-6Z" transform="rotate(${f(Math.atan2(hy - y, hx - x) * 180 / Math.PI + 90)})"/>`;
      }
      out.push(`<g class="rb-at" transform="translate(${f(x)} ${f(y)})">${turn}<circle r="8.5"/></g>`,
        tag(x, y - 24, say.title, say.seen));
    }
    return `<g class="rb${say.old ? ' rb-old' : ''}" data-robot="${esc(t.id)}">${out.join('')}</g>`;
  }).join('');
}

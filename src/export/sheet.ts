// The sheet around a measured section or wall elevation (A8, #221): choosing a standard scale that fits,
// the frame, the title block and the scale bar as drawing.ts draws them for plans, dimension chains with
// 45° ticks, and hatching as plain clipped lines (pdf.ts draws no SVG patterns). Sheet millimetres, y down.
// Pure.

import { DrawingFitError, SCALES, SHEETS, lengthText, scaleBarSpec, scaleLabel, scalesFor, checkPlace, textWidth, unitsText, type DrawingScale, type Orientation, type SheetSize, type Units } from './drawing.ts';
import { sheetWords, type SheetWords } from './sheet-words.ts';

export type Pt = [number, number];
export const FRAME = 10, PAD = 5, TB: [number, number] = [100, 30], STRIP = 30;
export const INK = '#1d2321', THIN = '#56605c', CUT_FILL = '#ffffff', EARTH = '#efe8dc';
/** Line weights, mm: what the cut passes through, what is seen beyond, dimension lines, hatching. */
export const LW = { cut: .5, seen: .2, dim: .18, ext: .13, hatch: .1, tick: .35 };

export const f2 = (n: number) => String(Math.round(n * 100) / 100);
export const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
export const slug = (x: string) => x.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
export const levelText = (z: number) => `${z >= 0 ? '+' : '-'}${Math.abs(z).toFixed(2)}`;

export class Ink {
  parts: string[] = [];
  private clips = 0;
  constructor(private prefix = 'c') {}
  push(s: string) { this.parts.push(s); }
  line(a: Pt, b: Pt, w = LW.dim, c = INK, extra = '') {
    this.parts.push(`<line x1="${f2(a[0])}" y1="${f2(a[1])}" x2="${f2(b[0])}" y2="${f2(b[1])}" stroke="${c}" stroke-width="${w}"${extra}/>`);
  }
  poly(pts: Pt[], o: { fill?: string; stroke?: string; w?: number; data?: string; dash?: string; closed?: boolean } = {}) {
    const tag = o.closed === false ? 'polyline' : 'polygon';
    this.parts.push(`<${tag} points="${pts.map((p) => `${f2(p[0])},${f2(p[1])}`).join(' ')}" fill="${o.fill ?? 'none'}" stroke="${o.stroke ?? 'none'}" ` +
      `stroke-width="${o.w ?? LW.seen}" stroke-linejoin="round"${o.dash ? ` stroke-dasharray="${o.dash}"` : ''}${o.data ? ' ' + o.data : ''}/>`);
  }
  text(at: Pt, s: string, size: number, o: { weight?: number; anchor?: string; rot?: number; fill?: string; halo?: boolean; data?: string } = {}) {
    const rot = o.rot ? ` transform="rotate(${f2(o.rot)} ${f2(at[0])} ${f2(at[1])})"` : '';
    const halo = o.halo ? ` stroke="#fff" stroke-width="${f2(size / 4)}" stroke-linejoin="round" paint-order="stroke"` : '';
    this.parts.push(`<text x="${f2(at[0])}" y="${f2(at[1])}" font-size="${f2(size)}"${o.weight ? ` font-weight="${o.weight}"` : ''} text-anchor="${o.anchor ?? 'middle'}" ` +
      `fill="${o.fill ?? INK}"${halo}${rot}${o.data ? ' ' + o.data : ''}>${esc(s)}</text>`);
  }
  /** Parallel lines at `angle` degrees, `gap` mm apart, clipped to the polygon. */
  hatch(pts: Pt[], gap = 1.2, angle = 45, color = THIN, w = LW.hatch) {
    if (pts.length < 3) return;
    const id = `${this.prefix}${++this.clips}`;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const a = angle * Math.PI / 180, d: Pt = [Math.cos(a), -Math.sin(a)], nrm: Pt = [-d[1], d[0]];
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, r = Math.hypot(x1 - x0, y1 - y0) / 2 + gap;
    let lines = '';
    for (let k = -Math.ceil(r / gap); k <= Math.ceil(r / gap); k++) {
      const ox = cx + nrm[0] * k * gap, oy = cy + nrm[1] * k * gap;
      lines += `<line x1="${f2(ox - d[0] * r)}" y1="${f2(oy - d[1] * r)}" x2="${f2(ox + d[0] * r)}" y2="${f2(oy + d[1] * r)}"/>`;
    }
    this.parts.push(`<clipPath id="${id}"><polygon points="${pts.map((p) => `${f2(p[0])},${f2(p[1])}`).join(' ')}"/></clipPath>` +
      `<g clip-path="url(#${id})" stroke="${color}" stroke-width="${w}">${lines}</g>`);
  }
  tick(p: Pt) { this.line([p[0] - .9, p[1] + .9], [p[0] + .9, p[1] - .9], LW.tick); }
  /** A dimension chain along x at sheet y `y`, through sheet x positions `xs` (metres between them as figures,
   *  `k` mm per metre); extension lines from `from` (sheet y) when given. */
  hChain(xs: number[], y: number, k: number, units: Units, o: { from?: number; key?: string; size?: number } = {}) {
    const s = [...new Set(xs.map((x) => Math.round(x * 100) / 100))].sort((p, q) => p - q);
    if (s.length < 2) return;
    const size = o.size ?? 2.1;
    this.push(`<g data-dim="${esc(o.key ?? 'chain')}">`);
    this.line([s[0], y], [s[s.length - 1], y], LW.dim);
    for (const x of s) {
      if (o.from !== undefined) this.line([x, o.from + (o.from < y ? 1.5 : -1.5)], [x, y + (o.from < y ? 1.5 : -1.5)], LW.ext, THIN);
      this.tick([x, y]);
    }
    for (let i = 1; i < s.length; i++) {
      const len = (s[i] - s[i - 1]) / k, label = lengthText(len, units), mid = (s[i] + s[i - 1]) / 2, w = textWidth(label, size);
      const room = s[i] - s[i - 1];
      this.text([mid, w + 1 <= room ? y - .8 : y + size + .9], label, size, { halo: true, data: `data-len="${Math.round(len * 1000)}"` });
    }
    this.push('</g>');
  }
  /** A dimension chain along z at sheet x `x`, through sheet y positions `ys`. */
  vChain(ys: number[], x: number, k: number, units: Units, o: { from?: number; key?: string; size?: number } = {}) {
    const s = [...new Set(ys.map((v) => Math.round(v * 100) / 100))].sort((p, q) => p - q);
    if (s.length < 2) return;
    const size = o.size ?? 2.1;
    this.push(`<g data-dim="${esc(o.key ?? 'heights')}">`);
    this.line([x, s[0]], [x, s[s.length - 1]], LW.dim);
    for (const y of s) {
      if (o.from !== undefined) this.line([o.from + (o.from < x ? 1.5 : -1.5), y], [x + (o.from < x ? 1.5 : -1.5), y], LW.ext, THIN);
      this.tick([x, y]);
    }
    for (let i = 1; i < s.length; i++) {
      const len = (s[i] - s[i - 1]) / k, label = lengthText(len, units), mid = (s[i] + s[i - 1]) / 2, w = textWidth(label, size);
      const room = s[i] - s[i - 1];
      const at: Pt = w + 1 <= room ? [x - .8, mid] : [x + size + .9, mid];
      this.text(at, label, size, { rot: -90, halo: true, data: `data-len="${Math.round(len * 1000)}"` });
    }
    this.push('</g>');
  }
}

export interface Reserve { n: number; e: number; s: number; w: number }
export interface Placement { scale: DrawingScale; orientation: Orientation; W: number; H: number; x0: number; y0: number; x1: number; y1: number; k: number }

function areaOf(sheet: SheetSize, o: Orientation) {
  const [a, b] = SHEETS[sheet], W = o === 'landscape' ? a : b, H = o === 'landscape' ? b : a;
  return { W, H, x0: FRAME + PAD, y0: FRAME + PAD, x1: W - FRAME - PAD, y1: H - FRAME - STRIP - PAD };
}

/** The scale and orientation for a drawing `w` x `h` metres with `r` mm around it: the given scale (an error
 *  naming the one that fits when it does not), else the most detailed standard scale that fits. */
export function place(w: number, h: number, r: Reserve, o: { sheet: SheetSize; scale?: number; orientation?: Orientation; units?: Units }, what: string): Placement {
  const SC = scalesFor(o.units, o.scale);
  const orients: Orientation[] = o.orientation ? [o.orientation] : ['landscape', 'portrait'];
  const fit = (s: number, or: Orientation) => { const a = areaOf(o.sheet, or), k = 1000 / s; return w * k + r.w + r.e <= a.x1 - a.x0 && h * k + r.n + r.s <= a.y1 - a.y0; };
  const first = (ss: DrawingScale[]) => { for (const s of ss) for (const or of orients) if (fit(s, or)) return { scale: s, orientation: or }; return null; };
  if (o.scale !== undefined && !SC.includes(o.scale as DrawingScale)) throw Error(`Scale 1:${o.scale}: use one of ${SC.map((s) => '1:' + s).join(', ')}`);
  const hit = o.scale ? first([o.scale as DrawingScale]) : first(SC);
  if (!hit) {
    const better = o.scale ? first(SC.filter((s) => s > o.scale!)) : null;
    throw new DrawingFitError(`${what} does not fit ${o.sheet}${o.scale ? ` at 1:${o.scale}` : ' at any standard scale'}` +
      (better ? `; 1:${better.scale} fits` : o.sheet === 'A4' ? '; try A3' : ''), o.scale ?? SC[SC.length - 1], better);
  }
  return { ...hit, ...areaOf(o.sheet, hit.orientation), k: 1000 / hit.scale };
}

/** A bare view (#230): a sheet exactly the drawing's size at `scale`, with `r` mm round it. */
export function placeBare(w: number, h: number, r: Reserve, scale: DrawingScale | undefined): Placement {
  const SC = scalesFor('ft-in', scale);   // an architects' scale is accepted wherever the caller got it
  if (!scale || !SC.includes(scale)) throw Error(`A bare view needs a scale: one of ${SCALES.map((s) => '1:' + s).join(', ')}`);
  const k = 1000 / scale, W = w * k + r.w + r.e, H = h * k + r.n + r.s;
  return { scale, orientation: 'landscape', W, H, x0: 0, y0: 0, x1: W, y1: H, k };
}

function dateText(d: Date | string | undefined): string {
  if (typeof d === 'string') return d;
  const t = d ?? new Date();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

/** A text on two lines: cut after a `·`, `/` or comma when that does not leave one line much the longer, else at the
 *  space that leaves the shortest longer half; null without a space. */
function twoLines(s: string): [string, string] | null {
  const cuts = [...s.matchAll(/ /g)].filter((m) => s[m.index + 1] !== '·').map((m) => [s.slice(0, m.index).replace(/ ·$/, ''), s.slice(m.index + 1).replace(/^· /, '')] as [string, string]);
  const long = (c: [string, string]) => Math.max(textWidth(c[0], 1), textWidth(c[1], 1)) + (/[·/,]$/.test(s.slice(0, s.length - c[1].length).trimEnd()) ? 0 : textWidth(s, .22));
  return cuts.length ? cuts.reduce((a, b) => (long(b) < long(a) ? b : a)) : null;
}

/** The frame, the title block and the scale bar, as on the plan sheets. */
export function frame(S: Ink, p: Placement, o: { sheet: SheetSize; title: string; subject: string; note?: string; date?: Date | string; units: Units;
  /** the sheet's number, top right of the title block (#230) */ number?: string;
  /** the check-on-site line (checkLine), beside the date */ check?: string;
  /** the sheet's language (default English) */ words?: SheetWords;
  /** instead of `Scale 1:n`, e.g. 'Scales as shown'; with it no scale bar (each view has its own) */ scaleText?: string }) {
  const { W, H, scale } = p, { say } = o.words ?? sheetWords({});
  S.push(`<rect x="${FRAME}" y="${FRAME}" width="${W - 2 * FRAME}" height="${H - 2 * FRAME}" fill="none" stroke="${INK}" stroke-width=".5"/>`);
  const tx = W - FRAME - TB[0], ty = H - FRAME - TB[1];
  S.push(`<g data-title-block="">`);
  S.push(`<rect x="${tx}" y="${ty}" width="${TB[0]}" height="${TB[1]}" fill="#fff" stroke="${INK}" stroke-width=".35"/>`);
  S.line([tx, ty + 11], [tx + TB[0], ty + 11], .2);
  S.line([tx, ty + 20.5], [tx + TB[0], ty + 20.5], .2);
  S.line([tx + 58, ty + 11], [tx + 58, ty + TB[1]], .2);
  const numW = o.number ? textWidth(o.number, 5, true) + 4 : 0;
  if (o.number) S.text([tx + TB[0] - 3, ty + 8], o.number, 5, { weight: 700, anchor: 'end', data: 'data-tb="number"' });
  let tsz = 4.6;
  while (tsz > 2.6 && textWidth(o.title, tsz, true) > TB[0] - 6 - numW) tsz -= .2;
  S.text([tx + 3, ty + 7.4], o.title, tsz, { weight: 700, anchor: 'start', data: 'data-tb="title"' });
  let ssz = 3.4;
  while (ssz > 2 && textWidth(o.subject, ssz, true) > 53) ssz -= .1;
  const lines = ssz < 2.5 ? twoLines(o.subject) : null;          // a long name on two lines rather than tiny
  if (lines) {
    ssz = 2.9;
    while (ssz > 1.6 && Math.max(...lines.map((l) => textWidth(l, ssz, true))) > 53) ssz -= .1;
    lines.forEach((l, i) => S.text([tx + 3, ty + 15 + i * 3.8], l, ssz, { weight: 600, anchor: 'start', data: i ? 'data-tb="subject2"' : 'data-tb="subject"' }));
  } else S.text([tx + 3, ty + 17], o.subject, ssz, { weight: 600, anchor: 'start', data: 'data-tb="subject"' });
  S.text([tx + 61, ty + 17], o.scaleText ?? say('Scale {n}', { n: scaleLabel(scale) }), o.scaleText ? 2.8 : 3.2, { weight: 600, anchor: 'start', data: 'data-tb="scale"' });
  const date = dateText(o.date), place = checkPlace(date, o.check ?? '');
  const note = [o.note, place.fits ? '' : o.check].filter(Boolean).join(' · ');
  const dy = note ? ty + 24.4 : ty + 26.5;
  S.text([tx + 3, dy], date, 2.6, { anchor: 'start', data: 'data-tb="date"' });
  if (o.check && place.fits) S.text([tx + 56, dy], o.check, place.size, { anchor: 'end', fill: THIN, data: 'data-tb="check"' });
  if (note) {
    let nsz = 2.2;
    while (nsz > 1.3 && textWidth(note, nsz) > 55) nsz -= .1;
    S.text([tx + 3, ty + 28.4], note, nsz, { anchor: 'start', fill: THIN, data: 'data-tb="note"' });
  }
  S.text([tx + 61, ty + 25], `${o.sheet} ${say(p.orientation)}`, 2.4, { anchor: 'start', data: 'data-tb="sheet"' });
  S.text([tx + 61, ty + 28.3], say('Dimensions in {units}', { units: say(unitsText(o.units)) }), 2.2, { anchor: 'start', fill: THIN });
  if (!o.number) S.text([tx + TB[0] - 2, ty + 3.6], 'home-studio', 1.8, { anchor: 'end', fill: THIN });
  S.push('</g>');
  // the scale bar, in the bottom band left of the title block
  if (!o.scaleText) scaleBar(S, FRAME + 8, H - FRAME - STRIP / 2 - .8, scale, undefined, o.units);
}

/** A scale bar for 1:`scale` with its left end at sheet mm (x, y): 3 or 5 segments of 1, 2 or 5 m, the
 *  figures over it, `1:n` under it (`label` instead when given). Returns its width, mm. */
export function scaleBar(S: Ink, sx: number, sy: number, scale: DrawingScale, label?: string, units?: Units): number {
  const { unit, n, seg, suffix } = scaleBarSpec(scale, units);
  S.push(`<g data-scalebar="${unit}" data-scalebar-mm="${f2(seg)}">`);
  for (let i = 0; i < n; i++) S.push(`<rect x="${f2(sx + i * seg)}" y="${f2(sy)}" width="${f2(seg)}" height="1.6" fill="${i % 2 ? '#fff' : INK}" stroke="${INK}" stroke-width=".2"/>`);
  S.push('</g>');
  for (let i = 0; i <= n; i++) S.text([sx + i * seg, sy - 1.3], String(i * unit), 2.2);
  S.text([sx + n * seg + 2, sy + 1.5], suffix, 2.4, { anchor: 'start' });
  if (label !== '') S.text([sx, sy + 6], label ?? scaleLabel(scale), 2.4, { anchor: 'start', weight: 600 });
  return n * seg + 5;
}

export function svgDoc(p: Placement, sheet: SheetSize, title: string, body: string[], data = '', bare = false): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${f2(p.W)}mm" height="${f2(p.H)}mm" viewBox="0 0 ${f2(p.W)} ${f2(p.H)}" font-family="sans-serif" ` +
    `data-scale="${p.scale}" data-sheet="${sheet}" data-orientation="${p.orientation}"${data}${bare ? ' data-bare=""' : ''}>\n<title>${esc(title)}</title>\n` +
    (bare ? '' : `<rect width="${p.W}" height="${p.H}" fill="#fff"/>\n`) + `${body.join('\n')}\n</svg>\n`;
}

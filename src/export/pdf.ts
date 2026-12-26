// A small vector PDF writer for home-studio's own SVG: one page the size of the SVG (width/height in
// mm, pt, in or px), its shapes turned into PDF path operators. It reads the subset the drawings and
// plans use: g, path (all commands; arcs become curves), rect (rx), circle, ellipse, line, polyline,
// polygon, text/tspan (Helvetica, Helvetica-Bold; other letters from an embedded font, pdf-font.ts), clipPath by url(#id); transform
// (matrix, translate, scale, rotate, skewX/Y); fill, stroke, stroke-width, opacity, fill-opacity,
// stroke-opacity, #rrggbbaa, stroke-dasharray, linecap/linejoin, fill-rule, paint-order; <image> with a
// data: JPEG, placed in its x, y, width and height as given. Anything else (other images, gradients,
// filters, CSS) is skipped. Pure: no dependencies, works in the browser.
// Tested in test/export-drawing.test.ts.

import { glyphHex, PdfFont, type PdfFonts } from './pdf-font.ts';

type M = [number, number, number, number, number, number];
const I: M = [1, 0, 0, 1, 0, 0];
const mul = (a: M, b: M): M => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const n = (v: number) => { const r = Math.round(v * 1000) / 1000; return Object.is(r, -0) ? '0' : String(r); };

// --- XML ---------------------------------------------------------------------------------------
interface El { tag: string; attrs: Record<string, string>; kids: (El | string)[] }

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unesc = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e] ?? m);

export function parseXml(src: string): El {
  const root: El = { tag: '#root', attrs: {}, kids: [] }, stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<\/([\w:-]+)\s*>|<([\w:-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (const m of src.matchAll(re)) {
    const top = stack[stack.length - 1];
    if (m[1] != null) top.kids.push(m[1]);
    else if (m[2]) { if (stack.length > 1) stack.pop(); }
    else if (m[3]) {
      const attrs: Record<string, string> = {};
      for (const a of (m[4] ?? '').matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = unesc(a[2] ?? a[3] ?? '');
      const el: El = { tag: m[3], attrs, kids: [] };
      top.kids.push(el);
      if (!m[5]) stack.push(el);
    } else if (m[6] != null) top.kids.push(unesc(m[6]));
  }
  return root;
}

// --- transforms, paths -------------------------------------------------------------------------
function nums(s: string): number[] { return (s.match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi) ?? []).map(Number); }

export function parseTransform(s: string | undefined): M {
  let m = I;
  if (!s) return m;
  for (const [, fn, args] of s.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const a = nums(args);
    let t: M = I;
    if (fn === 'matrix' && a.length >= 6) t = a.slice(0, 6) as M;
    else if (fn === 'translate') t = [1, 0, 0, 1, a[0] ?? 0, a[1] ?? 0];
    else if (fn === 'scale') t = [a[0] ?? 1, 0, 0, a[1] ?? a[0] ?? 1, 0, 0];
    else if (fn === 'rotate') {
      const r = (a[0] ?? 0) * Math.PI / 180, c = Math.cos(r), s2 = Math.sin(r), [cx, cy] = [a[1] ?? 0, a[2] ?? 0];
      t = mul(mul([1, 0, 0, 1, cx, cy], [c, s2, -s2, c, 0, 0]), [1, 0, 0, 1, -cx, -cy]);
    } else if (fn === 'skewX') t = [1, 0, Math.tan((a[0] ?? 0) * Math.PI / 180), 1, 0, 0];
    else if (fn === 'skewY') t = [1, Math.tan((a[0] ?? 0) * Math.PI / 180), 0, 1, 0, 0];
    m = mul(m, t);
  }
  return m;
}

/** Arc (SVG endpoint form) to cubic Béziers: [c1x,c1y,c2x,c2y,x,y][]. */
function arcCurves(x1: number, y1: number, rx: number, ry: number, phi: number, large: boolean, sweep: boolean, x2: number, y2: number): number[][] {
  if (rx === 0 || ry === 0) return [[x1, y1, x2, y2, x2, y2]];
  rx = Math.abs(rx); ry = Math.abs(ry);
  const p = phi * Math.PI / 180, cp = Math.cos(p), sp = Math.sin(p);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2, xp = cp * dx + sp * dy, yp = -sp * dx + cp * dy;
  const lam = xp * xp / (rx * rx) + yp * yp / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp, den = rx * rx * yp * yp + ry * ry * xp * xp;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / (den || 1)));
  const cxp = k * rx * yp / ry, cyp = -k * ry * xp / rx;
  const cx = cp * cxp - sp * cyp + (x1 + x2) / 2, cy = sp * cxp + cp * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let dt = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI; else if (sweep && dt < 0) dt += 2 * Math.PI;
  const segs = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2))), d = dt / segs, al = 4 / 3 * Math.tan(d / 4);
  const pt = (t: number): [number, number] => [cx + rx * Math.cos(t) * cp - ry * Math.sin(t) * sp, cy + rx * Math.cos(t) * sp + ry * Math.sin(t) * cp];
  const dv = (t: number): [number, number] => [-rx * Math.sin(t) * cp - ry * Math.cos(t) * sp, -rx * Math.sin(t) * sp + ry * Math.cos(t) * cp];
  const out: number[][] = [];
  for (let i = 0; i < segs; i++) {
    const a = t1 + i * d, b = a + d, pa = pt(a), pb = pt(b), da = dv(a), db = dv(b);
    out.push([pa[0] + al * da[0], pa[1] + al * da[1], pb[0] - al * db[0], pb[1] - al * db[1], pb[0], pb[1]]);
  }
  return out;
}

/** An SVG path to PDF operators (m, l, c, h), in its own coordinates. */
export function pathOps(d: string): string {
  const out: string[] = [];
  const toks = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi) ?? [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, lcx = 0, lcy = 0, lqx = 0, lqy = 0, prev = '';
  const num = () => Number(toks[i++]);
  const flag = () => { const t = toks[i]; if (t.length > 1 && /^[01]/.test(t) && !/[.e]/i.test(t)) { toks[i] = t.slice(1); return t[0] === '1'; } i++; return t === '1'; };
  const cubic = (a: number, b: number, c: number, e: number, f: number, g: number) => { out.push(`${n(a)} ${n(b)} ${n(c)} ${n(e)} ${n(f)} ${n(g)} c`); lcx = c; lcy = e; x = f; y = g; };
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
    else if (!cmd) { i++; continue; }
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), ox = rel ? x : 0, oy = rel ? y : 0;
    switch (C) {
      case 'M': x = ox + num(); y = oy + num(); sx = x; sy = y; out.push(`${n(x)} ${n(y)} m`); cmd = rel ? 'l' : 'L'; break;
      case 'L': x = ox + num(); y = oy + num(); out.push(`${n(x)} ${n(y)} l`); break;
      case 'H': x = (rel ? x : 0) + num(); out.push(`${n(x)} ${n(y)} l`); break;
      case 'V': y = (rel ? y : 0) + num(); out.push(`${n(x)} ${n(y)} l`); break;
      case 'Z': out.push('h'); x = sx; y = sy; break;
      case 'C': { const a = [num(), num(), num(), num(), num(), num()]; cubic(ox + a[0], oy + a[1], ox + a[2], oy + a[3], ox + a[4], oy + a[5]); break; }
      case 'S': {
        const r1 = /[CS]/i.test(prev) ? [2 * x - lcx, 2 * y - lcy] : [x, y];
        const a = [num(), num(), num(), num()]; cubic(r1[0], r1[1], ox + a[0], oy + a[1], ox + a[2], oy + a[3]); break;
      }
      case 'Q': case 'T': {
        const [qx, qy] = C === 'Q' ? [ox + num(), oy + num()] : /[QT]/i.test(prev) ? [2 * x - lqx, 2 * y - lqy] : [x, y];
        const ex = ox + num(), ey = oy + num();
        cubic(x + 2 / 3 * (qx - x), y + 2 / 3 * (qy - y), ex + 2 / 3 * (qx - ex), ey + 2 / 3 * (qy - ey), ex, ey);
        lqx = qx; lqy = qy; break;
      }
      case 'A': {
        const rx = num(), ry = num(), rot = num(), large = flag(), sweep = flag(), ex = ox + num(), ey = oy + num();
        for (const c of arcCurves(x, y, rx, ry, rot, large, sweep, ex, ey)) cubic(c[0], c[1], c[2], c[3], c[4], c[5]);
        x = ex; y = ey; break;
      }
      default: i++;
    }
    prev = C;
  }
  return out.join('\n');
}

const K = 0.5522847498;
function ellipseOps(cx: number, cy: number, rx: number, ry: number): string {
  const kx = rx * K, ky = ry * K;
  return [`${n(cx + rx)} ${n(cy)} m`, `${n(cx + rx)} ${n(cy + ky)} ${n(cx + kx)} ${n(cy + ry)} ${n(cx)} ${n(cy + ry)} c`,
    `${n(cx - kx)} ${n(cy + ry)} ${n(cx - rx)} ${n(cy + ky)} ${n(cx - rx)} ${n(cy)} c`,
    `${n(cx - rx)} ${n(cy - ky)} ${n(cx - kx)} ${n(cy - ry)} ${n(cx)} ${n(cy - ry)} c`,
    `${n(cx + kx)} ${n(cy - ry)} ${n(cx + rx)} ${n(cy - ky)} ${n(cx + rx)} ${n(cy)} c`, 'h'].join('\n');
}
function rectOps(x: number, y: number, w: number, h: number, rx: number, ry: number): string {
  if (!(rx > 0 && ry > 0)) return `${n(x)} ${n(y)} ${n(w)} ${n(h)} re`;
  rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
  return pathOps(`M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}` +
    `H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`);
}

// --- paint -------------------------------------------------------------------------------------
const NAMED: Record<string, string> = { black: '#000', white: '#fff', red: '#f00', green: '#008000', blue: '#00f', gray: '#808080', grey: '#808080',
  yellow: '#ff0', orange: '#ffa500', silver: '#c0c0c0', transparent: '#0000' };
/** [r, g, b] 0..1 and alpha, or null for none. */
export function parseColor(s: string | undefined): [number, number, number, number] | null {
  if (!s) return null;
  s = s.trim().toLowerCase();
  if (s === 'none' || s.startsWith('url(')) return null;
  if (s === 'currentcolor') s = '#000';
  s = NAMED[s] ?? s;
  if (s[0] === '#') {
    let h = s.slice(1);
    if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    const v = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
    return [v(0), v(2), v(4), h.length >= 8 ? v(6) : 1];
  }
  const m = s.match(/^rgba?\(([^)]*)\)/);
  if (m) { const a = nums(m[1]); return [a[0] / 255, a[1] / 255, a[2] / 255, a[3] ?? 1]; }
  return [0, 0, 0, 1];
}

interface Style {
  fill: string; stroke: string; strokeWidth: number; fillOpacity: number; strokeOpacity: number; opacity: number;
  dash: string; cap: string; join: string; fillRule: string; fontSize: number; fontWeight: string; anchor: string; paintOrder: string;
}
const DEFAULT: Style = { fill: '#000', stroke: 'none', strokeWidth: 1, fillOpacity: 1, strokeOpacity: 1, opacity: 1, dash: 'none',
  cap: 'butt', join: 'miter', fillRule: 'nonzero', fontSize: 16, fontWeight: '400', anchor: 'start', paintOrder: 'normal' };

function styled(parent: Style, a: Record<string, string>): Style {
  const s = { ...parent, opacity: 1 };
  const css: Record<string, string> = { ...a };
  for (const decl of (a.style ?? '').split(';')) { const [k, v] = decl.split(':'); if (k && v) css[k.trim()] = v.trim(); }
  const num = (k: string, d: number) => css[k] != null && !Number.isNaN(parseFloat(css[k])) ? parseFloat(css[k]) : d;
  if (css.fill) s.fill = css.fill;
  if (css.stroke) s.stroke = css.stroke;
  s.strokeWidth = num('stroke-width', s.strokeWidth);
  s.fillOpacity = num('fill-opacity', s.fillOpacity);
  s.strokeOpacity = num('stroke-opacity', s.strokeOpacity);
  s.opacity = num('opacity', 1);
  if (css['stroke-dasharray']) s.dash = css['stroke-dasharray'];
  if (css['stroke-linecap']) s.cap = css['stroke-linecap'];
  if (css['stroke-linejoin']) s.join = css['stroke-linejoin'];
  if (css['fill-rule']) s.fillRule = css['fill-rule'];
  s.fontSize = num('font-size', s.fontSize);
  if (css['font-weight']) s.fontWeight = css['font-weight'];
  if (css['text-anchor']) s.anchor = css['text-anchor'];
  if (css['paint-order']) s.paintOrder = css['paint-order'];
  return s;
}

// --- text --------------------------------------------------------------------------------------
// Helvetica widths (per 1000 em) for 32..126; others as 556.
const HW = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722,
  667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556,
  333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const WIN: Record<string, number> = { '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e,
  '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f };
// Helvetica widths of those that are not 556
const WIDE: Record<number, number> = { 0x88: 333, 0x89: 1000, 0x8a: 667, 0x8b: 333, 0x8c: 1000, 0x8e: 611, 0x98: 333, 0x9a: 500, 0x9b: 333, 0x9c: 944, 0x9e: 500, 0x9f: 667 };
// Signs the drawings use that Helvetica's WinAnsi set lacks, in plain characters: without this "≥ 1.9 m" printed as "? 1.9 m"
const PLAIN: Record<string, string> = { '≥': '>=', '≤': '<=', '→': '->', '←': '<-', '↔': '<->', '≈': '~', '−': '-', '′': "'", '″': '"', '⌀': 'Ø' };
/** A character's WinAnsi code; undefined for a letter outside the set. */
const code = (c: string): number | undefined => { const u = c.codePointAt(0)!; return /\s/.test(c) ? 32 : u < 128 || (u >= 0xa0 && u <= 0xff) ? u : WIN[c]; };
const signs = (s: string): string[] => [...s.normalize('NFC')].flatMap((c) => [...(PLAIN[c] ?? c)]);
const winAnsi = (s: string): number[] => signs(s).flatMap((c) => code(c) ?? bare(c));
// Without a font for it: a letter without its accent, else ?
const BARE: Record<string, string> = { 'ł': 'l', 'Ł': 'L', 'đ': 'd', 'Đ': 'D', 'ħ': 'h', 'Ħ': 'H', 'ı': 'i', 'ŋ': 'n', 'Ŋ': 'N', 'ŧ': 't', 'Ŧ': 'T', 'ẞ': 'SS' };
const bare = (c: string): number[] => { const got = [...(BARE[c] ?? c.normalize('NFD').replace(/\p{M}/gu, ''))].map(code); return got.length && got.every((x) => x !== undefined) ? got as number[] : [63]; };

/** The letters on the pages that a PDF's own Helvetica does not have, each once. */
export function lettersOutside(svgs: string[]): string[] {
  const out = new Set<string>(), walk = (e: El, inText: boolean) => {
    for (const k of e.kids) if (typeof k !== 'string') walk(k, inText || k.tag === 'text'); else if (inText) for (const c of signs(k)) if (code(c) === undefined) out.add(c);
  };
  for (const svg of svgs) if (/[^\x00-\xff]|&#/.test(svg)) walk(parseXml(svg), false);
  return [...out];
}
function textW(codes: number[], size: number, bold: boolean): number {
  let w = 0;
  for (const c of codes) {
    const base = c >= 32 && c <= 126 ? HW[c - 32] : c === 0xb2 ? 333 : c === 0xb7 ? 278 : c === 0x97 ? 1000 : WIDE[c] ?? (c >= 0xc0 && c <= 0xdd ? 700 : 556);
    w += base * (bold ? 1.05 : 1);
  }
  return w * size / 1000;
}
const pdfStr = (codes: number[]) => '(' + codes.map((c) => c === 40 || c === 41 || c === 92 ? '\\' + String.fromCharCode(c) :
  c < 32 || c > 126 ? '\\' + c.toString(8).padStart(3, '0') : String.fromCharCode(c)).join('') + ')';

/** A document title: any letters, as UTF-16 when Helvetica's set is not enough. */
const titleStr = (s: string): string => signs(s).every((c) => (code(c) ?? 0x80) < 0x80 || /[\xa0-\xff]/.test(c)) ? pdfStr(winAnsi(s))
  : `<FEFF${Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')).join('')}>`;

// --- the converter -----------------------------------------------------------------------------
function unitMm(v: string | undefined): number | null {
  if (!v) return null;
  const m = v.trim().match(/^([\d.]+)\s*(mm|cm|in|pt|px)?$/);
  if (!m) return null;
  const x = Number(m[1]);
  return m[2] === 'mm' ? x : m[2] === 'cm' ? x * 10 : m[2] === 'in' ? x * 25.4 : m[2] === 'pt' ? x * 25.4 / 72 : x * 25.4 / 96;
}

export interface PdfOptions {
  title?: string;
  /** For letters outside Helvetica's set; without them such a letter loses its accent or is a ? (#720). */
  fonts?: PdfFonts;
  /** Filled with the letters that could not be written. */
  missing?: string[];
}
interface Faces { regular?: PdfFont; bold?: PdfFont; missing: Set<string> }

/** The SVG as a one-page vector PDF of the same physical size. */
export function svgToPdf(svg: string, opt: PdfOptions = {}): Uint8Array { return svgsToPdf([svg], opt); }

/** Several SVGs as one PDF, a page each (every page the size of its SVG). */
export function svgsToPdf(svgs: string[], opt: PdfOptions = {}): Uint8Array {
  if (!svgs.length) throw Error('svgsToPdf: no pages');
  const gs = new Map<string, string>();     // alpha key -> name, shared by the pages
  const images = new Map<string, Jpeg>();   // data: address -> the image, once however often it is placed
  const faces: Faces = { ...(opt.fonts ? { regular: new PdfFont(opt.fonts.regular, 'LiberationSans'), bold: new PdfFont(opt.fonts.bold, 'LiberationSans-Bold') } : {}), missing: new Set() };
  const pages = svgs.map((svg) => pageContent(svg, gs, images, faces));
  opt.missing?.push(...faces.missing);
  return assemble(pages, gs, images, faces, opt);
}

interface PageOut { content: string; Wp: number; Hp: number }
interface Jpeg { name: string; data: string; width: number; height: number; colours: number }

/** A data: JPEG's bytes (a character each) with the size and colours its header gives; null for anything else. */
function jpegImage(href: string, name: string): Jpeg | null {
  const b64 = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(href)?.[1];
  if (!b64) return null;
  const data = atob(b64), at = (i: number) => data.charCodeAt(i);
  for (let i = 2; i + 9 < data.length && at(i) === 0xff;) {
    const m = at(i + 1);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const colours = at(i + 9);
      return colours === 1 || colours === 3 ? { name, data, height: at(i + 5) * 256 + at(i + 6), width: at(i + 7) * 256 + at(i + 8), colours } : null;
    }
    i += 2 + at(i + 2) * 256 + at(i + 3);
  }
  return null;
}

function pageContent(svg: string, gs: Map<string, string>, images: Map<string, Jpeg>, faces: Faces): PageOut {
  const root = parseXml(svg).kids.find((k): k is El => typeof k !== 'string' && k.tag === 'svg');
  if (!root) throw Error('svgToPdf: no <svg> element');
  const vb = nums(root.attrs.viewBox ?? '');
  const wmm = unitMm(root.attrs.width) ?? (vb[2] ?? 100) * 25.4 / 96, hmm = unitMm(root.attrs.height) ?? (vb[3] ?? 100) * 25.4 / 96;
  const PT = 72 / 25.4, Wp = wmm * PT, Hp = hmm * PT;
  const [vx, vy, vw, vh] = vb.length === 4 ? vb : [0, 0, wmm / 25.4 * 96, hmm / 25.4 * 96];
  const ids = new Map<string, El>();
  const index = (e: El) => { if (e.attrs.id) ids.set(e.attrs.id, e); for (const k of e.kids) if (typeof k !== 'string') index(k); };
  index(root);

  const alpha = (ca: number, CA: number) => {
    const key = `${n(ca)}/${n(CA)}`;
    if (!gs.has(key)) gs.set(key, `GS${gs.size}`);
    return `/${gs.get(key)} gs`;
  };
  const out: string[] = [];
  const sx = Wp / vw, sy = Hp / vh;
  out.push(`${n(sx)} 0 0 ${n(-sy)} ${n(-vx * sx)} ${n(Hp + vy * sy)} cm`);   // SVG user units, y down

  const paint = (s: Style, geom: string, line = false) => {
    const fc = parseColor(s.fill), sc = parseColor(s.stroke);
    const doFill = !line && fc && fc[3] * s.fillOpacity * s.opacity > 0, doStroke = sc && s.strokeWidth > 0 && sc[3] * s.strokeOpacity * s.opacity > 0;
    if (!doFill && !doStroke) return;
    const ops: string[] = ['q'];
    const fa = fc ? fc[3] * s.fillOpacity * s.opacity : 1, sa = sc ? sc[3] * s.strokeOpacity * s.opacity : 1;
    if (fa < 1 || sa < 1) ops.push(alpha(fa, sa));
    if (doFill) ops.push(`${n(fc![0])} ${n(fc![1])} ${n(fc![2])} rg`);
    if (doStroke) {
      ops.push(`${n(sc![0])} ${n(sc![1])} ${n(sc![2])} RG`, `${n(s.strokeWidth)} w`,
        `${{ butt: 0, round: 1, square: 2 }[s.cap] ?? 0} J`, `${{ miter: 0, round: 1, bevel: 2 }[s.join] ?? 0} j`);
      const dash = s.dash === 'none' ? [] : nums(s.dash).filter((v) => v >= 0);
      if (dash.length && dash.some((v) => v > 0)) ops.push(`[${(dash.length % 2 ? [...dash, ...dash] : dash).map(n).join(' ')}] 0 d`);
    }
    const eo = s.fillRule === 'evenodd' ? '*' : '';
    ops.push(geom, doFill && doStroke ? `B${eo}` : doFill ? `f${eo}` : 'S', 'Q');
    out.push(ops.join('\n'));
  };

  const text = (e: El, s: Style) => {
    let x = nums(e.attrs.x ?? '0')[0] ?? 0, y = nums(e.attrs.y ?? '0')[0] ?? 0;
    // runs: the text's own characters, then each tspan (x resets, dy moves down)
    const runs: { x: number; y: number; str: string; s: Style }[] = [];
    const walk = (el: El, st: Style) => {
      for (const k of el.kids) {
        if (typeof k === 'string') { const t = k.replace(/\s+/g, ' '); if (t.trim()) runs.push({ x, y, str: t, s: st }); continue; }
        if (k.tag !== 'tspan') continue;
        const ts = styled(st, k.attrs);
        if (k.attrs.x != null) x = nums(k.attrs.x)[0];
        if (k.attrs.y != null) y = nums(k.attrs.y)[0];
        if (k.attrs.dx != null) x += nums(k.attrs.dx)[0];
        if (k.attrs.dy != null) y += nums(k.attrs.dy)[0];
        walk(k, ts);
      }
    };
    walk(e, s);
    for (const r of runs) {
      const str = r.str.trim().normalize('NFC'), codes = winAnsi(str), bold = Number(r.s.fontWeight) >= 600 || r.s.fontWeight === 'bold', size = r.s.fontSize;
      // a text with a letter outside Helvetica's set is written whole in the embedded font, which has the same widths
      const outside = signs(str).filter((c) => code(c) === undefined), face = outside.length ? bold ? faces.bold : faces.regular : undefined;
      const chars = face ? [...str].map((c) => (/\s/.test(c) ? ' ' : c)).flatMap((c) => (face.glyph(c) ? [c] : [...(PLAIN[c] ?? String.fromCharCode(...bare(c)))])) : [];
      for (const c of outside) if (!face?.glyph(c)) faces.missing.add(c);
      const glyphs = face?.use(chars), shown = glyphs ? glyphHex(glyphs) : pdfStr(codes), font = (bold ? 'F2' : 'F1') + (face ? 'e' : '');
      const w = glyphs ? glyphs.reduce((s, g) => s + face!.width(g), 0) * size / 1000 : textW(codes, size, bold), x0 = r.x - (r.s.anchor === 'middle' ? w / 2 : r.s.anchor === 'end' ? w : 0);
      const fc = parseColor(r.s.fill), sc = parseColor(r.s.stroke);
      const fa = fc ? fc[3] * r.s.fillOpacity * r.s.opacity : 1, sa = sc ? sc[3] * r.s.strokeOpacity * r.s.opacity : 1, sw = r.s.strokeWidth;
      const strokeIt = !!sc && sw > 0, fillIt = !!fc;
      if (!strokeIt && !fillIt) continue;
      const rgb = (c: number[]) => `${n(c[0]!)} ${n(c[1]!)} ${n(c[2]!)}`;
      // A halo (a stroke under the letters) is a rounded patch behind them, so the text is in the PDF once (#720).
      const halo = strokeIt && fillIt && r.s.paintOrder.startsWith('stroke');
      if (halo) {
        const up = .72 * size + sw / 2, down = (/[gjpqyçşţ,;()@]/.test(str) ? .21 : 0) * size + sw / 2, y = n(r.y - (up - down) / 2);
        // one thick line with round ends, which reach a little past the first and last letter
        const inset = Math.min((up + down) * .3 - sw / 2, w / 2);
        out.push(`q ${sa < 1 ? alpha(sa, sa) + ' ' : ''}${rgb(sc!)} RG ${n(up + down)} w 1 J ${n(x0 + inset)} ${y} m ${n(x0 + w - inset)} ${y} l S Q`);
      }
      const outline = strokeIt && !halo, ops = ['q'];
      if ((fillIt && fa < 1) || (outline && sa < 1)) ops.push(alpha(fillIt ? fa : 1, outline ? sa : fa));
      if (fillIt) ops.push(`${rgb(fc!)} rg`);
      if (outline) ops.push(`${rgb(sc!)} RG ${n(sw)} w 1 j`);
      ops.push(`BT /${font} ${n(size)} Tf ${outline ? fillIt ? 2 : 1 : 0} Tr 1 0 0 -1 ${n(x0)} ${n(r.y)} Tm ${shown} Tj ET`, 'Q');
      out.push(ops.join('\n'));
    }
  };

  const clipOps = (url: string | undefined): string | null => {
    const id = url?.match(/url\(\s*#([^)\s]+)\s*\)/)?.[1];
    const cp = id ? ids.get(id) : undefined;
    if (!cp) return null;
    const parts: string[] = [];
    for (const k of cp.kids) {
      if (typeof k === 'string') continue;
      const g = geometry(k);
      if (g) { const t = parseTransform(k.attrs.transform); parts.push(t === I ? g : `q ${t.map(n).join(' ')} cm\n${g}\nQ`); }
    }
    // a clip path's pieces under transforms cannot be unioned by q/Q: transform-free pieces only
    return parts.length ? parts.filter((p) => !p.startsWith('q ')).join('\n') + '\nW n' : null;
  };

  function geometry(e: El): string | null {
    const a = e.attrs, f = (k: string, d = 0) => (nums(a[k] ?? '')[0] ?? d);
    switch (e.tag) {
      case 'path': return a.d ? pathOps(a.d) : null;
      case 'rect': {
        const w = f('width'), h = f('height');
        if (!(w > 0 && h > 0)) return null;
        const rx = a.rx != null ? f('rx') : a.ry != null ? f('ry') : 0, ry = a.ry != null ? f('ry') : rx;
        return rectOps(f('x'), f('y'), w, h, rx, ry);
      }
      case 'circle': return f('r') > 0 ? ellipseOps(f('cx'), f('cy'), f('r'), f('r')) : null;
      case 'ellipse': return f('rx') > 0 && f('ry') > 0 ? ellipseOps(f('cx'), f('cy'), f('rx'), f('ry')) : null;
      case 'line': return `${n(f('x1'))} ${n(f('y1'))} m ${n(f('x2'))} ${n(f('y2'))} l`;
      case 'polyline': case 'polygon': {
        const p = nums(a.points ?? '');
        if (p.length < 4) return null;
        const ops = [`${n(p[0])} ${n(p[1])} m`];
        for (let i = 2; i + 1 < p.length; i += 2) ops.push(`${n(p[i])} ${n(p[i + 1])} l`);
        if (e.tag === 'polygon') ops.push('h');
        return ops.join('\n');
      }
    }
    return null;
  }

  const SKIP = new Set(['defs', 'clipPath', 'title', 'desc', 'metadata', 'style', 'mask', 'pattern', 'linearGradient', 'radialGradient', 'symbol', 'filter']);
  const image = (e: El) => {
    const href = e.attrs.href ?? e.attrs['xlink:href'] ?? '';
    const got = images.get(href) ?? jpegImage(href, `Im${images.size}`);
    const w = nums(e.attrs.width ?? '')[0] ?? 0, h = nums(e.attrs.height ?? '')[0] ?? 0;
    if (!got || !(w > 0 && h > 0)) return;
    images.set(href, got);
    // the image's unit square, its top row at y: the page's y runs down here
    out.push(`q ${n(w)} 0 0 ${n(-h)} ${n(nums(e.attrs.x ?? '0')[0] ?? 0)} ${n((nums(e.attrs.y ?? '0')[0] ?? 0) + h)} cm /${got.name} Do Q`);
  };
  const render = (e: El, parent: Style) => {
    if (SKIP.has(e.tag) || e.attrs.display === 'none' || e.attrs.visibility === 'hidden') return;
    const s = styled(parent, e.attrs);
    const t = parseTransform(e.attrs.transform), clip = clipOps(e.attrs['clip-path']);
    const wrap = t !== I || clip;
    if (wrap) out.push('q');
    if (t !== I) out.push(`${t.map(n).join(' ')} cm`);
    if (clip) out.push(clip);
    if (e.tag === 'g' || e.tag === 'svg' || e.tag === 'a') {
      // group opacity is applied to each child (exact when they do not overlap)
      const inherit = { ...s, fillOpacity: s.fillOpacity * s.opacity, strokeOpacity: s.strokeOpacity * s.opacity };
      for (const k of e.kids) if (typeof k !== 'string') render(k, inherit);
    } else if (e.tag === 'text') text(e, s);
    else if (e.tag === 'image') image(e);
    else { const g = geometry(e); if (g) paint(s, g, e.tag === 'line'); }
    if (wrap) out.push('Q');
  };
  for (const k of root.kids) if (typeof k !== 'string') render(k, styled(DEFAULT, root.attrs));

  return { content: out.join('\n'), Wp, Hp };
}

function assemble(pageOuts: PageOut[], gs: Map<string, string>, images: Map<string, Jpeg>, faces: Faces, opt: PdfOptions): Uint8Array {
  const objs: string[] = [];
  const add = (s: string) => { objs.push(s); return objs.length; };
  const catalog = add(''), pages = add('');
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const own = ([['F1e', faces.regular], ['F2e', faces.bold]] as const).flatMap(([key, face]) => (face?.used.size ? [` /${key} ${face.objects(add)} 0 R`] : [])).join('');
  const gsDict = [...gs.entries()].map(([k, name]) => { const [ca, CA] = k.split('/'); return `/${name} << /Type /ExtGState /ca ${ca} /CA ${CA} >>`; }).join(' ');
  const xobjects = [...images.values()].map((i) => `/${i.name} ${add(`<< /Type /XObject /Subtype /Image /Width ${i.width} /Height ${i.height} /ColorSpace /${i.colours === 1 ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${i.data.length} >>\nstream\n${i.data}\nendstream`)} 0 R`).join(' ');
  const res = `/Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R${own} >>${gsDict ? ` /ExtGState << ${gsDict} >>` : ''}${xobjects ? ` /XObject << ${xobjects} >>` : ''} >>`;
  const pageIds: number[] = [];
  for (const p of pageOuts) {
    const stream = add(`<< /Length ${p.content.length} >>\nstream\n${p.content}\nendstream`);
    pageIds.push(add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${n(p.Wp)} ${n(p.Hp)}] /Contents ${stream} 0 R ${res} >>`));
  }
  const info = add(`<< /Producer (home-studio)${opt.title ? ' /Title ' + titleStr(opt.title) : ''} >>`);
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R >>`;
  objs[pages - 1] = `<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  let pdf = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // every character is one byte (the header's high bytes included): offsets above are byte offsets
  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i) & 0xff;
  return bytes;
}

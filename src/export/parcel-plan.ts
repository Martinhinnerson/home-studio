// The parcel layer of a drawing (#384, F8): the property outline (dash-dot), the setback guide (thin dashed, each edge
// labelled with its distance), and every building corner inside a setback in red with its shortfall. Pure SVG strings
// in sheet millimetres; `toSheet` maps house metres to the sheet. Nothing without a site.parcel.
import { lenText } from '../core/display-units.ts';
import type { House, P2 } from '../core/spec.ts';
import { sheetWords, type SheetWords } from './sheet-words.ts';
import { distPointSeg, setbackOf, setbackReport } from '../geom/setbacks.ts';

type P = [number, number];
const f2 = (n: number) => String(Math.round(n * 100) / 100);
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const LINE = '#5a3d8a', BAD = '#d4231c';

export function parcelLayer(house: House, toSheet: (p: P) => P, ts = 1, len: (m: number) => string = (m) => `${lenText(m, 2)}`, say: SheetWords['say'] = sheetWords({}).say): string {
  const rep = setbackReport(house), parcel = house.site.parcel;
  if (!rep || !parcel) return '';
  const path = (pts: P2[]) => 'M' + pts.map((p) => toSheet(p as P).map(f2).join(' ')).join(' L') + ' Z';
  const fs = 1.8 * ts, out: string[] = ['<g data-parcel="">'];
  const text = (at: P, s: string, fill: string, anchor = 'middle', extra = '') =>
    `<text x="${f2(at[0])}" y="${f2(at[1])}" font-size="${f2(fs)}" text-anchor="${anchor}" fill="${fill}" stroke="#fff" stroke-width="${f2(fs / 4)}" stroke-linejoin="round" paint-order="stroke"${extra}>${esc(s)}</text>`;
  out.push(`<path data-parcel-outline="" d="${path(rep.outline)}" fill="none" stroke="${LINE}" stroke-width="${f2(.4 * ts)}" stroke-dasharray="${f2(4 * ts)} ${f2(.9 * ts)} ${f2(.8 * ts)} ${f2(.9 * ts)}"/>`);
  if (rep.guide) {
    out.push(`<path data-parcel-guide="" d="${path(rep.guide)}" fill="none" stroke="${LINE}" stroke-width="${f2(.18 * ts)}" stroke-dasharray="${f2(1.4 * ts)} ${f2(.9 * ts)}"/>`);
    rep.guide.forEach((a, i) => {
      const b = rep.guide![(i + 1) % rep.guide!.length], d = setbackOf(parcel, i);
      if (d <= 0 || Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.5) return;
      // along the edge, the first spot that is clear of the buildings (their boxes, a little grown)
      const clear = (t: number) => { const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t; return !rep.buildings.some((q) => x > q.rect[0] - .8 && x < q.rect[2] + .8 && y > q.rect[1] - .8 && y < q.rect[3] + .8); };
      const t = [.5, .3, .7, .2, .8, .1, .9].find(clear) ?? .5;
      const sa = toSheet(a as P), sb = toSheet(b as P);
      out.push(text([sa[0] + (sb[0] - sa[0]) * t, sa[1] + (sb[1] - sa[1]) * t - .5 * ts], len(d), LINE, 'middle', ` data-parcel-setback="${i}"`));
    });
  }
  for (const b of rep.buildings) {
    if (b.status === 'ok') continue;
    const who = b.building ?? house.name ?? say('house');
    out.push(`<path data-parcel-violation="${esc(b.building ?? '')}" d="${path(b.poly)}" fill="${BAD}" fill-opacity=".12" stroke="${BAD}" stroke-width="${f2(.3 * ts)}"/>`);
    const marks: { at: P2; short: number }[] = [];
    for (const v of b.poly) {
      let short = 0;
      rep.outline.forEach((p, i) => { short = Math.max(short, setbackOf(parcel, i) - distPointSeg(v, p, rep.outline[(i + 1) % rep.outline.length])); });
      if (short > 0.005) marks.push({ at: v, short });
    }
    marks.sort((x, y) => y.short - x.short);
    for (const m of marks.slice(0, 4)) {
      const s = toSheet(m.at as P);
      out.push(`<circle data-parcel-corner="" cx="${f2(s[0])}" cy="${f2(s[1])}" r="${f2(.9 * ts)}" fill="none" stroke="${BAD}" stroke-width="${f2(.3 * ts)}"/>`);
      out.push(text([s[0] + 1.3 * ts, s[1] - 1.3 * ts], `-${len(m.short)}`, BAD, 'start', ' data-parcel-short=""'));
    }
    const c0 = toSheet([(b.rect[0] + b.rect[2]) / 2, b.rect[1]]), c: P = [c0[0], c0[1] + 4.5 * ts];   // under the building, clear of its name
    out.push(text(c, b.status === 'outside' ? say('{who}: outside the parcel', { who }) : say('{who}: {n} inside setback', { who, n: len(Math.max(...b.edges.map((e) => e.short))) }), BAD, 'middle', ' font-weight="700"'));
  }
  out.push('</g>');
  return out.join('');
}

// How hidden runs (#268, core/hidden.ts) are drawn over the plan, the 3D view and a wall's front view: each kind has its
// own colour, line pattern and letter (so they differ without colour), and a run whose position is only guessed or not
// noted is fainter, has no edge and carries a "?". Pure: the caller projects house points to the screen.
import { confidenceOf, wallFrameOf, type HiddenKind, type HiddenRun } from '../core/hidden.ts';
import type { House } from '../core/spec.ts';
import { t } from './i18n.ts';

export type P2 = [number, number];
export type P3 = [number, number, number];
export interface Style { colour: string; dash: string; width: number; cap: 'round' | 'butt'; core?: boolean }
export const STYLES: Record<HiddenKind, Style> = {
  wire: { colour: '#b45309', dash: '9 4', width: 3, cap: 'butt' },
  pipe: { colour: '#1565c0', dash: '', width: 4.5, cap: 'round' },
  heating: { colour: '#c62828', dash: '0.1 7', width: 5, cap: 'round' },
  drain: { colour: '#5d4330', dash: '15 4 3 4', width: 5, cap: 'butt' },
  stud: { colour: '#3f4a55', dash: '', width: 7, cap: 'butt', core: true },        // two lines: a light stripe down the middle
  insulation: { colour: '#9c2f78', dash: '2 3', width: 9, cap: 'butt' },
};

export function kindName(kind: HiddenKind): string {
  const names: Record<HiddenKind, string> = { wire: t('Wire'), pipe: t('Water pipe'), heating: t('Heating loop'), drain: t('Drain'), stud: t('Stud'), insulation: t('Insulation') };
  return names[kind];
}
export function kindLetter(kind: HiddenKind): string {
  const letters: Record<HiddenKind, string> = { wire: t('W|wire'), pipe: t('P|pipe'), heating: t('H|heating'), drain: t('D|drain'), stud: t('S|stud'), insulation: t('I|insulation') };
  return letters[kind];
}

export interface Shape<P> { id: string; kind: HiddenKind; sure: boolean; lines: P[][] }
export const isSure = (run: HiddenRun): boolean => confidenceOf(run, 'position') === 'confirmed';

/** A floor's runs as polylines in house coordinates (z from the ground up). A lone point is a one-point line. */
export function runShapes(house: House, raw: unknown, fi: number): Shape<P3>[] {
  const floor = house.floors[fi];
  return (floor?.hidden ?? []).flatMap((run): Shape<P3>[] => {
    const lines: P3[][] = [], z = (h: number) => floor!.z + h;
    const full = run.kind === 'stud' || run.kind === 'insulation';
    if (run.in_wall) {
      let f;
      try { f = wallFrameOf(house, raw, run.in_wall.wall); } catch { return []; }     // its wall is gone
      const half = f.thickness / 2, d = Math.min(run.in_wall.depth ?? half, f.thickness);
      const off = run.in_wall.side === 'left' ? half - d : run.in_wall.side === 'right' ? d - half : 0;
      const at = (a: number, h: number): P3 => [f.origin[0] + f.u[0] * a - f.u[1] * off, f.origin[1] + f.u[1] * a + f.u[0] * off, z(h)];
      if (run.in_wall.points) lines.push(run.in_wall.points.map(([a, h]) => at(a, h)));
      else {
        const al = run.in_wall.along, [a0, a1] = Array.isArray(al) ? al : [al, al];
        const [z0, z1] = run.z === undefined ? [0, f.height] : Array.isArray(run.z) ? run.z : [run.z, run.z];
        if (a0 === a1 && z0 === z1) lines.push([at(a0, z0)]);
        else if (a0 === a1 || z0 === z1) lines.push([at(a0, z0), at(a1, z1)]);
        else lines.push([at(a0, z0), at(a1, z0), at(a1, z1), at(a0, z1), at(a0, z0), at(a1, z1)]);
      }
    } else if (run.path) {
      const span = run.z === undefined ? (full ? [0, floor!.height] : [0]) : Array.isArray(run.z) ? run.z : [run.z];
      const at = (p: P2, h: number): P3 => [p[0], p[1], z(h)];
      for (const h of span) lines.push(run.path.map((p) => at(p, h)));
      if (span.length === 2) for (const p of run.path.length > 1 ? [run.path[0]!, run.path[run.path.length - 1]!] : run.path) lines.push([at(p, span[0]!), at(p, span[1]!)]);
    }
    return [{ id: run.id, kind: run.kind, sure: isSure(run), lines }];
  });
}

const n1 = (v: number) => Math.round(v * 10) / 10;
export const escapeXml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

/** The runs as SVG markup in screen units; `k` scales strokes and letters (1 on screen). */
export function shapesMarkup<P>(shapes: readonly Shape<P>[], project: (p: P) => P2 | null, opts: { selected?: string | null; k?: number; letters?: boolean } = {}): string {
  const k = opts.k ?? 1;
  return shapes.map((s) => {
    // only guessed or not noted: thin, pale and without the edge, so a measured run stands out beside it
    const st = s.sure ? STYLES[s.kind] : { ...STYLES[s.kind], width: Math.max(2.2, STYLES[s.kind].width * 0.55) }, sel = s.id === opts.selected;
    const lines = s.lines.map((l) => l.map(project).filter((p): p is P2 => !!p)).filter((l) => l.length);
    if (!lines.length) return '';
    // a line that shows as a point (a vertical run seen from above) is drawn as a ring
    const dot = (l: P2[]) => l.every((p) => Math.hypot(p[0] - l[0]![0], p[1] - l[0]![1]) < 3 * k);
    const d = (l: P2[]) => 'M' + l.map((p) => `${n1(p[0])} ${n1(p[1])}`).join('L');
    const drawn = lines.filter((l) => !dot(l)), dots = drawn.length ? [] : [lines[0]![0]!];
    const stroke = (colour: string, width: number, dash = '', extra = '') => drawn.map((l) =>
      `<path d="${d(l)}" fill="none" stroke="${colour}" stroke-width="${n1(width * k)}" stroke-linejoin="round" stroke-linecap="${st.cap}"${dash ? ` stroke-dasharray="${dash.split(' ').map((v) => n1(Number(v) * k)).join(' ')}"` : ''}${extra}/>`).join('');
    let out = '';
    if (sel) out += stroke('#ff7a1a', st.width + 9, '', ' opacity="0.45"');
    if (s.sure) out += stroke('#14201b', st.width + 4) + stroke('#ffffff', st.width + 2);      // measured: a firm edge
    out += stroke(st.colour, st.width, st.dash);
    if (st.core) out += stroke('#ffffff', st.width / 3);
    for (const [x, y] of dots) out += `<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1((sel ? 8 : 6) * k)}" fill="#fff" stroke="${st.colour}" stroke-width="${n1((s.sure ? 3.5 : 2) * k)}"${s.sure ? '' : ` stroke-dasharray="${n1(3 * k)} ${n1(2 * k)}"`}/>`;
    // the letter beside the middle of the longest line
    const longest = [...drawn].sort((a, b) => length(b) - length(a))[0] ?? [dots[0]!];
    const [x, y] = middle(longest);
    const label = kindLetter(s.kind) + (s.sure ? '' : '?');
    if (opts.letters !== false) out += `<text x="${n1(x)}" y="${n1(y - 7 * k)}" text-anchor="middle" font-size="${n1(12 * k)}" font-weight="700" fill="${st.colour}" stroke="#fff" stroke-width="${n1(3 * k)}" paint-order="stroke">${escapeXml(label)}</text>`;
    return `<g data-run="${escapeXml(s.id)}" data-kind="${s.kind}" data-sure="${s.sure}"${s.sure ? '' : ' opacity="0.65"'}>${out}</g>`;
  }).join('');
}
const length = (l: P2[]) => l.slice(1).reduce((n, p, i) => n + Math.hypot(p[0] - l[i]![0], p[1] - l[i]![1]), 0);
function middle(l: P2[]): P2 {
  let left = length(l) / 2;
  for (let i = 1; i < l.length; i++) {
    const a = l[i - 1]!, b = l[i]!, n = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (n >= left && n) return [a[0] + (b[0] - a[0]) * left / n, a[1] + (b[1] - a[1]) * left / n];
    left -= n;
  }
  return l[0]!;
}

/** The legend: the kinds present, each with its line and letter, and what a "?" says. */
export function legendMarkup(kinds: readonly HiddenKind[]): string {
  const rows = [...new Set(kinds)].map((k) => `<span class="walls-key" data-kind="${k}"><svg width="62" height="20" viewBox="0 0 62 20" aria-hidden="true"><text x="11" y="14" text-anchor="middle" font-size="12" font-weight="700" fill="${STYLES[k].colour}">${escapeXml(kindLetter(k))}</text>${shapesMarkup([{ id: k, kind: k, sure: true, lines: [[[28, 10], [54, 10]]] }], (p: P2) => p, { letters: false })}</svg>${escapeXml(kindName(k))}</span>`);
  return rows.join('') + (rows.length ? `<span class="walls-key muted">${escapeXml(t('A dark edge: position measured. "?": guessed or not noted.'))}</span>` : `<span class="walls-key muted">${escapeXml(t('Nothing entered on this floor.'))}</span>`);
}

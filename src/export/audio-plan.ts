// The audio layer of a floor drawing (Q3, #325): speakers with facing wedges, listening positions, lines to the
// speakers (dashed red when blocked) and the stereo pair's included-angle arc. All ESTIMATES from the plan (src/core/audio.ts).
// Pure SVG strings in sheet millimetres; `toSheet` maps house metres to the sheet.
import type { Floor } from '../core/spec.ts';
import { floorAudio } from '../core/audio.ts';

type P = [number, number];
const f2 = (n: number) => String(Math.round(n * 100) / 100);
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const D2R = Math.PI / 180;
const SPK = '#1b4f9c', LIS = '#178a3c', BAD = '#d4231c', LINE = '#5b7fb0';

function label(at: P, s: string, size: number, fill: string, anchor = 'middle'): string {
  return `<text x="${f2(at[0])}" y="${f2(at[1])}" font-size="${f2(size)}" text-anchor="${anchor}" fill="${fill}" stroke="#fff" stroke-width="${f2(size / 4)}" stroke-linejoin="round" paint-order="stroke">${esc(s)}</text>`;
}

/** `said` names a speaker or seat without a name of its own, and a role; the drawing export uses the ids. */
export function audioLayer(floor: Floor, toSheet: (p: P) => P, ts = 1, said: { name?: (id: string) => string; role?: (role: string) => string } = {}): string {
  const named = said.name ?? ((id: string) => id), roleName = said.role ?? ((role: string) => role);
  const fa = floorAudio(floor);
  if (!fa.speakers.length && !fa.listening.length) return '';
  const o = toSheet([0, 0]), u = toSheet([1, 0]), mm = Math.hypot(u[0] - o[0], u[1] - o[1]) || 1;   // sheet mm per metre
  const pt = (p: [number, number]) => toSheet(p);
  const out: string[] = ['<g data-audio="">'];
  const spk = new Map(fa.speakers.map(s => [s.id, s]));
  const fs = 1.8 * ts;

  // facing wedges, under everything else
  for (const s of fa.speakers) {
    if (s.facing == null) continue;
    const R = 1.0, a0 = s.facing - 30, steps = 12, pts: P[] = [pt(s.at)];
    for (let i = 0; i <= steps; i++) { const a = (a0 + 60 * i / steps) * D2R; pts.push(pt([s.at[0] + Math.cos(a) * R, s.at[1] + Math.sin(a) * R])); }
    out.push(`<polygon data-speaker-wedge="${esc(s.id)}" points="${pts.map(p => f2(p[0]) + ',' + f2(p[1])).join(' ')}" fill="${SPK}" fill-opacity="${s.facingAssumed ? 0.07 : 0.14}" stroke="${SPK}" stroke-width="${f2(0.2 * ts)}"${s.facingAssumed ? ` stroke-dasharray="${f2(0.8 * ts)} ${f2(0.8 * ts)}"` : ''}/>`);
  }
  // lines from each listener to its speakers
  for (const l of fa.listening) {
    const a = pt(l.at);
    for (const e of l.speakers) {
      const s = spk.get(e.speaker);
      if (!s) continue;
      const b = pt(s.at);
      out.push(`<line data-audio-line="${esc(l.id)}|${esc(s.id)}"${e.blocked ? ' data-blocked=""' : ''} x1="${f2(a[0])}" y1="${f2(a[1])}" x2="${f2(b[0])}" y2="${f2(b[1])}" ` +
        (e.blocked ? `stroke="${BAD}" stroke-width="${f2(0.35 * ts)}" stroke-dasharray="${f2(1.6 * ts)} ${f2(1.0 * ts)}"` : `stroke="${LINE}" stroke-width="${f2(0.25 * ts)}"`) + '/>');
      out.push(label([a[0] + (b[0] - a[0]) * 0.6, a[1] + (b[1] - a[1]) * 0.6], `${Math.round(Math.abs(e.angle))}°`, fs, e.blocked ? BAD : SPK));
    }
    // a stereo pair's included angle: an arc at the listener between the two speakers
    for (const p of l.pairs) {
      const ps = fa.speakers.filter(s => s.pair === p.pair && l.speakers.some(e => e.speaker === s.id));
      if (ps.length !== 2) continue;
      const ang = ps.map(s => Math.atan2(s.at[1] - l.at[1], s.at[0] - l.at[0]) / D2R);
      let d = ang[1] - ang[0]; d = ((d % 360) + 540) % 360 - 180;
      const R = Math.min(0.5, 0.4 * Math.min(...l.speakers.map(e => e.distance)) ), pts: P[] = [];
      for (let i = 0; i <= 16; i++) { const a = (ang[0] + d * i / 16) * D2R; pts.push(pt([l.at[0] + Math.cos(a) * R, l.at[1] + Math.sin(a) * R])); }
      out.push(`<polyline data-pair-arc="${esc(p.pair)}" points="${pts.map(q => f2(q[0]) + ',' + f2(q[1])).join(' ')}" fill="none" stroke="${LIS}" stroke-width="${f2(0.35 * ts)}"/>`);
      const mid = (ang[0] + d / 2) * D2R, lp = pt([l.at[0] + Math.cos(mid) * (R + 0.18), l.at[1] + Math.sin(mid) * (R + 0.18)]);
      out.push(label(lp, `${p.includedAngle}°`, fs, LIS));
    }
  }
  // the speakers: a small box turned to its facing, with its name
  for (const s of fa.speakers) {
    const c = pt(s.at), w = Math.max(0.22 * mm, 1.4 * ts), rot = -(s.facing ?? 0);   // the sheet's y runs down
    out.push(`<g data-speaker="${esc(s.id)}"><rect x="${f2(c[0] - w / 2)}" y="${f2(c[1] - w * 0.7)}" width="${f2(w)}" height="${f2(w * 1.4)}" rx="${f2(w * 0.15)}" fill="${SPK}" transform="rotate(${f2(rot)} ${f2(c[0])} ${f2(c[1])})"/>` +
      label([c[0], c[1] - w * 1.1 - 0.4 * ts], (s.name ?? named(s.id)) + (s.role ? ` (${roleName(s.role)})` : ''), fs, SPK) + '</g>');
  }
  // the listening positions: a ring with a cross, and a tick towards its facing
  for (const l of fa.listening) {
    const c = pt(l.at), r = Math.max(0.16 * mm, 1.2 * ts);
    let tick = '';
    if (l.facing != null) { const a = l.facing * D2R, t = pt([l.at[0] + Math.cos(a) * 0.4, l.at[1] + Math.sin(a) * 0.4]); tick = `<line x1="${f2(c[0])}" y1="${f2(c[1])}" x2="${f2(t[0])}" y2="${f2(t[1])}" stroke="${LIS}" stroke-width="${f2(0.4 * ts)}"/>`; }
    out.push(`<g data-listening="${esc(l.id)}"><circle cx="${f2(c[0])}" cy="${f2(c[1])}" r="${f2(r)}" fill="#fff" fill-opacity=".8" stroke="${LIS}" stroke-width="${f2(0.4 * ts)}"/>` +
      `<path d="M${f2(c[0] - r * .6)} ${f2(c[1])}H${f2(c[0] + r * .6)}M${f2(c[0])} ${f2(c[1] - r * .6)}V${f2(c[1] + r * .6)}" stroke="${LIS}" stroke-width="${f2(0.3 * ts)}"/>${tick}` +
      label([c[0], c[1] + r + fs + 0.3 * ts], l.name ?? named(l.id), fs, LIS) + '</g>');
  }
  out.push('</g>');
  return out.join('');
}

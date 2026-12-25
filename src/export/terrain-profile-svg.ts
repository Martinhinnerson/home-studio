// The terrain profile chart (F2, #247): distance on x, height on y (exaggerated), natural and finished ground, the crossings
// (paths, ramps, retaining walls, buildings) and the editable handles, all labelled. Pure; px units.
import type { TerrainProfile } from '../geom/terrain-profile.ts';
import { feetInches, imperial, showLength, stepUnit } from '../core/display-units.ts';
import { esc, f2 } from './sheet.ts';

export interface ProfileSvgOptions { exaggeration?: number; title?: string; width?: number }

/** A height or a distance without its unit word: 1.20, or 3'-11" in feet and inches (#496). */
const Z = (m: number, d = 2) => (imperial() ? feetInches(m) : m.toFixed(d));
const COL = { natural: '#8a7f6a', finished: '#1d2321', path: '#c8a24a', ramp: '#c8782a', wall: '#7a3b3b', building: '#3d5a80', handle: '#2a7f62', grid: '#d9d9d4', ink: '#1d2321', dim: '#56605c' };

export function profileSvg(p: TerrainProfile, o: ProfileSvgOptions = {}): string {
  const ex = Math.max(0.1, o.exaggeration ?? 2), W = o.width ?? 1100, ml = 70, mr = 30, mt = 50, mb = 70;
  const pw = W - ml - mr, sx = pw / Math.max(p.length, 1e-6), sy = sx * ex;
  const pad = 0.4, z0 = Math.floor((p.zMin - pad) * 2) / 2, z1 = Math.ceil((p.zMax + pad + 0.6) * 2) / 2;
  const ph = (z1 - z0) * sy, H = ph + mt + mb;
  const X = (s: number) => ml + s * sx, Y = (z: number) => mt + (z1 - z) * sy;
  const S: string[] = [];
  S.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${f2(W)}" height="${f2(H)}" viewBox="0 0 ${f2(W)} ${f2(H)}" font-family="Helvetica, Arial, sans-serif" font-size="11" data-terrain-profile="">`);
  S.push(`<rect width="100%" height="100%" fill="#fff"/>`);
  S.push(`<text x="${ml}" y="22" font-size="14" font-weight="600" fill="${COL.ink}">${esc(o.title ?? 'Terrain profile')}</text>`);
  S.push(`<text x="${ml}" y="38" fill="${COL.dim}">(${f2(p.from[0])}, ${f2(p.from[1])}) to (${f2(p.to[0])}, ${f2(p.to[1])}) · ${showLength(p.length, () => `${f2(p.length)} m`)} · heights ×${ex}</text>`);
  // grid and axes
  const gu = stepUnit();   // metres, or feet when the house is read in feet
  for (let z = gu === 1 ? Math.ceil(z0) : Math.ceil(z0 / gu) * gu; z <= z1 + 1e-9; z += gu / 2) {
    const major = Math.abs(z / gu - Math.round(z / gu)) < 1e-9;
    S.push(`<line x1="${ml}" y1="${f2(Y(z))}" x2="${ml + pw}" y2="${f2(Y(z))}" stroke="${COL.grid}" stroke-width="${major ? 0.8 : 0.4}"/>`);
    if (major) S.push(`<text x="${ml - 6}" y="${f2(Y(z) + 4)}" text-anchor="end" fill="${COL.dim}">${z >= 0 ? '+' : '-'}${imperial() ? feetInches(Math.abs(z)) : Math.abs(z).toFixed(1)}</text>`);
  }
  const lenFt = p.length / gu;
  const tick = (imperial() ? (lenFt > 130 ? 50 : lenFt > 50 ? 20 : lenFt > 20 ? 10 : lenFt > 8 ? 5 : 2) : (p.length > 40 ? 10 : p.length > 15 ? 5 : p.length > 6 ? 2 : 1)) * gu;
  for (let s = 0; s <= p.length + 1e-9; s += tick) {
    S.push(`<line x1="${f2(X(s))}" y1="${mt}" x2="${f2(X(s))}" y2="${f2(mt + ph)}" stroke="${COL.grid}" stroke-width="0.4"/>`);
    S.push(`<text x="${f2(X(s))}" y="${f2(mt + ph + 14)}" text-anchor="middle" fill="${COL.dim}">${imperial() ? feetInches(s) : `${s} m`}</text>`);
  }
  // earth under the finished ground
  const fin = p.samples.map((s) => `${f2(X(s.s))},${f2(Y(s.finished))}`);
  S.push(`<polygon points="${fin.join(' ')} ${f2(X(p.length))},${f2(mt + ph)} ${f2(X(0))},${f2(mt + ph)}" fill="#efe8dc" stroke="none"/>`);
  // crossings as bands
  const label: string[] = [];
  let row = 0;
  for (const c of p.crossings) {
    const col = c.kind === 'path' ? COL.path : c.kind === 'ramp' ? COL.ramp : c.kind === 'building' ? COL.building : COL.wall;
    const ly = mt + ph + 30 + (row++ % 3) * 12;
    if (c.kind === 'retaining-wall') {
      S.push(`<line x1="${f2(X(c.from))}" y1="${f2(Y(c.top ?? c.z0))}" x2="${f2(X(c.from))}" y2="${f2(Y(c.bottom ?? c.z1))}" stroke="${col}" stroke-width="5"/>`);
      label.push(`<text x="${f2(X(c.from))}" y="${f2(Y(c.top ?? c.z0) - 5)}" text-anchor="middle" fill="${col}">${esc(c.name)} ${Z(c.sides![0])}/${Z(c.sides![1])}</text>`);
    } else if (c.kind === 'building') {
      const top = c.z0 + 2.4;
      S.push(`<rect x="${f2(X(c.from))}" y="${f2(Y(top))}" width="${f2(X(c.to) - X(c.from))}" height="${f2(Y(c.bottom!) - Y(top))}" fill="${col}" fill-opacity="0.14" stroke="${col}" stroke-width="1"/>`);
      S.push(`<line x1="${f2(X(c.from))}" y1="${f2(Y(c.z0))}" x2="${f2(X(c.to))}" y2="${f2(Y(c.z0))}" stroke="${col}" stroke-width="2"/>`);
      S.push(`<line x1="${f2(X(c.from))}" y1="${f2(Y(c.bottom!))}" x2="${f2(X(c.to))}" y2="${f2(Y(c.bottom!))}" stroke="${col}" stroke-width="1" stroke-dasharray="4 3"/>`);
      label.push(`<text x="${f2((X(c.from) + X(c.to)) / 2)}" y="${f2(Y(top) - 4)}" text-anchor="middle" fill="${col}">${esc(c.name)} floor ${Z(c.z0)}, foundation ${Z(c.bottom!)}</text>`);
    } else {
      S.push(`<polyline points="${f2(X(c.from))},${f2(Y(c.z0))} ${f2(X(c.to))},${f2(Y(c.z1))}" fill="none" stroke="${col}" stroke-width="5" stroke-linecap="butt"/>`);
      label.push(`<text x="${f2((X(c.from) + X(c.to)) / 2)}" y="${f2(Y(Math.max(c.z0, c.z1)) - 8)}" text-anchor="middle" fill="${col}">${esc(c.name)} ${Z(c.z0)}→${Z(c.z1)}</text>`);
    }
    S.push(`<line x1="${f2(X(c.from))}" y1="${f2(mt + ph)}" x2="${f2(X(c.from))}" y2="${f2(mt + ph + 4)}" stroke="${col}"/>`);
    void ly;
  }
  // grounds
  const nat = p.samples.map((s) => `${f2(X(s.s))},${f2(Y(s.natural))}`);
  S.push(`<polyline points="${nat.join(' ')}" fill="none" stroke="${COL.natural}" stroke-width="1.4" stroke-dasharray="6 4" data-layer="natural"/>`);
  S.push(`<polyline points="${fin.join(' ')}" fill="none" stroke="${COL.finished}" stroke-width="2" data-layer="finished"/>`);
  // handles
  for (const h of p.handles) {
    const x = X(h.distance), y = Y(h.z);
    S.push(`<g data-handle="${esc(h.id)}" data-distance="${h.distance}" data-z="${h.z}"><circle cx="${f2(x)}" cy="${f2(y)}" r="5" fill="#fff" stroke="${COL.handle}" stroke-width="2"/>` +
      `<text x="${f2(x + 8)}" y="${f2(y - 6)}" fill="${COL.handle}">${esc(h.name)} ${Z(h.z)}${h.offset > 0 ? ` (${showLength(h.offset, (m) => `${m.toFixed(1)} m`)} off)` : ''}</text></g>`);
  }
  S.push(...label);
  // legend
  const items: [string, string][] = [['finished ground', COL.finished], ['natural ground', COL.natural], ['path', COL.path], ['ramp', COL.ramp], ['retaining wall', COL.wall], ['building', COL.building], ['handle (terrain.set-height)', COL.handle]];
  let lx = ml;
  for (const [t, c] of items) {
    S.push(`<rect x="${lx}" y="${f2(H - 22)}" width="12" height="6" fill="${c}"/><text x="${lx + 17}" y="${f2(H - 16)}" fill="${COL.dim}">${esc(t)}</text>`);
    lx += 30 + t.length * 6;
  }
  S.push('</svg>');
  return S.join('\n');
}

// The radio heat map over a floor plan (#589): one square per grid cell coloured by the best level (dBm), the
// sources, the mesh links on this floor, and a legend. SVG in house metres, y up inside `scale(1 -1)` like
// render-plan's planLayers, so it lays straight over planPreview's drawing.
import type { P2 } from '../core/spec.ts';
import type { FloorSignal, RadioNode, TechReport } from '../core/radio.ts';

const f2 = (n: number) => String(Math.round(n * 1000) / 1000);
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
export const TECH_NAME: Record<string, string> = { wifi24: 'Wi-Fi 2.4 GHz', wifi5: 'Wi-Fi 5 GHz', wifi6e: 'Wi-Fi 6 GHz', zigbee: 'Zigbee', thread: 'Thread' };

/** The colour for a level: red well under the weak line, yellow at it, green well over it. */
export function signalColour(dbm: number, weak: number): string {
  const t = Math.max(0, Math.min(1, (dbm - (weak - 15)) / 45));
  return `hsl(${Math.round(t * 125)}, 80%, ${Math.round(48 - 8 * t)}%)`;
}

const text = (at: P2, s: string, size: number, fill = '#222', anchor = 'middle') =>
  `<text transform="translate(${f2(at[0])} ${f2(at[1])}) scale(1 -1)" text-anchor="${anchor}" font-family="sans-serif" font-size="${f2(size)}" stroke="#fff" stroke-width="${f2(size / 4)}" paint-order="stroke" fill="${fill}">${esc(s)}</text>`;

/** `extent`: the drawn area [x0, y0, x1, y1] in metres, for the legend's place. */
export function radioHeatSvg(fs: FloorSignal, tr: TechReport, extent: [number, number, number, number], nodes: RadioNode[] = tr.sources): string {
  const out: string[] = ['<g transform="scale(1 -1)" data-radio="">'];
  const c = fs.cell, w = tr.weak;
  out.push('<g opacity="0.62">');
  for (const g of fs.grid ?? []) out.push(`<rect x="${f2(g.at[0] - c / 2)}" y="${f2(g.at[1] - c / 2)}" width="${f2(c)}" height="${f2(c)}" fill="${signalColour(g.dbm, w)}"/>`);
  out.push('</g>');
  const span = Math.max(extent[2] - extent[0], extent[3] - extent[1]), fsz = Math.max(0.16, span / 70);
  // weak cells get a small cross so they read without colour
  for (const g of fs.grid ?? []) if (g.dbm < w) {
    const r = c * 0.18;
    out.push(`<path d="M${f2(g.at[0] - r)} ${f2(g.at[1] - r)}L${f2(g.at[0] + r)} ${f2(g.at[1] + r)}M${f2(g.at[0] - r)} ${f2(g.at[1] + r)}L${f2(g.at[0] + r)} ${f2(g.at[1] - r)}" stroke="#7a0000" stroke-width="${f2(c * 0.06)}"/>`);
  }
  // mesh links on this floor (both ends here), the parent's end with a dot
  const here = new Map(nodes.filter(n => n.floor === fs.floor).map(n => [n.id, n]));
  for (const m of tr.mesh?.nodes ?? []) {
    const a = here.get(m.id), b = m.parent ? here.get(m.parent) : undefined;
    if (!a || !b) continue;
    out.push(`<line x1="${f2(a.at[0])}" y1="${f2(a.at[1])}" x2="${f2(b.at[0])}" y2="${f2(b.at[1])}" stroke="#1b4f9c" stroke-width="${f2(fsz * 0.25)}"${m.role === 'end_device' ? ` stroke-dasharray="${f2(fsz * 0.6)} ${f2(fsz * 0.4)}"` : ''}/>`);
  }
  // the radios on this floor: sources filled, end devices and clients hollow, failures red
  const bad = new Set((tr.mesh?.nodes ?? []).filter(n => !n.ok).map(n => n.id));
  for (const n of here.values()) {
    const src = n.role !== 'end_device' && n.role !== 'client', r = fsz * (n.role === 'ap' || n.role === 'coordinator' || n.role === 'border_router' ? 0.9 : 0.6);
    const col = bad.has(n.id) ? '#d4231c' : '#1b4f9c';
    out.push(`<circle cx="${f2(n.at[0])}" cy="${f2(n.at[1])}" r="${f2(r)}" fill="${src ? col : '#fff'}" stroke="${col}" stroke-width="${f2(fsz * 0.2)}"/>`);
    out.push(text([n.at[0], n.at[1] + r + fsz * 0.4], n.name ?? n.id.split('#')[0], fsz, col));
  }
  // legend, bottom left
  const lx = extent[0] + span * 0.02, ly = extent[1] + span * 0.02, bw = span * 0.3, bh = fsz * 0.9, steps = 24;
  const lo = w - 15, hi = w + 30;
  out.push(`<rect x="${f2(lx - fsz * 0.4)}" y="${f2(ly - fsz * 0.3)}" width="${f2(bw + fsz * 0.8)}" height="${f2(bh + fsz * 3.2)}" fill="#fff" fill-opacity="0.85" stroke="#999" stroke-width="${f2(fsz * 0.05)}"/>`);
  for (let i = 0; i < steps; i++) out.push(`<rect x="${f2(lx + bw * i / steps)}" y="${f2(ly + fsz * 1.2)}" width="${f2(bw / steps + 0.001)}" height="${f2(bh)}" fill="${signalColour(lo + (hi - lo) * (i + 0.5) / steps, w)}"/>`);
  out.push(text([lx, ly + fsz * 0.2], `${lo} dBm`, fsz * 0.8, '#222', 'start'), text([lx + bw, ly + fsz * 0.2], `${hi} dBm`, fsz * 0.8, '#222', 'end'));
  out.push(`<line x1="${f2(lx + bw * 15 / 45)}" y1="${f2(ly + fsz * 1.0)}" x2="${f2(lx + bw * 15 / 45)}" y2="${f2(ly + fsz * 1.2 + bh + fsz * 0.2)}" stroke="#000" stroke-width="${f2(fsz * 0.08)}"/>`);
  out.push(text([lx + bw * 15 / 45, ly + fsz * 0.2], `weak ${w}`, fsz * 0.8));
  out.push(text([lx, ly + fsz * 2.5 + bh], `${TECH_NAME[tr.tech] ?? tr.tech}, floor ${fs.floor} (estimate)`, fsz, '#222', 'start'));
  out.push('</g>');
  return out.join('');
}

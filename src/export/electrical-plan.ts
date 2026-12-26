// The electrical plan (B9, #232): on a floor's drawing (src/export/drawing.ts, option `electrical`), a symbol for each
// wall-hosted point with its mounting height and circuit, a luminaire symbol at each lamp, the switch -> lamp links as
// dashed arcs, the fuse box (the top-level `grid.at`) and a legend: the symbols used and each circuit (id, name, fuse,
// RCD, phase, how many points and lamps). Every symbol carries its circuit's id as text, not only its colour.
// Pure SVG strings in sheet millimetres; `toSheet` maps house metres to the sheet.

import type { ElectricalPoint, ElectricalType, Floor, House } from '../core/spec.ts';
import { circuitReport, findLamp, lampAt } from '../core/electrical.ts';
import { pointWords, sheetWords, type SheetWords } from './sheet-words.ts';

type P = [number, number];
const f2 = (n: number) => String(Math.round(n * 100) / 100);
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const INK = '#1d2321', NONE = '#8a8f94';
/** Circuit colours: distinct hues that stay apart for common colour blindness; the circuit id is always written too. */
export const CIRCUIT_COLOURS = ['#0b63c4', '#c4420b', '#178a3c', '#8e3bb8', '#b8860b', '#0f8b8d', '#c0306b', '#5a5f9e', '#6b8e23', '#a0522d'];

function text(at: P, s: string, size: number, o: { fill?: string; weight?: number; anchor?: string; data?: string } = {}): string {
  return `<text x="${f2(at[0])}" y="${f2(at[1])}" font-size="${f2(size)}"${o.weight ? ` font-weight="${o.weight}"` : ''} text-anchor="${o.anchor ?? 'middle'}" ` +
    `fill="${o.fill ?? INK}" stroke="#fff" stroke-width="${f2(size / 4)}" stroke-linejoin="round" paint-order="stroke"${o.data ? ' ' + o.data : ''}>${esc(s)}</text>`;
}

/** One point's symbol in its own frame: the wall face at y = 0, +y into the room, `r` its size (mm). */
export function symbolSvg(p: Pick<ElectricalPoint, 'type' | 'gang' | 'dimmer' | 'usb' | 'outdoor'>, r: number, c: string): string {
  const w = r * 0.18, d = r * 0.7;                       // stroke width, stem length
  const S = `stroke="${c}" stroke-width="${f2(w)}" fill="none" stroke-linecap="round"`;
  const stem = `<line x1="0" y1="0" x2="0" y2="${f2(d)}" ${S}/>`;
  switch (p.type) {
    case 'outlet': {
      // a cup: an arc from the stem, open away from the wall, closed by its diameter (a double: two lines)
      const y = d + r, fill = p.outdoor ? c : 'none';
      let s = stem + `<path d="M${f2(-r)} ${f2(y)} A${f2(r)} ${f2(r)} 0 0 1 ${f2(r)} ${f2(y)} Z" stroke="${c}" stroke-width="${f2(w)}" fill="${fill}"/>`;
      if (p.gang === 2) s += `<line x1="${f2(-r)}" y1="${f2(y + r * 0.4)}" x2="${f2(r)}" y2="${f2(y + r * 0.4)}" ${S}/>`;
      if (p.usb) s += `<circle cx="0" cy="${f2(y + r * 0.45)}" r="${f2(r * 0.18)}" fill="${c}"/>`;   // USB: a dot (named beside it)
      return s;
    }
    case 'switch': {
      const cy = d + r * 0.6, rr = r * 0.6;
      let s = stem + `<circle cx="0" cy="${f2(cy)}" r="${f2(rr)}" ${S}/>`;
      for (let k = 0; k < p.gang; k++) {                // a tick per gang, slanting away from the wall
        const a0: P = [rr * 0.7, cy + rr * 0.7], dx = k * r * 0.45;
        s += `<line x1="${f2(a0[0] + dx)}" y1="${f2(a0[1] - dx)}" x2="${f2(a0[0] + r * 0.8 + dx)}" y2="${f2(a0[1] + r * 0.8 - dx)}" ${S}/>`;
      }
      if (p.dimmer) s += `<path d="M${f2(-rr * 0.55)} ${f2(cy + rr * 0.45)} L${f2(rr * 0.55)} ${f2(cy + rr * 0.45)} L${f2(rr * 0.55)} ${f2(cy - rr * 0.5)} Z" fill="${c}"/>`;
      return s;
    }
    case 'sensor':
      return stem + `<rect x="${f2(-r * 0.8)}" y="${f2(d)}" width="${f2(r * 1.6)}" height="${f2(r * 1.6)}" ${S}/>` +
        `<text x="0" y="${f2(d + r * 1.2)}" font-size="${f2(r * 1.1)}" text-anchor="middle" fill="${c}" font-weight="700">S</text>`;
    case 'data':
      return stem + `<path d="M${f2(-r)} ${f2(d)} L${f2(r)} ${f2(d)} L0 ${f2(d + r * 1.7)} Z" ${S}/>` +
        (p.gang === 2 ? `<text x="${f2(r * 1.1)}" y="${f2(d + r * 0.9)}" font-size="${f2(r * 0.8)}" fill="${c}" font-weight="700">2</text>` : '');
    case 'tv':
      return stem + `<circle cx="0" cy="${f2(d + r)}" r="${f2(r)}" ${S}/>` +
        `<text x="0" y="${f2(d + r * 1.33)}" font-size="${f2(r * 0.85)}" text-anchor="middle" fill="${c}" font-weight="700">TV</text>`;
    case 'thermostat':
      return stem + `<rect x="${f2(-r * 0.8)}" y="${f2(d)}" width="${f2(r * 1.6)}" height="${f2(r * 1.6)}" rx="${f2(r * 0.5)}" ${S}/>` +
        `<text x="0" y="${f2(d + r * 1.2)}" font-size="${f2(r * 1.1)}" text-anchor="middle" fill="${c}" font-weight="700">T</text>`;
  }
  return '';
}

/** A luminaire: a circle with a cross (IEC 60617). */
const lampSymbol = (at: P, r: number, c: string) =>
  `<circle cx="${f2(at[0])}" cy="${f2(at[1])}" r="${f2(r)}" stroke="${c}" stroke-width="${f2(r * 0.16)}" fill="#fff"/>` +
  [[-1, -1, 1, 1], [-1, 1, 1, -1]].map(([a, b, x, y]) => `<line x1="${f2(at[0] + a * r * 0.7)}" y1="${f2(at[1] + b * r * 0.7)}" x2="${f2(at[0] + x * r * 0.7)}" y2="${f2(at[1] + y * r * 0.7)}" stroke="${c}" stroke-width="${f2(r * 0.16)}"/>`).join('');

export interface ElectricalLayer {
  plan: string;                                           // over the plan
  legend(x0: number, y0: number, w: number, h: number): string;   // in a box on the sheet
}

/** The floor's electrical layer. `ts` scales the symbols and text like the drawing's other text. */
export function electricalLayer(house: House, floor: Floor, toSheet: (p: P) => P, ts = 1, { say }: SheetWords = sheetWords({})): ElectricalLayer {
  const report = circuitReport(house);
  const colour = new Map<string, string>();
  report.circuits.forEach((c, i) => colour.set(c.id, CIRCUIT_COLOURS[i % CIRCUIT_COLOURS.length]));
  const colourOf = (cid: string | undefined) => (cid && colour.get(cid)) || NONE;
  // each lamp's circuit, from the circuits' lamp lists (a lamp a circuit's switch works counts too)
  const lampCircuit = new Map<string, string>();
  for (const pass of [0, 1]) for (const c of house.circuits ?? []) {        // a circuit's own lamps first, then its switches'
    for (const ref of pass ? Object.values(c.switches).flat() : c.lamps) { const h = findLamp(house, ref); if (h && !lampCircuit.has(h.lamp.uid)) lampCircuit.set(h.lamp.uid, c.id); }
  }
  const r = 2.0 * ts, out: string[] = ['<g data-electrical="">'];
  const centre = new Map<string, P>();

  // the fuse box, when it is on this floor
  const g = house.grid as { at?: number[]; floor?: string } | null | undefined;
  const base = house.floors.find((f) => !f.building && f.z >= -1e-6) ?? house.floors[0];
  if (g && Array.isArray(g.at) && g.at.length >= 2 && (g.floor ?? base.id) === floor.id) {
    const at = toSheet([Number(g.at[0]), Number(g.at[1])]), s = 2.6 * ts;
    out.push(`<g data-fusebox=""><rect x="${f2(at[0] - s)}" y="${f2(at[1] - s * 0.6)}" width="${f2(2 * s)}" height="${f2(1.2 * s)}" fill="${INK}"/>` +
      text([at[0], at[1] + s * 0.6 + 2.4 * ts], say('Fuse box'), 1.8 * ts, { weight: 700 }) + '</g>');
  }

  // lamps
  const lr = 2.0 * ts;
  for (const l of floor.lamps) {
    const at = lampAt(l);
    if (!at) continue;
    const pts = l.kind === 'spots' && Array.isArray(l.points) ? (l.points as number[][]).map((q) => [Number(q[0]), Number(q[1])] as P) : [at];
    const cid = lampCircuit.get(l.uid), c = colourOf(cid);
    out.push(`<g data-lamp="${esc(l.uid)}"${cid ? ` data-circuit="${esc(cid)}"` : ''}>` + pts.map((q) => lampSymbol(toSheet(q), lr, c)).join('') +
      text([toSheet(at)[0] + lr + 0.4, toSheet(at)[1] - lr * 0.6], cid ?? '–', 2 * ts, { fill: c, weight: 700, anchor: 'start' }) + '</g>');
    centre.set(l.uid, toSheet(at));
  }

  // switch -> lamp links: dashed arcs from the switch to each lamp it works
  const links: string[] = [];
  const points = floor.electrical ?? [];
  const pointCentre = (p: ElectricalPoint): P => { const a = toSheet([p.at[0], p.at[1]]), n: P = [p.normal[0], -p.normal[1]]; return [a[0] + n[0] * (r * 1.4), a[1] + n[1] * (r * 1.4)]; };
  for (const c of house.circuits ?? []) for (const [sw, ls] of Object.entries(c.switches)) {
    const p = points.find((q) => q.id === sw);
    if (!p) continue;
    const a = pointCentre(p);
    for (const ref of ls) {
      const h = findLamp(house, ref);
      if (!h || h.floor.id !== floor.id) continue;
      const b = centre.get(h.lamp.uid);
      if (!b) continue;
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dx = b[0] - a[0], dy = b[1] - a[1];
      const k = 0.22, ctl: P = [mx - dy * k, my + dx * k];
      links.push(`<path data-link="${esc(sw)}>${esc(h.lamp.uid)}" d="M${f2(a[0])} ${f2(a[1])} Q${f2(ctl[0])} ${f2(ctl[1])} ${f2(b[0])} ${f2(b[1])}" ` +
        `fill="none" stroke="${colourOf(c.id)}" stroke-width="${f2(0.22 * ts)}" stroke-dasharray="${f2(1.2 * ts)} ${f2(0.8 * ts)}"/>`);
    }
  }
  out.splice(1, 0, ...links);                              // under the symbols

  // the points: the symbol turned to face into the room, then its circuit and height beside it
  for (const p of points) {
    const cid = report.circuitOf[p.id], c = colourOf(cid);
    const a = toSheet([p.at[0], p.at[1]]), n: P = [p.normal[0], -p.normal[1]];
    const rot = Math.atan2(-n[0], n[1]) * 180 / Math.PI;
    // the label beyond the symbol: across a wall running up the sheet it reads away from the wall
    const side = Math.abs(n[0]) > 0.7, far = side ? r * 3.0 : r * 3.6;
    const lab: P = [a[0] + n[0] * far, a[1] + n[1] * far + (side ? 0.6 * ts : n[1] > 0 ? 1.2 * ts : 0)];
    const anchor = side ? (n[0] > 0 ? 'start' : 'end') : 'middle';
    out.push(`<g data-point="${esc(p.id)}" data-type="${p.type}"${cid ? ` data-circuit="${esc(cid)}"` : ''}>` +
      `<g transform="translate(${f2(a[0])} ${f2(a[1])}) rotate(${f2(rot)})">${symbolSvg(p, r, c)}</g>` +
      text(lab, `${cid ?? '–'} ${Math.round(p.height * 1000)}`, 1.9 * ts, { fill: c, weight: 600, anchor, data: `data-height="${Math.round(p.height * 1000)}"` }) +
      (p.outdoor || p.usb ? text([lab[0], lab[1] + 2.1 * ts], [p.outdoor ? 'IP44' : '', p.usb ? 'USB' : ''].filter(Boolean).join(' '), 1.7 * ts, { fill: c, anchor }) : '') + '</g>');
  }
  out.push('</g>');

  const legend = (x0: number, y0: number, w: number, h: number): string => {
    const types = [...new Set(points.map((p) => `${p.type}|${p.gang}|${p.dimmer ? 1 : 0}|${p.usb ? 1 : 0}|${p.outdoor ? 1 : 0}`))].sort();
    const keyRows: { label: string; svg: (at: P, s: number) => string }[] = types.map((k) => {
      const [type, gang, dim, usb, outd] = k.split('|');
      const sp = { type: type as ElectricalType, gang: Number(gang) as 1 | 2, dimmer: dim === '1', usb: usb === '1', outdoor: outd === '1' };
      return { label: pointWords(sp, say), svg: (at, s) => `<g transform="translate(${f2(at[0])} ${f2(at[1] - s * 1.4)})">${symbolSvg(sp, s * 0.55, INK)}</g>` };
    });
    if (floor.lamps.some((l) => lampAt(l))) keyRows.push({ label: say('luminaire'), svg: (at, s) => lampSymbol([at[0], at[1] - s * 0.35], s * 0.5, INK) });
    keyRows.push({ label: say('switch → lamp'), svg: (at, s) => `<line x1="${f2(at[0] - s)}" y1="${f2(at[1] - s * 0.35)}" x2="${f2(at[0] + s)}" y2="${f2(at[1] - s * 0.35)}" stroke="${INK}" stroke-width=".22" stroke-dasharray="1.2 .8"/>` });
    const circ = report.circuits.map((c) => ({ c, line: `${c.id}  ${c.name}${c.fuse ? `  ${c.fuse} A` : ''}${c.rcd ? `  ${say('RCD|short')}` : ''}${c.phase ? `  ${c.phase}` : ''}  · ${say(c.points.length === 1 ? '{n} pt' : '{n} pts', { n: c.points.length })}, ${say(c.lamps.length === 1 ? '{n} lamp' : '{n} lamps', { n: c.lamps.length })}` }));
    const lh = 3, size = 2.1, perCol = Math.max(1, Math.floor((h - 1) / lh) - 1), keyW = 42;
    const keyCols = Math.max(1, Math.ceil(keyRows.length / perCol));
    const s: string[] = [`<g data-legend="electrical">`];
    s.push(text([x0, y0 + lh], say('Symbols'), size, { anchor: 'start', weight: 700 }));
    keyRows.forEach((k, i) => {
      const x = x0 + Math.floor(i / perCol) * keyW, y = y0 + lh * ((i % perCol) + 2);
      s.push(k.svg([x + 2, y], size), text([x + 5.5, y], k.label, size * 0.9, { anchor: 'start' }));
    });
    const cx0 = x0 + keyCols * keyW + 4, colW = Math.max(70, Math.min(90, x0 + w - cx0));
    s.push(text([cx0, y0 + lh], say('Circuits'), size, { anchor: 'start', weight: 700 }));
    const all = [...circ.map((x) => ({ text: x.line, fill: colourOf(x.c.id), id: x.c.id })),
      ...(report.unassigned.length ? [{ text: `–  ${say(report.unassigned.length === 1 ? 'on no circuit: {n} point' : 'on no circuit: {n} points', { n: report.unassigned.length })}`, fill: NONE, id: '' }] : [])];
    if (!all.length) s.push(text([cx0, y0 + lh * 2], say('No circuits in the house'), size * 0.9, { anchor: 'start', fill: NONE }));
    all.forEach((row, i) => {
      const col = Math.floor(i / perCol), x = cx0 + col * colW, y = y0 + lh * ((i % perCol) + 2);
      if (x + 20 > x0 + w) return;
      s.push(`<rect x="${f2(x)}" y="${f2(y - size * 0.8)}" width="${f2(size * 1.3)}" height="${f2(size * 0.9)}" fill="${row.fill}"/>` +
        text([x + size * 1.7, y], row.text, size * 0.9, { anchor: 'start', data: row.id ? `data-circuit-row="${esc(row.id)}"` : '' }));
    });
    s.push('</g>');
    return s.join('');
  };
  return { plan: out.join('\n'), legend };
}


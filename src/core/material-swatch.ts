// A material swatch at real-world scale (#256, roadmap G1), as SVG: a `width` × `height` metre piece of the surface at
// `pxPerM`, drawn from the same pattern definitions as the views (src/app/patterns.ts PATTERN_DEFS, passed in, already in
// the material's colour): tiles and boards at their size with grout of a given width and colour, planks, herringbone,
// gravel, grass and lattice. `angle` turns the grain or laying direction. Each tile carries a light top edge and a dark
// bottom edge (the relief a normal map would give) and a sheen whose strength follows roughness and metalness.
// Pure: the CLI rasterizes it to PNG in headless Chrome (src/cli/materials.ts).

/** The fields of a PatternDef (src/app/patterns.ts) a swatch reads. */
export interface SwatchPattern {
  id: string; draw?: string; size?: [number, number]; metres?: [number, number]; rows?: number;
  colors?: string[]; gap?: string; offset?: number; shade?: boolean; wall?: boolean; base?: string;
}
export interface SwatchOptions {
  color: string;
  pattern?: SwatchPattern;
  /** The material's `scale` (2: the pattern twice as large). */
  scale?: number;
  /** The piece shown, metres (default 1 × 1). */
  width?: number; height?: number;
  /** Pixels per metre (default 512). */
  pxPerM?: number;
  /** Degrees the grain or laying direction is turned, counter-clockwise (default 0: along x). */
  angle?: number;
  /** A tile or board size of its own, metres [along, across]. */
  tile?: [number, number];
  /** Grout or joint: width in metres and colour. */
  grout?: { width?: number; color?: string };
  rough?: number; metal?: number;
  /** A 10 cm scale bar along the bottom (default true). */
  bar?: boolean;
  /** Text in the top-left corner (name, code). */
  label?: string;
}
export interface Swatch {
  svg: string; widthPx: number; heightPx: number;
  /** How many tiles, boards or planks lie at least partly in the piece (unturned; with an angle, all drawn). */
  tiles: number;
  /** The tile size and grout width used, metres (tile and board patterns). */
  tileSize?: [number, number]; groutWidth?: number;
}

const MAX_PX = 4096;
const f2 = (n: number) => Math.round(n * 100) / 100;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const HEX = /^#[0-9a-f]{6}$/i;

export function swatchSvg(o: SwatchOptions): Swatch {
  const wM = o.width ?? 1, hM = o.height ?? 1;
  if (!(wM > 0 && hM > 0)) throw new Error('swatch: width and height are more than 0 m');
  const ppm = Math.min(o.pxPerM ?? 512, MAX_PX / Math.max(wM, hM));
  const W = Math.round(wM * ppm), H = Math.round(hM * ppm);
  const p = o.pattern, scale = o.scale && o.scale > 0 ? o.scale : 1, angle = o.angle ?? 0;
  const color = HEX.test(o.color) ? o.color.toLowerCase() : '#cccccc';
  let seed = 23;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = (cs: string[] | undefined) => (cs?.length ? cs[Math.floor(rnd() * cs.length)] : color);
  // the pattern is drawn over a square around the middle big enough to cover the piece at any angle
  const D = angle % 180 === 0 ? 0 : Math.hypot(W, H);
  const x0 = angle % 180 === 0 ? 0 : (W - D) / 2, y0 = angle % 180 === 0 ? 0 : (H - D) / 2;
  const X1 = angle % 180 === 0 ? W : x0 + D, Y1 = angle % 180 === 0 ? H : y0 + D;
  const parts: string[] = [];
  let tiles = 0, tileSize: [number, number] | undefined, groutWidth: number | undefined;
  const visible = (x: number, y: number, w: number, h: number) => angle % 180 !== 0 || (x < W && x + w > 0 && y < H && y + h > 0);
  const bevel = (x: number, y: number, w: number, h: number) => {
    const e = Math.min(Math.max(0.6, 0.003 * ppm), Math.min(w, h) * 0.08);
    return `<path d="M${f2(x)} ${f2(y + h)}V${f2(y)}H${f2(x + w)}" fill="none" stroke="#fff" stroke-opacity="0.35" stroke-width="${f2(e)}"/>`
      + `<path d="M${f2(x + w)} ${f2(y)}V${f2(y + h)}H${f2(x)}" fill="none" stroke="#000" stroke-opacity="0.18" stroke-width="${f2(e)}"/>`;
  };

  let bg = color;
  if (p && !p.draw && p.size) {
    // rows of tiles or boards: [along, across] metres, grout between
    const [tw, th] = (o.tile ?? p.size).map((v) => v * scale) as [number, number];
    const g = o.grout?.width ?? (p.rows === 1 ? 0.004 : 0.003);
    bg = o.grout?.color && HEX.test(o.grout.color) ? o.grout.color : p.gap ?? '#888888';
    tileSize = [tw, th]; groutWidth = g;
    const cw = tw * ppm, rh = th * ppm, gp = g * ppm;
    for (let r = 0, y = y0; y < Y1; r++, y += rh) {
      const shift = (r % 2) * (p.offset ?? 0) * cw;
      for (let x = x0 - (shift ? cw - shift : 0); x < X1; x += cw) {
        const tx = x + gp / 2, ty = y + gp / 2, w = cw - gp, h = rh - gp;
        if (!visible(x, y, cw, rh)) continue;
        tiles++;
        parts.push(`<rect class="tile" x="${f2(tx)}" y="${f2(ty)}" width="${f2(w)}" height="${f2(h)}" fill="${pick(p.colors)}"/>`);
        parts.push(p.shade ? `<rect x="${f2(tx)}" y="${f2(ty + h * 0.62)}" width="${f2(w)}" height="${f2(h * 0.38)}" fill="#000" opacity="0.28"/>` : bevel(tx, ty, w, h));
      }
    }
  } else if (p?.draw === 'planks' && p.metres && p.rows) {
    // planks: the texture's rows across, each plank about half the texture long, with grain lines along it
    const pw = (o.tile?.[1] ?? p.metres[1] / p.rows) * scale, pl = (o.tile?.[0] ?? p.metres[0] / 2) * scale;
    const g = o.grout?.width ?? 0.002;
    bg = o.grout?.color && HEX.test(o.grout.color) ? o.grout.color : p.gap ?? '#888888';
    tileSize = [pl, pw]; groutWidth = g;
    const rh = pw * ppm, len = pl * ppm, gp = g * ppm;
    for (let y = y0; y < Y1; y += rh) {
      for (let x = x0 - rnd() * len; x < X1; x += len) {
        if (!visible(x, y, len, rh)) continue;
        tiles++;
        const tx = x + gp / 2, ty = y + gp / 2, w = len - gp, h = rh - gp;
        parts.push(`<rect class="tile" x="${f2(tx)}" y="${f2(ty)}" width="${f2(w)}" height="${f2(h)}" fill="${pick(p.colors)}"/>`);
        for (let i = 0; i < 4; i++) parts.push(`<rect x="${f2(tx)}" y="${f2(ty + 1 + rnd() * (h - 2))}" width="${f2(w)}" height="${f2(Math.max(0.5, ppm / 1000))}" fill="${rnd() < 0.5 ? '#5a3719' : '#ffebc8'}" opacity="0.12"/>`);
        parts.push(bevel(tx, ty, w, h));
      }
    }
  } else if (p?.draw === 'herringbone' && p.metres) {
    // the views' herringbone: columns of slanted blocks, alternately up and down
    const T = p.metres[0] * 4 * scale * ppm, cw = T / 8, sh = T / 24, e = Math.max(0.5, ppm / 1000);
    bg = o.grout?.color && HEX.test(o.grout.color) ? o.grout.color : p.gap ?? '#888888';
    tileSize = [f2(Math.hypot(cw, cw) / ppm), f2(sh / ppm)];
    for (let c = 0, x = x0; x < X1; c++, x += cw) {
      const dir = c % 2 ? -1 : 1;
      for (let y = y0 - cw - sh + (c % 2 ? sh / 2 : 0); y < Y1 + cw; y += sh) {
        tiles++;
        parts.push(`<polygon class="tile" points="${f2(x + e)},${f2(y + e)} ${f2(x + cw - e)},${f2(y + dir * cw + e)} ${f2(x + cw - e)},${f2(y + dir * cw + sh - e)} ${f2(x + e)},${f2(y + sh - e)}" fill="${pick(p.colors)}"/>`);
      }
    }
  } else if (p?.draw === 'gravel') {
    bg = '#a39a8f';
    const cols = ['#8c8378', '#b8afa4', '#7a7268', '#c4bcb2', '#968c80', '#ada398'], n = Math.round(((X1 - x0) * (Y1 - y0)) / (ppm * ppm) * 1100 * Math.min(1, 1 / scale));
    for (let i = 0; i < Math.min(n, 20000); i++) {
      const r = (0.004 + rnd() * 0.008) * scale * ppm;
      parts.push(`<ellipse cx="${f2(x0 + rnd() * (X1 - x0))}" cy="${f2(y0 + rnd() * (Y1 - y0))}" rx="${f2(r)}" ry="${f2(r * 0.75)}" fill="${cols[i % cols.length]}"/>`);
    }
  } else if (p?.draw === 'grass') {
    bg = p.base ?? color;
    const n = Math.min(12000, Math.round(((X1 - x0) * (Y1 - y0)) / (ppm * ppm) * 4000));
    for (let i = 0; i < n; i++) parts.push(`<rect x="${f2(x0 + rnd() * (X1 - x0))}" y="${f2(y0 + rnd() * (Y1 - y0))}" width="${f2(0.003 * ppm)}" height="${f2(0.006 * ppm)}" fill="${i % 2 ? '#608a46' : '#aacc80'}" opacity="0.5"/>`);
  } else if (p?.draw === 'lattice') {
    bg = '#3a3e42';
    const step = 0.25 * scale * ppm, lw = 0.043 * scale * ppm;
    for (let k = -Math.ceil((Y1 - y0) / step); k * step < X1 - x0; k++) {
      const a = x0 + k * step, L = Y1 - y0;
      parts.push(`<line x1="${f2(a)}" y1="${f2(y0)}" x2="${f2(a + L)}" y2="${f2(Y1)}" stroke="#aeb3b7" stroke-width="${f2(lw)}"/><line x1="${f2(a)}" y1="${f2(Y1)}" x2="${f2(a + L)}" y2="${f2(y0)}" stroke="#aeb3b7" stroke-width="${f2(lw)}"/>`);
    }
  }

  // sheen: glossy (low roughness) and metal surfaces catch a highlight; matt ones barely
  const rough = Math.min(1, Math.max(0, o.rough ?? 0.7)), metal = Math.min(1, Math.max(0, o.metal ?? 0));
  const sheen = f2((1 - rough) * 0.35 + metal * 0.2);
  const defs = `<defs><linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="${sheen}"/><stop offset="0.5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="${f2(sheen * 0.6)}"/></linearGradient></defs>`;
  const turn = angle % 360 ? ` transform="rotate(${f2(-angle)} ${f2(W / 2)} ${f2(H / 2)})"` : '';
  let bar = '';
  if (o.bar ?? true) {
    const tick = 0.1 * ppm, n = Math.min(10, Math.floor((W - 16) / tick + 1e-9)), y = H - Math.max(10, H * 0.04), th = Math.max(3, H * 0.008);
    for (let i = 0; i < n; i++) bar += `<rect x="${f2(8 + i * tick)}" y="${f2(y)}" width="${f2(tick)}" height="${f2(th)}" fill="${i % 2 ? '#fff' : '#111'}" stroke="#111" stroke-width="0.5"/>`;
    bar += `<text x="${f2(8)}" y="${f2(y - 4)}" font-family="sans-serif" font-size="${f2(Math.max(10, H * 0.025))}" fill="#111" stroke="#fff" stroke-width="2" paint-order="stroke">${n >= 10 ? '1 m' : `${n * 10} cm`}</text>`;
  }
  const label = o.label ? `<text x="8" y="${f2(Math.max(14, H * 0.035))}" font-family="sans-serif" font-size="${f2(Math.max(11, H * 0.028))}" fill="#111" stroke="#fff" stroke-width="2.5" paint-order="stroke">${esc(o.label)}</text>` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs}`
    + `<rect width="${W}" height="${H}" fill="${bg}"/><g${turn}>${parts.join('')}</g>`
    + `<rect width="${W}" height="${H}" fill="url(#sheen)"/>${bar}${label}</svg>`;
  return { svg, widthPx: W, heightPx: H, tiles, ...(tileSize ? { tileSize } : {}), ...(groutWidth !== undefined ? { groutWidth } : {}) };
}

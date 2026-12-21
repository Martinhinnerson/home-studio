// Procedural pattern textures for the editor's views: a port of the HA card's FLOOR_PATTERNS
// (ha-house3d house-3d-card.js) so the editor looks like the card. A material's `extras.pattern`
// names one (`herringbone`, `pavers_herringbone`, `wood_floor` ...); it is drawn once on a canvas,
// tiled in metres, and a material of another colour gets the pattern recoloured, shades kept.
// The same drawing makes the library's swatches (patternCanvas) and the plan's fills (planPatterns).

import * as THREE from 'three';

export interface PatternDef {
  id: string;
  name: string;
  category: 'floor' | 'wall' | 'façade' | 'roof' | 'outdoor';
  draw?: 'planks' | 'herringbone' | 'grass' | 'gravel' | 'lattice';
  wall?: boolean;                 // upright faces: along the face and by height
  size?: [number, number];        // tile size (m), for rows of tiles
  metres?: [number, number];      // what one drawn texture covers (m), for the other drawings
  rows?: number;
  colors?: string[];
  gap?: string;
  offset?: number;                // each other row moves by this much of a tile
  shade?: boolean;
  base?: string; patches?: string[]; specks?: string[]; stripes?: number;
}

const d = (id: string, name: string, category: PatternDef['category'], p: Partial<PatternDef>): [string, PatternDef] => [id, { id, name, category, ...p }];

export const PATTERN_DEFS: Record<string, PatternDef> = Object.fromEntries([
  d('wood_floor', 'Wood floor', 'floor', { draw: 'planks', metres: [4.8, 2.24], rows: 16, colors: ['#c99b6a', '#c39363', '#cfa271', '#bd8d5d', '#c6975f'], gap: '#a87f54' }),
  d('floor_tiles', 'Floor tiles', 'floor', { size: [0.3, 0.3], rows: 12, colors: ['#d7dcdf', '#d2d7db', '#dde1e3'], gap: '#b9c0c5', offset: 0 }),
  d('stone_tiles', 'Stone tiles', 'floor', { size: [0.6, 0.3], rows: 12, colors: ['#9aa1a6', '#949ba0', '#a0a7ab'], gap: '#80878c', offset: 0 }),
  d('herringbone', 'Herringbone', 'floor', { draw: 'herringbone', metres: [0.594, 0.594], colors: ['#c8955e', '#d2a26a', '#bf8a55', '#d8ad78', '#c4915a'], gap: '#9c7246' }),
  d('decking', 'Decking', 'outdoor', { draw: 'planks', metres: [8.0, 2.24], rows: 16, colors: ['#b98b5e', '#b08359', '#c09265', '#b58859'], gap: '#8a6846' }),
  d('decking_grey', 'Decking grey', 'outdoor', { draw: 'planks', metres: [8.0, 2.24], rows: 16, colors: ['#8f877c', '#857d72', '#978f84', '#7f776d'], gap: '#5f5850' }),
  d('grass', 'Grass', 'outdoor', { draw: 'grass', metres: [7.0, 7.0] }),
  d('lawn', 'Lawn', 'outdoor', { draw: 'grass', metres: [12.0, 12.0], base: '#7ba35c', patches: ['104,144,76', '146,184,110'], specks: ['rgba(96,138,70,0.55)', 'rgba(170,204,128,0.45)', 'rgba(118,158,84,0.5)'], stripes: 8 }),
  d('slabs', 'Slabs', 'outdoor', { size: [0.6, 0.6], rows: 6, colors: ['#cfccc5', '#c8c5be', '#d4d1ca', '#c3c0b9'], gap: '#9e9b95', offset: 0 }),
  d('pavers', 'Pavers', 'outdoor', { size: [0.24, 0.16], rows: 18, colors: ['#c9c7c2', '#bfbdb8', '#d2d0cb', '#c4c1bb'], gap: '#a3a19c', offset: 0.5 }),
  d('gravel', 'Gravel', 'outdoor', { draw: 'gravel', metres: [1.5, 1.5] }),
  d('pavers_herringbone', 'Pavers herringbone', 'outdoor', { draw: 'herringbone', metres: [0.6, 0.6], colors: ['#7d5a4c', '#73513f', '#86624f', '#6e4d40', '#7a5747'], gap: '#4f3a31' }),
  d('brick', 'Brick', 'façade', { wall: true, size: [0.25, 0.075], rows: 40, colors: ['#ebe8e1', '#e3dfd7', '#efece6', '#dcd8cf'], gap: '#c3bfb6', offset: 0.5 }),
  d('roof_tiles', 'Roof tiles', 'roof', { wall: true, size: [0.3, 0.12], rows: 32, colors: ['#2c2e31', '#323539', '#2a2b2e'], gap: '#17181a', offset: 0.5, shade: true }),
  d('fence', 'Fence', 'outdoor', { wall: true, size: [0.11, 3.0], rows: 1, colors: ['#e9ebea', '#e2e4e3', '#eeefee'], gap: '#b5babd', offset: 0 }),
  d('lattice', 'Lattice', 'outdoor', { wall: true, draw: 'lattice', metres: [1.0, 1.0] }),
  d('wall_tiles', 'Wall tiles', 'wall', { wall: true, size: [0.15, 0.075], rows: 40, colors: ['#f5f5f3', '#f1f1ee', '#f7f7f5'], gap: '#c9cccd', offset: 0.5 }),
  d('panel_white', 'Panel white', 'wall', { wall: true, size: [0.12, 3.0], rows: 1, colors: ['#f3f3f0', '#eeeeea', '#f6f6f3'], gap: '#c8ccce', offset: 0 }),
  d('boards_black', 'Boards black', 'façade', { wall: true, size: [0.14, 6.0], rows: 1, colors: ['#3a3e41', '#36393c', '#3e4245'], gap: '#1d1f21', offset: 0 }),
  d('roof_seam', 'Standing seam', 'roof', { wall: true, size: [0.48, 30.0], rows: 1, colors: ['#2e3134', '#2b2e31', '#303336'], gap: '#151618', offset: 0 }),
  d('boards', 'Boards', 'façade', { wall: true, size: [0.1, 3.0], rows: 1, colors: ['#4d3d31', '#47382d', '#523f33'], gap: '#2c231c', offset: 0 }),
  d('garage_panel', 'Garage panel', 'façade', { wall: true, size: [4.0, 0.16], rows: 8, colors: ['#6f7a86', '#6a7581', '#75808b'], gap: '#535c66', offset: 0.3 }),
]);

export function patternDef(id: string | number | undefined): PatternDef | undefined {
  return typeof id === 'string' && Object.hasOwn(PATTERN_DEFS, id) ? PATTERN_DEFS[id] : undefined;
}

/** What one texture covers, in metres (`scale` stretches it: 2 = twice as large). Herringbone repeats four zigzags. */
export function patternMetres(p: PatternDef, scale = 1): [number, number] {
  let m: [number, number];
  if (p.draw === 'herringbone') m = [p.metres![0] * 4, p.metres![1] * 4];
  else if (p.draw) m = [...p.metres!] as [number, number];
  else {
    const cols = Math.max(1, Math.round((p.rows! * p.size![1]) / p.size![0])) || 1;
    m = [cols * p.size![0], p.rows! * p.size![1]];
  }
  return [m[0] * scale, m[1] * scale];
}

const hexRgb = (h: string): [number, number, number] => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
};
const rgbHex = (c: number[]) => '#' + c.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
const toLinear = (v: number) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const toSrgb = (v: number) => v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;

/** The pattern in another colour: every colour moved by how the target differs from the pattern's main colour
 *  (per channel, in linear light), so the shades between tiles stay. Patterns without colours are returned as they are. */
export function recolorDef(p: PatternDef, target: string): PatternDef {
  if (!p.colors || !/^#[0-9a-f]{6}$/i.test(target)) return p;
  const base = hexRgb(p.colors[0]).map(toLinear), to = hexRgb(target).map(toLinear);
  if (base.every((v, i) => Math.abs(v - to[i]) < 1e-6)) return p;
  const f = to.map((v, i) => v / Math.max(base[i], 0.01));
  const move = (h: string) => rgbHex(hexRgb(h).map((v, i) => toSrgb(Math.min(1, toLinear(v) * f[i]))));
  return { ...p, colors: p.colors.map(move), gap: p.gap ? move(p.gap) : p.gap };
}

/** Is the material's colour clearly another than the pattern's (red brick, a black fence): draw the pattern again in it. */
export function patternFor(id: string | number | undefined, color: string): PatternDef | undefined {
  const p = patternDef(id);
  if (!p) return undefined;
  if (!p.colors || !/^#[0-9a-f]{6}$/i.test(color)) return p;
  const a = hexRgb(p.colors[0]).map(toLinear), b = hexRgb(color).map(toLinear);
  const far = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > 0.3;
  return far ? recolorDef(p, color) : p;
}

/** Texture coordinates for house-coordinate positions (z up): floors by x and y, upright patterns
 *  along the face and by height. One unit of u or v is one texture of `metres`. */
export function patternUvs(pos: ArrayLike<number>, nrm: ArrayLike<number>, metres: [number, number], wall: boolean): Float32Array {
  const n = pos.length / 3, uv = new Float32Array(n * 2), [mw, mh] = metres;
  for (let i = 0; i < n; i++) {
    const x = pos[3 * i], y = pos[3 * i + 1], z = pos[3 * i + 2];
    if (wall) {
      const alongY = Math.abs(nrm[3 * i]) > Math.abs(nrm[3 * i + 1]);
      uv[2 * i] = (alongY ? y : x) / mw; uv[2 * i + 1] = z / mh;
    } else { uv[2 * i] = x / mw; uv[2 * i + 1] = y / mh; }
  }
  return uv;
}

// --- drawing ------------------------------------------------------------------------------------
function rows(p: PatternDef, W: number, c: HTMLCanvasElement): void {
  const g = c.getContext('2d')!;
  g.fillStyle = p.gap!; g.fillRect(0, 0, W, W);
  const cols = Math.max(1, Math.round((p.rows! * p.size![1]) / p.size![0])) || 1;
  const rh = W / p.rows!, cw = W / cols, e = Math.min(1.5 * W / 1024, cw * 0.08), ey = p.rows === 1 ? 0 : e;
  let seed = 23;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let r = 0; r < p.rows!; r++) {
    const shift = (r % 2) * p.offset! * cw, shade = Array.from({ length: cols }, () => p.colors![Math.floor(rnd() * p.colors!.length)]);
    for (let k = -1; k <= cols; k++) {
      g.fillStyle = shade[(k + cols) % cols];
      g.fillRect(k * cw + shift + e, r * rh + ey, cw - 2 * e, rh - 2 * ey);
      if (p.shade) { g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(k * cw + shift + e, r * rh + rh * 0.62, cw - 2 * e, rh * 0.38 - ey); }
    }
  }
}

/** The pattern drawn on a square canvas (a tile of `patternMetres`). `size` overrides the pixel size. */
export function patternCanvas(p: PatternDef, fine = true, size?: number): HTMLCanvasElement {
  const W = size ?? (p.draw === 'herringbone' && fine ? 1024 : fine && !p.draw ? 1024 : 512), c = document.createElement('canvas');
  c.width = c.height = W;
  if (!p.draw) { rows(p, W, c); return c; }
  const g = c.getContext('2d')!;
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  if (p.draw === 'planks') {
    const rh = W / p.rows!;
    g.fillStyle = p.gap!; g.fillRect(0, 0, W, W);
    for (let r = 0; r < p.rows!; r++) {
      const joints = [rnd() * W * 0.5, W * 0.5 + rnd() * W * 0.5];
      for (let k = 0; k < 2; k++) {
        const x0 = joints[k], len = k === 0 ? joints[1] - joints[0] : W - joints[1] + joints[0];
        const col = p.colors![Math.floor(rnd() * p.colors!.length)], lines: [number, string][] = [];
        for (let i = 0; i < 5; i++) lines.push([rnd() * (rh - 4) + 2, rnd() < 0.5 ? 'rgba(90,55,25,0.10)' : 'rgba(255,235,200,0.10)']);
        for (const ox of [0, -W]) {
          g.fillStyle = col; g.fillRect(x0 + ox + 1, r * rh + 1, len - 2, rh - 2);
          for (const [y, c2] of lines) { g.fillStyle = c2; g.fillRect(x0 + ox + 1, r * rh + y, len - 2, 1); }
        }
      }
    }
  } else if (p.draw === 'herringbone') {
    g.fillStyle = p.gap!; g.fillRect(0, 0, W, W);
    const n = 4, cw = W / (2 * n), N = 6 * n, sh = W / N, over = Math.ceil(cw / sh) + 1, e = W / 1024;
    for (let c2 = 0; c2 < 2 * n; c2++) {
      const x0 = c2 * cw, dir = c2 % 2 ? -1 : 1, shade = Array.from({ length: N }, () => p.colors![Math.floor(rnd() * p.colors!.length)]);
      for (let j = -over; j < N + over; j++) {
        const y0 = j * sh + (c2 % 2 ? sh / 2 : 0);
        g.fillStyle = shade[(j % N + N) % N];
        g.beginPath();
        g.moveTo(x0 + e, y0 + e); g.lineTo(x0 + cw - e, y0 + dir * cw + e);
        g.lineTo(x0 + cw - e, y0 + dir * cw + sh - e); g.lineTo(x0 + e, y0 + sh - e);
        g.closePath(); g.fill();
      }
    }
  } else if (p.draw === 'grass') {
    g.fillStyle = p.base || '#a3c088'; g.fillRect(0, 0, W, W);
    if (p.stripes) {
      g.fillStyle = 'rgba(255,255,230,0.07)';
      for (let k = 0; k < p.stripes; k += 2) g.fillRect(k * W / p.stripes, 0, W / p.stripes, W);
    }
    const pc = p.patches || ['150,186,120', '176,206,146'];
    const sc = p.specks || ['rgba(120,160,95,0.5)', 'rgba(190,215,160,0.45)', 'rgba(140,175,110,0.5)'];
    const wrap = (x: number, y: number, r: number, fn: (x: number, y: number) => void) => {
      for (const ox of [-W, 0, W]) for (const oy of [-W, 0, W]) if (x + ox > -r && x + ox < W + r && y + oy > -r && y + oy < W + r) fn(x + ox, y + oy);
    };
    for (let i = 0; i < 70; i++) {
      const x = rnd() * W, y = rnd() * W, r = 30 + rnd() * 70, c2 = pc[i % 2];
      wrap(x, y, r, (px, py) => {
        const gr = g.createRadialGradient(px, py, 0, px, py, r);
        gr.addColorStop(0, `rgba(${c2},0.35)`); gr.addColorStop(1, `rgba(${c2},0)`);
        g.fillStyle = gr; g.fillRect(px - r, py - r, 2 * r, 2 * r);
      });
    }
    for (let i = 0; i < 5000; i++) { g.fillStyle = sc[i % 3]; g.fillRect(rnd() * W, rnd() * W, 1.5, 2.5); }
  } else if (p.draw === 'gravel') {
    g.fillStyle = '#a39a8f'; g.fillRect(0, 0, W, W);
    const cols = ['#8c8378', '#b8afa4', '#7a7268', '#c4bcb2', '#968c80', '#ada398'];
    for (let i = 0; i < 2600; i++) {
      const x = rnd() * W, y = rnd() * W, r = 2 + rnd() * 4;
      g.fillStyle = cols[i % cols.length];
      for (const [ox, oy] of [[0, 0], [W, 0], [-W, 0], [0, W], [0, -W]]) { g.beginPath(); g.ellipse(x + ox, y + oy, r, r * 0.75, rnd() * 3, 0, 7); g.fill(); }
    }
  } else if (p.draw === 'lattice') {
    g.fillStyle = '#3a3e42'; g.fillRect(0, 0, W, W);
    g.strokeStyle = '#aeb3b7'; g.lineWidth = 22;
    for (let k = -4; k <= 8; k++) {
      g.beginPath(); g.moveTo(k * 128, 0); g.lineTo(k * 128 + W, W); g.stroke();
      g.beginPath(); g.moveTo(k * 128, W); g.lineTo(k * 128 + W, 0); g.stroke();
    }
  }
  return c;
}

const textures = new Map<string, THREE.CanvasTexture>();
const key = (p: PatternDef, fine: boolean) => `${p.id}|${p.colors?.[0] ?? ''}|${fine}`;

/** The repeating texture for a pattern (shared between materials of the same pattern and colour). */
export function patternTexture(p: PatternDef, fine = true): THREE.CanvasTexture {
  const k = key(p, fine);
  let t = textures.get(k);
  if (!t) {
    t = new THREE.CanvasTexture(patternCanvas(p, fine));
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = fine ? 8 : 4;
    textures.set(k, t);
  }
  return t;
}

/** The pattern a three.js material (extras pattern, colour, scale in its userData) shows: the definition and its texture;
 *  null without a pattern or without a canvas (tests, workers). */
export function patternOfMaterial(mat: { userData: Record<string, any>; color: THREE.Color }): { def: PatternDef; metres: [number, number]; texture: THREE.CanvasTexture | null } | null {
  const id = mat.userData.pattern;
  const def = patternFor(id, '#' + mat.color.getHexString());
  if (!def) return null;
  const metres = patternMetres(def, Number(mat.userData.scale) > 0 ? Number(mat.userData.scale) : 1);
  return { def, metres, texture: typeof document === 'undefined' ? null : patternTexture(def) };
}

// --- the vector plan: room fills as SVG patterns -----------------------------------------------------
const planUrls = new Map<string, string>();

/** The plan's markup (planDrawing) with each room's fill drawn in its floor's pattern, in metres. `floor` is the
 *  Floor from the build, `custom` the house's materials. Rooms without a patterned floor keep their fill. */
export function planPatterns(markup: string, rooms: { floor?: string | null }[], custom: Record<string, any> = {}): string {
  if (typeof document === 'undefined') return markup;
  const defs: string[] = [];
  const out = markup.replace(/<path data-room-index="(\d+)"([^>]*?) fill="[^"]*"\/>/g, (all, i: string, rest: string) => {
    const ref = rooms[+i]?.floor;
    if (!ref) return all;
    const spec = custom[ref], like = spec?.like ?? ref;
    const id = spec?.pattern ?? (patternDef(like) ? like : undefined);
    const color = spec?.color ?? undefined;
    const def = id ? (color ? patternFor(id, color) : patternDef(id)) : undefined;
    if (!def || def.wall) return all;
    const m = patternMetres(def, Number(spec?.scale) > 0 ? Number(spec.scale) : 1);
    const k = `${def.id}|${def.colors?.[0]}`;
    let url = planUrls.get(k);
    if (!url) { url = patternCanvas(def, false, 256).toDataURL('image/png'); planUrls.set(k, url); }
    const pid = `pp-${def.id}-${(def.colors?.[0] ?? '').slice(1)}-${m[0]}`;
    if (!defs.some(x => x.includes(`id="${pid}"`)))
      // the plan is drawn mirrored (scale 1 -1): the image is flipped back
      defs.push(`<pattern id="${pid}" patternUnits="userSpaceOnUse" width="${m[0]}" height="${m[1]}"><image href="${url}" width="${m[0]}" height="${m[1]}" preserveAspectRatio="none" transform="translate(0 ${m[1]}) scale(1 -1)"/></pattern>`);
    return `<path data-room-index="${i}"${rest} fill="url(#${pid})"/>`;
  });
  return defs.length ? out.replace('<g transform="scale(1 -1)">', `<defs>${defs.join('')}</defs><g transform="scale(1 -1)">`) : out;
}

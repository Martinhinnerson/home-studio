// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// The patterns of floors, walls and roofs, drawn on a canvas as textures.
import * as THREE from 'three';

// Floor patterns, drawn once on a canvas: [plank or tile width, height] in metres, colours
export const FLOOR_PATTERNS = {
  'Wood floor': { draw: 'planks', metres: [4.8, 2.24], rows: 16, colors: ['#c99b6a', '#c39363', '#cfa271', '#bd8d5d', '#c6975f'], gap: '#a87f54' },
  'Floor tiles': { size: [0.3, 0.3], rows: 12, colors: ['#d7dcdf', '#d2d7db', '#dde1e3'], gap: '#b9c0c5', offset: 0 },
  'Stone tiles': { size: [0.6, 0.3], rows: 12, colors: ['#9aa1a6', '#949ba0', '#a0a7ab'], gap: '#80878c', offset: 0 },
  'Decking': { draw: 'planks', metres: [8.0, 2.24], rows: 16, colors: ['#b98b5e', '#b08359', '#c09265', '#b58859'], gap: '#8a6846' },
  'Grass': { draw: 'grass', metres: [7.0, 7.0] },
  'Lawn': { draw: 'grass', metres: [12.0, 12.0], base: '#7ba35c', patches: ['104,144,76', '146,184,110'], specks: ['rgba(96,138,70,0.55)', 'rgba(170,204,128,0.45)', 'rgba(118,158,84,0.5)'], stripes: 8 },
  'Slabs': { size: [0.6, 0.6], rows: 6, colors: ['#cfccc5', '#c8c5be', '#d4d1ca', '#c3c0b9'], gap: '#9e9b95', offset: 0 },
  'Herringbone': { draw: 'herringbone', metres: [0.594, 0.594], colors: ['#c8955e', '#d2a26a', '#bf8a55', '#d8ad78', '#c4915a'], gap: '#9c7246' },
  'Decking grey': { draw: 'planks', metres: [8.0, 2.24], rows: 16, colors: ['#8f877c', '#857d72', '#978f84', '#7f776d'], gap: '#5f5850' },
  'Pavers': { size: [0.24, 0.16], rows: 18, colors: ['#c9c7c2', '#bfbdb8', '#d2d0cb', '#c4c1bb'], gap: '#a3a19c', offset: 0.5 },
  'Gravel': { draw: 'gravel', metres: [1.5, 1.5] },
  'Pavers herringbone': { draw: 'herringbone', metres: [0.6, 0.6], colors: ['#7d5a4c', '#73513f', '#86624f', '#6e4d40', '#7a5747'], gap: '#4f3a31' },
  // walls (wall: true maps the pattern upright on vertical faces): after the user's photos
  'Brick': { wall: true, size: [0.25, 0.075], rows: 40, colors: ['#ebe8e1', '#e3dfd7', '#efece6', '#dcd8cf'], gap: '#c3bfb6', offset: 0.5 },
  'Roof tiles': { wall: true, size: [0.3, 0.12], rows: 32, colors: ['#2c2e31', '#323539', '#2a2b2e'], gap: '#17181a', offset: 0.5, shade: true },
  'Fence': { wall: true, size: [0.11, 3.0], rows: 1, colors: ['#e9ebea', '#e2e4e3', '#eeefee'], gap: '#b5babd', offset: 0 },
  'Lattice': { wall: true, draw: 'lattice', metres: [1.0, 1.0] },
  'Wall tiles': { wall: true, size: [0.15, 0.075], rows: 40, colors: ['#f5f5f3', '#f1f1ee', '#f7f7f5'], gap: '#c9cccd', offset: 0.5 },
  'Panel white': { wall: true, size: [0.12, 3.0], rows: 1, colors: ['#f3f3f0', '#eeeeea', '#f6f6f3'], gap: '#c8ccce', offset: 0 },
  'Boards black': { wall: true, size: [0.14, 6.0], rows: 1, colors: ['#3a3e41', '#36393c', '#3e4245'], gap: '#1d1f21', offset: 0 },
  'Standing seam': { wall: true, size: [0.48, 30.0], rows: 1, colors: ['#2e3134', '#2b2e31', '#303336'], gap: '#151618', offset: 0 },
  'Boards': { wall: true, size: [0.1, 3.0], rows: 1, colors: ['#4d3d31', '#47382d', '#523f33'], gap: '#2c231c', offset: 0 },
  'Garage panel': { wall: true, size: [4.0, 0.16], rows: 8, colors: ['#6f7a86', '#6a7581', '#75808b'], gap: '#535c66', offset: 0.3 },
};

// Older houses name their materials in Swedish: the same patterns under those names
const MATERIAL_ALIASES = { 'Trägolv': 'Wood floor', 'Klinker': 'Floor tiles', 'Klinker entré': 'Stone tiles', 'Trall': 'Decking', 'Gräs': 'Lawn', 'Fiskben': 'Herringbone', 'Trall grå': 'Decking grey', 'Marksten': 'Pavers', 'Grus': 'Gravel', 'Marksten fiskben': 'Pavers herringbone', 'Fasad': 'Brick', 'Takpannor': 'Roof tiles', 'Staket': 'Fence', 'Spaljé': 'Lattice', 'Kakel': 'Wall tiles', 'Panel vit': 'Panel white', 'Plank': 'Boards', 'Garagepanel': 'Garage panel' };
for (const [old, name] of Object.entries(MATERIAL_ALIASES)) FLOOR_PATTERNS[old] = FLOOR_PATTERNS[name];
// The builder names a material's pattern in its extras (`pattern: wood_floor`, the English name in
// snake case); older models only have the material's name.
const PATTERN_IDS = Object.fromEntries(Object.keys(FLOOR_PATTERNS).map((k) => [k.toLowerCase().replace(/ /g, '_'), k]));
PATTERN_IDS.roof_seam = 'Standing seam';
export const patternName = (m) => (m.userData && m.userData.pattern ? PATTERN_IDS[m.userData.pattern] : FLOOR_PATTERNS[m.name] ? m.name : null);

export function patternTexture(p, fine) {
  if (!p.draw) return floorTexture(p, fine);
  const W = p.draw === 'herringbone' && fine ? 1024 : 512, c = document.createElement('canvas');
  c.width = c.height = W;
  const g = c.getContext('2d');
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  if (p.draw === 'planks') {                           // boards of random length, each its own shade, with a little grain
    const rh = W / p.rows;
    g.fillStyle = p.gap; g.fillRect(0, 0, W, W);
    for (let r = 0; r < p.rows; r++) {
      const joints = [rnd() * W * 0.5, W * 0.5 + rnd() * W * 0.5];          // two boards per row, wrapping round
      for (let k = 0; k < 2; k++) {
        const x0 = joints[k], len = k === 0 ? joints[1] - joints[0] : W - joints[1] + joints[0];
        const col = p.colors[Math.floor(rnd() * p.colors.length)], lines = [];
        for (let i = 0; i < 5; i++) lines.push([rnd() * (rh - 4) + 2, rnd() < 0.5 ? 'rgba(90,55,25,0.10)' : 'rgba(255,235,200,0.10)']);
        for (const ox of [0, -W]) {
          g.fillStyle = col; g.fillRect(x0 + ox + 1, r * rh + 1, len - 2, rh - 2);
          for (const [y, c2] of lines) { g.fillStyle = c2; g.fillRect(x0 + ox + 1, r * rh + y, len - 2, 1); }
        }
      }
    }
  } else if (p.draw === 'herringbone') {               // parquet: planks at 45° in two mirrored columns, half a plank apart
    // several zigzags before it repeats, each plank its own shade (the ones cut by an edge go on at the other)
    g.fillStyle = p.gap; g.fillRect(0, 0, W, W);
    const n = 4, cw = W / (2 * n), N = 6 * n, sh = W / N, over = Math.ceil(cw / sh) + 1, e = W / 1024;
    for (let c = 0; c < 2 * n; c++) {
      const x0 = c * cw, dir = c % 2 ? -1 : 1, shade = Array.from({ length: N }, () => p.colors[Math.floor(rnd() * p.colors.length)]);
      for (let j = -over; j < N + over; j++) {
        const y0 = j * sh + (c % 2 ? sh / 2 : 0);
        g.fillStyle = shade[(j + N) % N];
        g.beginPath();
        g.moveTo(x0 + e, y0 + e); g.lineTo(x0 + cw - e, y0 + dir * cw + e);
        g.lineTo(x0 + cw - e, y0 + dir * cw + sh - e); g.lineTo(x0 + e, y0 + sh - e);
        g.closePath(); g.fill();
      }
    }
  } else if (p.draw === 'grass') {                     // a mown lawn: soft lighter and darker patches and fine specks
    g.fillStyle = p.base || '#a3c088'; g.fillRect(0, 0, W, W);
    if (p.stripes) {                                   // mowing stripes: every other band a shade lighter
      g.fillStyle = 'rgba(255,255,230,0.07)';
      for (let k = 0; k < p.stripes; k += 2) g.fillRect(k * W / p.stripes, 0, W / p.stripes, W);
    }
    const pc = p.patches || ['150,186,120', '176,206,146'];
    const sc = p.specks || ['rgba(120,160,95,0.5)', 'rgba(190,215,160,0.45)', 'rgba(140,175,110,0.5)'];
    const wrap = (x, y, r, fn) => { for (const ox of [-W, 0, W]) for (const oy of [-W, 0, W]) if (x + ox > -r && x + ox < W + r && y + oy > -r && y + oy < W + r) fn(x + ox, y + oy); };
    for (let i = 0; i < 70; i++) {
      const x = rnd() * W, y = rnd() * W, r = 30 + rnd() * 70, c2 = pc[i % 2];
      wrap(x, y, r, (px, py) => {
        const gr = g.createRadialGradient(px, py, 0, px, py, r);
        gr.addColorStop(0, `rgba(${c2},0.35)`); gr.addColorStop(1, `rgba(${c2},0)`);
        g.fillStyle = gr; g.fillRect(px - r, py - r, 2 * r, 2 * r);
      });
    }
    for (let i = 0; i < 5000; i++) {
      g.fillStyle = sc[i % 3];
      g.fillRect(rnd() * W, rnd() * W, 1.5, 2.5);
    }
  } else if (p.draw === 'gravel') {                           // pebbles: many small dots in earthy greys
    g.fillStyle = '#a39a8f'; g.fillRect(0, 0, W, W);
    const cols = ['#8c8378', '#b8afa4', '#7a7268', '#c4bcb2', '#968c80', '#ada398'];
    for (let i = 0; i < 2600; i++) {
      const x = rnd() * W, y = rnd() * W, r = 2 + rnd() * 4;
      g.fillStyle = cols[i % cols.length];
      for (const [ox, oy] of [[0, 0], [W, 0], [-W, 0], [0, W], [0, -W]]) {      // wrap at the edges
        g.beginPath(); g.ellipse(x + ox, y + oy, r, r * 0.75, rnd() * 3, 0, 7); g.fill();
      }
    }
  } else if (p.draw === 'lattice') {                   // diagonal slats over a dark gap
    g.fillStyle = '#3a3e42'; g.fillRect(0, 0, W, W);
    g.strokeStyle = '#aeb3b7'; g.lineWidth = 22;
    for (let k = -4; k <= 8; k++) {
      g.beginPath(); g.moveTo(k * 128, 0); g.lineTo(k * 128 + W, W); g.stroke();
      g.beginPath(); g.moveTo(k * 128, W); g.lineTo(k * 128 + W, 0); g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = fine ? 8 : 4;
  t.userData = { metres: p.draw === 'herringbone' ? p.metres.map((v) => v * 4) : p.metres };
  return t;
}

// A pattern in another colour: every colour of it moved by how the material's colour differs from
// the pattern's main colour (in linear light, per channel), so the shades between tiles stay.
export function recolor(p, target) {
  const base = new THREE.Color(p.colors[0]);
  const f = [target.r / Math.max(base.r, 0.01), target.g / Math.max(base.g, 0.01), target.b / Math.max(base.b, 0.01)];
  const move = (h) => { const c = new THREE.Color(h); c.setRGB(Math.min(1, c.r * f[0]), Math.min(1, c.g * f[1]), Math.min(1, c.b * f[2])); return '#' + c.getHexString(); };
  return { ...p, colors: p.colors.map(move), gap: p.gap ? move(p.gap) : p.gap };
}

// Tiles, bricks and boards in rows. The shades are shuffled over about 3 m: in a fixed order, or over a
// shorter piece, they line up into stripes on a large wall. One row = boards, without joints across them.
function floorTexture(p, fine) {
  const W = fine ? 1024 : 512, H = W, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = p.gap; g.fillRect(0, 0, W, H);
  const cols = Math.max(1, Math.round((p.rows * p.size[1]) / p.size[0])) || 1;
  const rh = H / p.rows, cw = W / cols, e = Math.min(1.5 * W / 1024, cw * 0.08), ey = p.rows === 1 ? 0 : e;
  let seed = 23;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let r = 0; r < p.rows; r++) {
    const shift = (r % 2) * p.offset * cw, shade = Array.from({ length: cols }, () => p.colors[Math.floor(rnd() * p.colors.length)]);
    for (let k = -1; k <= cols; k++) {
      g.fillStyle = shade[(k + cols) % cols];          // one cut by the edge goes on at the other side
      g.fillRect(k * cw + shift + e, r * rh + ey, cw - 2 * e, rh - 2 * ey);
      if (p.shade) { g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(k * cw + shift + e, r * rh + rh * 0.62, cw - 2 * e, rh * 0.38 - ey); }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = fine ? 8 : 4;
  t.userData = { metres: [cols * p.size[0], p.rows * p.size[1]] };    // how many metres one texture covers
  return t;
}

// Boards, tiles, bricks and roofs for photos (#823), drawn as heights and shades and used with the material's own colour:
// one square picture that repeats, its size on the wall in metres.
import { greyPixels, normalMap, random, tileNoise, writePng } from './image.ts';

export interface Surface { /** metres one picture covers, across and up */ size: [number, number]; color: Uint8Array; normal: Uint8Array; /** its mean light, 0..1 */ mean: number }
const N = 1024;
type Cell = { /** metres to the nearest edge */ edge: number; id: number; /** 0..1 across and up the piece */ u: number; v: number };
type Look = { size: [number, number]; cell: (x: number, y: number) => Cell; gap: number; depth: number; /** how different the pieces are */ vary: number; grain?: 'up' | 'across'; rough: number; lift?: (c: Cell) => number };

/** Pieces of w by h metres, each row moved `shift` of a piece; `n` by `rows` pieces make the picture. */
function laid(w: number, h: number, n: number, rows: number, shift: number): Pick<Look, 'size' | 'cell'> {
  return { size: [w * n, h * rows], cell: (x, y) => {
    const j = Math.floor(y / h), s = x / w + (j % 2) * shift, i = Math.floor(s), u = s - i, v = y / h - j;
    return { edge: Math.min(u * w, (1 - u) * w, rows > 1 || h < 3 ? Math.min(v, 1 - v) * h : 9), id: ((i % n) + n) % n + j * n, u, v };
  } };
}
const BOARD = { gap: 0.006, depth: 0.008, vary: 0.16, grain: 'up' as const, rough: 0.0006 };
const LOOKS: Record<string, Look> = {
  panel_white: { ...laid(0.12, 3, 12, 1, 0), ...BOARD, vary: 0.05 },
  boards_black: { ...laid(0.14, 3, 12, 1, 0), ...BOARD },
  boards: { ...laid(0.12, 3, 12, 1, 0), ...BOARD },
  fence: { ...laid(0.11, 3, 12, 1, 0), ...BOARD, gap: 0.012, vary: 0.08 },
  garage_panel: { ...laid(4, 0.16, 1, 10, 0), gap: 0.008, depth: 0.006, vary: 0, rough: 0 },
  roof_seam: { ...laid(0.48, 4, 4, 1, 0), gap: 0, depth: 0, vary: 0.03, rough: 0.0004, lift: (c) => 0.025 * Math.max(0, 1 - (c.edge / 0.014) ** 4) },
  roof_tiles: { ...laid(0.3, 0.34, 6, 6, 0.5), gap: 0.004, depth: 0.004, vary: 0.22, rough: 0.0006, lift: (c) => 0.022 * Math.sin(Math.PI * c.u) + 0.02 * (1 - c.v) },
  brick: { ...laid(0.25, 0.075, 8, 26, 0.5), gap: 0.006, depth: 0.006, vary: 0.3, rough: 0.001 },
  floor_tiles: { ...laid(0.3, 0.3, 4, 4, 0), gap: 0.003, depth: 0.002, vary: 0.05, rough: 0 },
  stone_tiles: { ...laid(0.6, 0.3, 3, 6, 0), gap: 0.003, depth: 0.002, vary: 0.12, rough: 0.0003 },
  wall_tiles: { ...laid(0.15, 0.075, 8, 16, 0.5), gap: 0.002, depth: 0.002, vary: 0.03, rough: 0 },
  slabs: { ...laid(0.6, 0.6, 4, 4, 0), gap: 0.006, depth: 0.006, vary: 0.14, rough: 0.0008 },
  pavers: { ...laid(0.24, 0.16, 8, 12, 0.5), gap: 0.004, depth: 0.005, vary: 0.24, rough: 0.0008 },
  wood_floor: { ...laid(2.4, 0.14, 1, 16, 0.37), gap: 0.001, depth: 0.001, vary: 0.2, grain: 'across', rough: 0.0002 },
  decking: { ...laid(4, 0.125, 1, 16, 0), gap: 0.005, depth: 0.01, vary: 0.2, grain: 'across', rough: 0.0006 },
};
LOOKS.decking_grey = LOOKS.decking!; LOOKS.pavers_herringbone = LOOKS.pavers!; LOOKS.herringbone = { ...LOOKS.wood_floor!, ...laid(0.6, 0.1, 4, 24, 0.5) };
const made = new Map<string, Surface>();

export const hasPattern = (id: unknown): id is string => typeof id === 'string' && id in LOOKS;

export function surface(id: string): Surface {
  const kept = made.get(id); if (kept) return kept;
  const p = LOOKS[id]!, [w, h] = p.size, shade = new Float32Array(N * N), height = new Float32Array(N * N), rnd = random(id.length * 131 + id.charCodeAt(0));
  const own = Float32Array.from({ length: 1024 }, () => 1 - p.vary * rnd());
  const grain = p.grain ? tileNoise(N, p.grain === 'up' ? 128 : 4, p.grain === 'up' ? 4 : 128, 3, 7) : tileNoise(N, 64, 64, 4, 7), stain = tileNoise(N, 3, 3, 4, 19);
  let sum = 0;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, c = p.cell((x + 0.5) / N * w, (1 - (y + 0.5) / N) * h), open = c.edge < p.gap / 2 ? 1 : 0;
    const round = Math.max(0, 1 - (c.edge - p.gap / 2) / 0.004);      // edges are never quite sharp
    height[i] = (p.lift?.(c) ?? 0) + (open ? -p.depth : -0.25 * p.depth * round * round) + grain[i]! * p.rough;
    shade[i] = open ? 0.25 : own[c.id % 1024]! * (0.93 + 0.07 * stain[i]!) * (1 + (p.grain ? 0.09 : 0.04) * grain[i]!);
    shade[i] = Math.max(0, Math.min(1, shade[i]!)); sum += shade[i]!;
  }
  const out = { size: p.size, color: writePng(N, N, greyPixels(shade)), normal: writePng(N, N, normalMap(N, height, w, h)), mean: sum / (N * N) };
  made.set(id, out);
  return out;
}

const once = <T>(make: () => T) => { let v: T | undefined; return () => (v ??= make()); };
/** Small waves: 6 metres of water. */
export const ripples = once(drawRipples);
function drawRipples(): { size: number; normal: Uint8Array } {
  const h = tileNoise(N, 14, 14, 4, 3), size = 6;
  for (let i = 0; i < h.length; i++) h[i]! *= 0.022;
  return { size, normal: writePng(N, N, normalMap(N, h, size, size)) };
}
/** Plaster, concrete and stone are not perfectly even. */
export const uneven = once(drawUneven);
function drawUneven(): { size: number; color: Uint8Array; normal: Uint8Array; mean: number } {
  const fine = tileNoise(N, 96, 96, 3, 5), wide = tileNoise(N, 3, 3, 5, 23), shade = fine.map((v, i) => 0.92 + 0.06 * wide[i]! + 0.02 * v), h = fine.map((v) => v * 0.0012);
  return { size: 3, color: writePng(N, N, greyPixels(shade)), normal: writePng(N, N, normalMap(N, h, 3, 3)), mean: 0.92 };
}

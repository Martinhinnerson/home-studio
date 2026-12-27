// Ready-made pieces to place in the editor (#797): a balcony or a porch roof on an outer wall (the Doors & windows
// tool's Balcony and Porch roof), and a carport on the plot (the Building tool's Carport). Each is one existing
// command with sensible defaults: balcony.add (src/core/ops/balcony.ts) or canopy.add (src/core/ops/canopy.ts, a roof
// on posts). No DOM: test/piece-logic.test.ts. The tools are in tool-pieces.ts, their Properties in panel-pieces.ts.
import type { House, Rect } from '../core/spec.ts';
import { hangOnWall } from '../core/ops/balcony.ts';
import { mainFloors } from '../core/outbuild.ts';
import type { EditCommand } from './commands.ts';

export type WallPiece = 'balcony' | 'porch';
export type Side = 'n' | 's' | 'e' | 'w';

/** The sizes a piece starts with, metres. */
export const PIECE_SIZE = {
  balcony: { width: 3, depth: 1.2 },
  porch: { width: 2.4, depth: 1.5, pitch: 12, overhang: 0.15, material: 'roof_seam' },
  carport: { width: 3, length: 5.5, eave: 2.3, overhang: 0.15, material: 'roof_seam' },
} as const;

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const r05 = (v: number) => Math.round(v * 20) / 20 + 0;
const OPPOSITE: Record<Side, Side> = { n: 's', s: 'n', e: 'w', w: 'e' };

/** A name not taken by another roof: `want`, else "want 2", "want 3" … */
export function freeRoofName(h: Pick<House, 'site'>, want: string): string {
  const used = new Set((h.site.roofs ?? []).map((r) => r.name.toLowerCase()));
  if (!used.has(want.toLowerCase())) return want;
  let n = 2;
  while (used.has(`${want} ${n}`.toLowerCase())) n++;
  return `${want} ${n}`;
}

export interface WallSpot { piece: WallPiece; rect: Rect; against: Side; cmd: EditCommand }

/** Where a piece put on wall `wallSrc` ("upper.walls[2]") at `u` (its place along the wall's axis: x on an east-west
 *  wall, y on a north-south one) goes: centred there, or over the door there, inside the wall. `why` when it cannot. */
export function wallPieceSpot(h: House, wallSrc: string, u: number, piece: WallPiece, name = 'Porch roof', size: { width?: number; depth?: number } = {}): WallSpot | { why: string } {
  const m = /^([^.\s]+)\.walls\[(\d+)\]$/.exec(wallSrc);
  const fi = m ? h.floors.findIndex((f) => f.id === m[1]) : -1;
  const fl = h.floors[fi], wi = Number(m?.[2]), w = fl?.walls[wi];
  if (!fl || !w) return { why: 'no-wall' };
  if (!w.outer) return { why: 'not-outer' };
  if (w.arc || (w.angle !== undefined && Math.abs(((w.angle % 90) + 90) % 90) > 1e-6)) return { why: 'not-straight' };
  const [a0, a1] = w.horiz ? [w.rect[0], w.rect[2]] : [w.rect[1], w.rect[3]], L = a1 - a0;
  const want = size.width ?? PIECE_SIZE[piece].width, depth = size.depth ?? PIECE_SIZE[piece].depth;
  const width = r05(Math.min(want, L));
  if (width < 0.5) return { why: 'too-short' };
  // over a door when the pointer is at one (a balcony door, the front door)
  const door = w.ops.find((o) => o.kind === 'door' && u >= o.a - 0.4 && u <= o.b + 0.4);
  const centre = door ? (door.a + door.b) / 2 : u;
  const offset = r3(Math.min(Math.max(0, r05(centre - width / 2) - a0), L - width));
  let hung: { rect: Rect; against: string };
  try { hung = hangOnWall(h, fi, wi, offset, width, depth); } catch { return { why: 'not-outer' }; }
  const against = hung.against as Side;
  if (piece === 'balcony') {
    return { piece, rect: hung.rect, against, cmd: { op: 'balcony.add', floor: fl.id, wall: wallSrc, offset, width, depth } as EditCommand };
  }
  // a lean-to: low away from the house, its high edge under the top of the floor's walls
  const { pitch, overhang, material } = PIECE_SIZE.porch;
  const rise = (depth + overhang) * Math.tan((pitch * Math.PI) / 180);
  const eave = r05(Math.min(2.5, Math.max(2.1, fl.height - 0.1 - rise)));
  return { piece, rect: hung.rect, against, cmd: { op: 'canopy.add', name, floor: fl.id, type: 'shed', rect: hung.rect, against, low: OPPOSITE[against], pitch, eave, overhang, material } as EditCommand };
}

/** A carport's rect, centred on `at`, its long side along x or y. */
export function carportRect(at: [number, number], along: 'x' | 'y' = 'y', size: { width?: number; length?: number } = {}): Rect {
  const w = size.width ?? PIECE_SIZE.carport.width, l = size.length ?? PIECE_SIZE.carport.length;
  const [dx, dy] = along === 'x' ? [l / 2, w / 2] : [w / 2, l / 2];
  return [r3(at[0] - dx), r3(at[1] - dy), r3(at[0] + dx), r3(at[1] + dy)];
}

/** canopy.add for a carport centred on `at` (site coordinates): a flat standing-seam roof on posts resting on the house's lowest
 *  floor, its eaves `PIECE_SIZE.carport.eave` above the garden, its posts on the garden. */
export function carportCommand(h: House, at: [number, number], name: string, along: 'x' | 'y' = 'y'): EditCommand | null {
  const fl = [...mainFloors(h.floors)].sort((a, b) => a.z - b.z)[0];
  if (!fl) return null;
  const { eave, overhang, material } = PIECE_SIZE.carport;
  return { op: 'canopy.add', name, floor: fl.id, type: 'flat', rect: carportRect(at, along), eave: r3(eave + (h.site.grade ?? 0) - fl.z), overhang, material } as EditCommand;
}

/** Rect `r` made `width` along the wall (or along x without one) and `depth` out of it (along y), its side on the
 *  wall kept where it is and its middle along the wall too; without `against` its middle stays. */
export function resizeRect(r: Rect, against: Side | null | undefined, width: number, depth: number): Rect {
  const [x0, y0, x1, y1] = r, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const out: Rect = against === 'n' ? [cx - width / 2, y1 - depth, cx + width / 2, y1]
    : against === 's' ? [cx - width / 2, y0, cx + width / 2, y0 + depth]
      : against === 'e' ? [x1 - depth, cy - width / 2, x1, cy + width / 2]
        : against === 'w' ? [x0, cy - width / 2, x0 + depth, cy + width / 2]
          : [cx - width / 2, cy - depth / 2, cx + width / 2, cy + depth / 2];
  return out.map(r3) as Rect;
}

/** A rect's width along the wall and its depth out of it (along x and y without a wall). */
export function rectSize(r: Rect, against: Side | null | undefined): { width: number; depth: number } {
  const dx = r3(r[2] - r[0]), dy = r3(r[3] - r[1]);
  return against === 'e' || against === 'w' ? { width: dy, depth: dx } : { width: dx, depth: dy };
}

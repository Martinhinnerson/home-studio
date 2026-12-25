// Whether furniture placed by the AI (#419) can stand where it was put: inside the room, not in a wall, not in other
// furniture, clear of doors' swings and ways through, and nothing tall in front of a window. Pure; the server checks
// each answer with it and the editor checks again against the house as it is when the person adds them. Zones come from
// the clearance geometry (src/app/ai-room-context.ts).
import { overlapArea, penetration, rotatedRect, type Poly } from './clearance.ts';
import type { LeftOutReason, Placement, RoomContext } from '../agent/task-protocol.ts';

type P2 = [number, number];
/** How far a footprint may reach into something before it counts, metres. */
const TOL = 0.02;
/** A share of a window's front this covered is blocked, as the layout check has it. */
const COVERED = 0.25;
/** Flat things that others stand on. */
export const FLAT = new Set(['rug']);
const SEATS = new Set(['chair']), SURFACES = new Set(['table', 'round_table', 'desk', 'island']);
/** A chair may be pushed this far under its table. */
const TUCK = 0.3;

function inside(poly: Poly, p: P2): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!, [xj, yj] = poly[j]!;
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** The footprint, a little inside its edges, sampled: every point in the room's outline (which may be L-shaped). */
function within(room: readonly Poly[], at: P2, w: number, d: number, rot: number): boolean {
  const a = rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const hw = Math.max(0, w / 2 - TOL), hd = Math.max(0, d / 2 - TOL);
  const nx = Math.max(2, Math.ceil(2 * hw / 0.1)), ny = Math.max(2, Math.ceil(2 * hd / 0.1));
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) {
    const x = -hw + 2 * hw * i / nx, y = -hd + 2 * hd * j / ny;
    const q: P2 = [at[0] + x * c - y * s, at[1] + x * s + y * c];
    if (!room.some((part) => inside(part, q))) return false;
  }
  return true;
}

const deeper = (a: Poly, b: Poly, than = TOL) => a.length > 2 && b.length > 2 && (penetration(a, b) ?? 0) > than;

export interface Placed { type: string; poly: Poly; z0: number; z1: number }

/** Why this one cannot be there, or null. `placed`: those accepted before it. */
export function fits(room: RoomContext, p: Placement, placed: readonly Placed[]): LeftOutReason | null {
  const [w, d, h] = p.size, poly = rotatedRect(p.at, w, d, p.rot), flat = FLAT.has(p.type);
  if (!within(room.outline, p.at, w, d, p.rot)) return 'outside';
  if (room.walls.some((wall) => deeper(poly, wall))) return 'wall';
  if (flat) return null;                                    // a rug may lie under anything and across a doorway
  const clash = (type: string, shape: Poly, z0: number, z1: number) =>
    z0 < h && z1 > 0 && deeper(poly, shape, (SEATS.has(p.type) && SURFACES.has(type)) || (SEATS.has(type) && SURFACES.has(p.type)) ? TUCK : TOL);
  if (room.things.some((t) => !t.flat && t.shape.some((s) => clash(t.type, s, t.z0, t.z1))) || placed.some((o) => !FLAT.has(o.type) && clash(o.type, o.poly, o.z0, o.z1))) return 'overlap';
  if (room.doors.some((door) => deeper(poly, door.swing) || deeper(poly, door.passage))) return 'door';
  if (room.windows.some((win) => h > win.sill + 0.05 && overlapArea(poly, win.zone) >= COVERED * Math.hypot(win.b[0] - win.a[0], win.b[1] - win.a[1]) * 0.3)) return 'window';
  return null;
}

/** Each placement in order against the room and the ones before it that fit. */
export function fitAll(room: RoomContext, items: readonly Placement[]): { ok: Placement[]; failed: { index: number; item: Placement; why: LeftOutReason }[] } {
  const ok: Placement[] = [], placed: Placed[] = [], failed: { index: number; item: Placement; why: LeftOutReason }[] = [];
  items.forEach((item, index) => {
    const why = fits(room, item, placed);
    if (why) { failed.push({ index, item, why }); return; }
    ok.push(item);
    placed.push({ type: item.type, poly: rotatedRect(item.at, item.size[0], item.size[1], item.rot), z0: 0, z1: item.size[2] });
  });
  return { ok, failed };
}

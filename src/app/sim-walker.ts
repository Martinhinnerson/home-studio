// Somebody made up on a round in a room (#967, sim-people.ts): the way, and the made-up radar of a house without one. No
// page and no panel here: the command line's pictures build the simulated house too (sim-things.ts).
import { SIM_PREFIX, isSimId } from '../core/sim-ids.ts';
import { clearIn, houseRadars, type Rect, type RoomShape, shapeOf, type TwinRadar } from '../core/radar.ts';
import type { House, P2 } from '../core/spec.ts';

const SPEED = 0.45;

/** A slow round inside a room: a middle and how far from it, east and north. Null for a room too small to walk in. */
export function roundIn(shape: RoomShape): { mid: P2; reach: P2 } | null {
  const margin = 0.6, least = 0.15;
  if (shape.points && shape.points.length > 2) {
    const xs = shape.points.map((p) => p[0]), ys = shape.points.map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, d = Math.max(...ys) - y0;
    let best: P2 | null = null, room = 0;
    for (let i = 1; i < 24; i++) for (let j = 1; j < 24; j++) { const p: P2 = [x0 + w * i / 24, y0 + d * j / 24], c = clearIn(p, shape); if (c > room + 1e-6) { best = p; room = c; } }
    return best && room - margin >= least ? { mid: best, reach: [room - margin, room - margin] } : null;
  }
  const size = (r: Rect) => (r[2] - r[0]) * (r[3] - r[1]), r = [...(shape.rects ?? [])].sort((a, b) => size(b) - size(a))[0];
  if (!r) return null;
  const reach: P2 = [(r[2] - r[0]) / 2 - margin, (r[3] - r[1]) / 2 - margin];
  return Math.min(...reach) >= least ? { mid: [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2], reach } : null;
}

/** The house as the preview builds it: with a made-up radar in its largest room when it has none. */
export function withSimPerson(house: House): House {
  if (houseRadars(house).some((r) => r.targets)) return house;
  let best: { fi: number; key: string; at: P2; size: number } | null = null;
  house.floors.forEach((f, fi) => {
    for (const r of f.rooms) { const way = roundIn(shapeOf(r)), size = way ? way.reach[0] * way.reach[1] : 0; if (way && size > (best?.size ?? 0)) best = { fi, key: r.key, at: way.mid, size }; }
  });
  if (!best) return house;
  const { fi, key, at } = best as { fi: number; key: string; at: P2 }, id = (k: string) => `sensor.${SIM_PREFIX}person_${k}`;
  const radar = { room: key, kind: 'mmwave', at, facing: 90, targets: [{ x: id('x'), y: id('y') }] };
  return { ...house, floors: house.floors.map((f, i) => (i === fi ? { ...f, motion: [...f.motion, radar] } : f)) };
}

/** Somebody made up on a round in one radar's room. */
export class Walker {
  walks: boolean;
  private angle = 0.6;
  readonly way: ReturnType<typeof roundIn>;
  constructor(readonly radar: TwinRadar, readonly label: string) {
    this.way = radar.targets?.length ? roundIn(radar.shape) : null;
    this.walks = !!this.way && !radar.targets!.some((k) => k.some(isSimId));
  }
  get id(): string { return this.radar.targets![0]![0]; }
  get at(): P2 | null { return this.walks && this.way ? [this.way.mid[0] + this.way.reach[0] * Math.cos(this.angle), this.way.mid[1] + this.way.reach[1] * Math.sin(this.angle)] : null; }
  step(seconds: number): void {
    if (!this.walks || !this.way) return;
    const [a, b] = this.way.reach, s = Math.hypot(a * Math.sin(this.angle), b * Math.cos(this.angle));
    this.angle = (this.angle + SPEED * seconds / Math.max(0.2, s)) % (2 * Math.PI);
  }
}

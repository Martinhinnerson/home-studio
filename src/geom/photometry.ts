// Photometry (G2, #257, first slice): light from point sources and LED strips onto a plane, in lux. Pure: no
// imports, no I/O. Direct light only (inverse square and cosine laws); no walls, reflections or daylight, so
// the numbers are a design aid, not a certified calculation.
//
// Units: metres, lumens (lm), candela (cd = lm/sr), lux (lx = lm/m²), angles in degrees at the API edge.
// Houses give lamps `lumens`, `kelvin`, `beam` (full angle at half intensity) and optionally `profile`:
// a built-in name (BUILTIN_PROFILES) or an inline table `[[angle°, cd], ...]` (angle from the optical axis,
// ascending, 0..180; relative or absolute values, rescaled to `lumens` when that is given).

export type V3 = [number, number, number];

const RAD = Math.PI / 180;

// ---- intensity distributions --------------------------------------------------------------------------

/** Candela by angle off the axis (radians). */
export type Candela = (theta: number) => number;

/** Relative candela tables of the built-in profiles (angle°, relative intensity). Axisymmetric. */
export const BUILTIN_PROFILES: Record<string, [number, number][]> = {
  'downlight-36': [[0, 1], [6, 0.97], [12, 0.82], [18, 0.5], [24, 0.18], [30, 0.04], [40, 0.005], [60, 0]],
  'downlight-60': [[0, 1], [10, 0.95], [20, 0.82], [30, 0.5], [40, 0.2], [50, 0.06], [60, 0.02], [90, 0]],
  // a wall washer is pointed at the ceiling/wall edge: most of its light leaves 35..55 degrees off the axis
  wallwasher: [[0, 0.35], [15, 0.5], [30, 0.85], [45, 1], [55, 0.8], [65, 0.3], [75, 0.05], [90, 0]],
};

/** Why a profile value is not usable, or null. */
export function profileProblem(p: unknown): string | null {
  if (typeof p === 'string') return BUILTIN_PROFILES[p] ? null : `unknown profile '${p}' (built in: ${Object.keys(BUILTIN_PROFILES).join(', ')})`;
  if (!Array.isArray(p) || p.length < 2) return 'a profile is a built-in name or a table [[angle, cd], ...] of at least 2 rows';
  let last = -1;
  for (const row of p) {
    if (!Array.isArray(row) || row.length !== 2 || !row.every((v) => typeof v === 'number' && Number.isFinite(v))) return 'profile rows are [angle, cd] numbers';
    if (row[0] < 0 || row[0] > 180) return 'profile angles are 0..180 degrees';
    if (row[0] <= last) return 'profile angles must be ascending';
    if (row[1] < 0) return 'profile candela cannot be negative';
    last = row[0];
  }
  return p.some((r) => r[1] > 0) ? null : 'a profile needs some light';
}

/** Linear interpolation in a table of [angle°, cd]; held at the last value beyond its end, the first before it. */
export function interpolate(table: [number, number][], thetaDeg: number): number {
  if (thetaDeg <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    if (thetaDeg <= table[i][0]) {
      const [a0, c0] = table[i - 1], [a1, c1] = table[i];
      return c0 + ((c1 - c0) * (thetaDeg - a0)) / (a1 - a0);
    }
  }
  return table[table.length - 1][1];
}

/** Total flux of an axisymmetric candela function, lm: 2π ∫ I(θ) sin θ dθ. */
export function flux(I: Candela): number {
  const n = 720, h = Math.PI / n;
  let s = 0;
  for (let i = 0; i < n; i++) { const t = (i + 0.5) * h; s += I(t) * Math.sin(t); }
  return 2 * Math.PI * s * h;
}

/** Cosine-power exponent n for a beam angle (full angle at half intensity): I = I0 cos^n θ, I(beam/2) = I0/2. */
export function beamExponent(beamDeg: number): number {
  const half = Math.min(Math.max(beamDeg, 1), 178) * RAD / 2;
  return Math.log(0.5) / Math.log(Math.cos(half));
}

export interface LightOptions {
  lumens?: number;
  /** full beam angle, degrees, at half the peak intensity. Without `profile` or `beam`: isotropic. */
  beam?: number;
  profile?: string | [number, number][];
}

/** The candela function of one fixture: its profile (rescaled to `lumens` when given), else the cosine-power
 *  fallback from `beam`, else isotropic. `lumens` defaults to 1000. */
export function candelaFunction(o: LightOptions): Candela {
  const lm = o.lumens ?? 1000;
  if (o.profile !== undefined) {
    const table = typeof o.profile === 'string' ? BUILTIN_PROFILES[o.profile] : o.profile;
    if (!table) throw new Error(`unknown profile '${String(o.profile)}'`);
    const raw: Candela = (t) => interpolate(table, t / RAD);
    const k = o.lumens === undefined && typeof o.profile !== 'string' ? 1 : lm / flux(raw);   // an inline table without lumens is absolute
    return (t) => raw(t) * k;
  }
  if (o.beam !== undefined) {
    const n = beamExponent(o.beam), i0 = (lm * (n + 1)) / (2 * Math.PI);
    return (t) => (t >= Math.PI / 2 ? 0 : i0 * Math.pow(Math.cos(t), n));
  }
  return () => lm / (4 * Math.PI);
}

// ---- sources and illuminance --------------------------------------------------------------------------

export interface PointSource {
  pos: V3;
  /** unit vector of the optical axis (a downlight: [0, 0, -1]) */
  aim: V3;
  candela: Candela;
}

export interface StripSource {
  /** polyline, metres */
  points: V3[];
  /** unit vector the strip faces (down [0,0,-1], up [0,0,1], out: horizontal) */
  aim: V3;
  /** lumens per metre */
  lmPerM: number;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Illuminance (lux) at `p` on a surface with unit normal `n` from one point source: E = I(θ) cos(α) / d². */
export function illuminancePoint(s: PointSource, p: V3, n: V3 = [0, 0, 1]): number {
  const v = sub(p, s.pos), d2 = dot(v, v);
  if (d2 < 1e-9) return 0;
  const d = Math.sqrt(d2);
  const cosAxis = Math.min(1, Math.max(-1, dot(s.aim, v) / d));
  const cosInc = -dot(n, v) / d;
  if (cosInc <= 0) return 0;
  return (s.candela(Math.acos(cosAxis)) * cosInc) / d2;
}

/** A strip as many small Lambertian emitters (I = I0 cos θ, I0 = Φ/π) along its polyline. `step`: segment length, m. */
export function stripEmitters(s: StripSource, step = 0.05): PointSource[] {
  const out: PointSource[] = [];
  for (let k = 0; k + 1 < s.points.length; k++) {
    const a = s.points[k], b = s.points[k + 1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const n = Math.max(1, Math.ceil(len / step));
    const lm = (s.lmPerM * len) / n, i0 = lm / Math.PI;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      out.push({ pos: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], aim: s.aim, candela: (th) => (th >= Math.PI / 2 ? 0 : i0 * Math.cos(th)) });
    }
  }
  return out;
}

export function illuminanceStrip(s: StripSource, p: V3, n: V3 = [0, 0, 1], step = 0.05): number {
  let e = 0;
  for (const q of stripEmitters(s, step)) e += illuminancePoint(q, p, n);
  return e;
}

export interface Scene { points: PointSource[]; strips: StripSource[] }

/** Lux at a point from everything in the scene. Strips are expanded once per call: use `sceneEmitters` for grids. */
export function illuminance(scene: Scene, p: V3, n: V3 = [0, 0, 1]): number {
  return emittersAt(sceneEmitters(scene), p, n);
}
export const sceneEmitters = (scene: Scene, step = 0.05): PointSource[] => [...scene.points, ...scene.strips.flatMap((s) => stripEmitters(s, step))];
export function emittersAt(list: PointSource[], p: V3, n: V3 = [0, 0, 1]): number {
  let e = 0;
  for (const s of list) e += illuminancePoint(s, p, n);
  return e;
}

// ---- room grid ----------------------------------------------------------------------------------------

export interface GridStats { min: number; avg: number; max: number; uniformity: number; samples: number }

/** Illuminance on a horizontal plane at `plane` m above the floor, over cell centres inside the room
 *  (`contains`) on a `step` m grid within `bounds` [x0, y0, x1, y1]. Uniformity = min / avg (EN 12464 U0). */
export function roomIlluminance(scene: Scene, room: { bounds: [number, number, number, number]; contains(p: [number, number]): boolean },
  o: { plane?: number; step?: number; stripStep?: number } = {}): GridStats {
  const plane = o.plane ?? 0, step = o.step ?? 0.2;
  const list = sceneEmitters(scene, o.stripStep);
  const [x0, y0, x1, y1] = room.bounds;
  let min = Infinity, max = 0, sum = 0, n = 0;
  for (let y = y0 + step / 2; y < y1; y += step) {
    for (let x = x0 + step / 2; x < x1; x += step) {
      if (!room.contains([x, y])) continue;
      const e = emittersAt(list, [x, y, plane]);
      min = Math.min(min, e); max = Math.max(max, e); sum += e; n++;
    }
  }
  if (!n) return { min: 0, avg: 0, max: 0, uniformity: 0, samples: 0 };
  const avg = sum / n;
  return { min, avg, max, uniformity: avg > 0 ? min / avg : 0, samples: n };
}

// ---- lamp fields (house format) -------------------------------------------------------------------------

export const STRIP_DIRS = ['up', 'down', 'out'] as const;

/** Why a lamp's lighting keys are not usable, or null. Checked when a house is normalized. */
export function lightingProblem(e: Record<string, unknown>): string | null {
  const pos = (k: string, lo: number, hi: number): string | null => {
    const v = e[k];
    if (v === undefined || v === null) return null;
    return typeof v === 'number' && Number.isFinite(v) && v > lo && v <= hi ? null : `${k} must be a number above ${lo} (at most ${hi}), got ${JSON.stringify(v)}`;
  };
  const bad = pos('lumens', 0, 1e6) ?? pos('lm_m', 0, 1e5) ?? pos('kelvin', 999, 20000) ?? pos('beam', 0, 180);
  if (bad) return bad;
  if (e.dir !== undefined && e.dir !== null && !(STRIP_DIRS as readonly unknown[]).includes(e.dir)) return `dir must be up, down or out, got ${JSON.stringify(e.dir)}`;
  if (e.profile !== undefined && e.profile !== null) { const p = profileProblem(e.profile); if (p) return p; }
  return null;
}

/** Approximate RGB (0..1) of a black-body colour temperature (Tanner Helland's fit, 1000..20000 K). */
export function kelvinToRgb(k: number): [number, number, number] {
  const t = Math.min(Math.max(k, 1000), 20000) / 100, c = (v: number) => Math.min(1, Math.max(0, v / 255));
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return [c(r), c(g), c(b)];
}

// ---- advisory targets ---------------------------------------------------------------------------------

/** Advisory average-illuminance targets on the work plane, lux [min, max]. Rooms are matched by key or name. */
export const ROOM_TARGETS: { match: RegExp; label: string; lux: [number, number] }[] = [
  { match: /kitchen|kök|kok/i, label: 'kitchen', lux: [300, 500] },
  { match: /bath|shower|wc|toilet|toalett|badrum|dusch/i, label: 'bathroom', lux: [200, 300] },
  { match: /office|study|kontor|arbets/i, label: 'office', lux: [300, 500] },
  { match: /living|vardagsrum|allrum|lounge/i, label: 'living', lux: [100, 150] },
  { match: /dining|matsal|matrum|matplats/i, label: 'dining', lux: [150, 200] },
  { match: /bed|sovrum/i, label: 'bedroom', lux: [100, 150] },
  { match: /hall|corridor|entr|vestibul|farstu/i, label: 'hallway', lux: [100, 150] },
  { match: /garage|storage|utility|laundry|tvätt|förråd/i, label: 'utility', lux: [100, 200] },
];

export function roomTarget(key: string, name: string): { label: string; lux: [number, number] } | null {
  const t = ROOM_TARGETS.find((r) => r.match.test(key) || r.match.test(name));
  return t ? { label: t.label, lux: t.lux } : null;
}

export type Advice = 'ok' | 'low' | 'high' | 'no-target';
export function advise(avg: number, target: { lux: [number, number] } | null): Advice {
  if (!target) return 'no-target';
  return avg < target.lux[0] ? 'low' : avg > target.lux[1] * 1.5 ? 'high' : 'ok';
}

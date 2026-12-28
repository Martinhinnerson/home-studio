// Rendering profiles (#272, roadmap G0): one definition of how good the 3D picture is, shared by the viewer
// (the HA card and Studio's Render), the CLI renders and the measurement suite. Three named profiles:
//
//   draft         fast and reproducible: fixed pixel ratio 1, no shadows, no SSAO, no environment light,
//                 no antialiasing, at most 30 frames a second. Agents' and the CLI's default.
//   studio        the everyday look (the card's old `quality: high`): soft shadows, SSAO, room environment.
//   presentation  for stills and showing off: a finer shadow map, more pixels, sharper textures at angles.
//
// The old quality names stay as aliases: low → draft, high/medium → studio; auto picks studio or draft by
// device (autoQuality in core.ts) and keeps stepping down while it runs. Budgets are in docs/rendering-profiles.md.
// Pure: no DOM, no three.js, so tests and the CLI import it directly.

export type RenderProfileName = 'draft' | 'studio' | 'presentation';
export const PROFILE_NAMES: readonly RenderProfileName[] = ['draft', 'studio', 'presentation'];

export interface RenderProfile {
  name: RenderProfileName;
  /** Highest device pixel ratio drawn; `fixedPixelRatio` ignores the screen's (reproducible output). */
  pixelRatioCap: number;
  fixedPixelRatio: boolean;
  /** The drawing buffer stays under this many pixels (a 4K screen draws no more than the eye gets). */
  pixelBudget: number;
  shadows: 'off' | 'basic' | 'soft';
  shadowMapSize: number;
  antialias: boolean;
  /** Screen-space ambient occlusion (GTAO post-processing). */
  ssao: boolean;
  /** Texture anisotropy wanted (capped by the GPU's maximum). */
  anisotropy: number;
  /** Pre-filtered room environment light (reflections, soft fill). */
  environment: boolean;
  maxFps: number;
  /** No frame-rate watch, no time-based effects in the CLI path (the same input gives the same image). */
  deterministic: boolean;
  /** Quality budgets on the reference device (docs/rendering-profiles.md): a run above them steps down. */
  budget: { frameMs: number; firstFrameMs: number; memoryMB: number };
}

export const PROFILES: Readonly<Record<RenderProfileName, Readonly<RenderProfile>>> = {
  draft: {
    name: 'draft', pixelRatioCap: 1, fixedPixelRatio: true, pixelBudget: 2e6,
    shadows: 'off', shadowMapSize: 0, antialias: false, ssao: false, anisotropy: 4, environment: false,
    maxFps: 30, deterministic: true, budget: { frameMs: 33, firstFrameMs: 1500, memoryMB: 100 },
  },
  studio: {
    name: 'studio', pixelRatioCap: 2, fixedPixelRatio: false, pixelBudget: 4e6,
    shadows: 'soft', shadowMapSize: 2048, antialias: true, ssao: true, anisotropy: 8, environment: true,
    maxFps: 60, deterministic: false, budget: { frameMs: 33, firstFrameMs: 2500, memoryMB: 500 },
  },
  presentation: {
    name: 'presentation', pixelRatioCap: 2, fixedPixelRatio: false, pixelBudget: 8e6,
    shadows: 'soft', shadowMapSize: 4096, antialias: true, ssao: true, anisotropy: 16, environment: true,
    maxFps: 60, deterministic: false, budget: { frameMs: 50, firstFrameMs: 4000, memoryMB: 700 },
  },
};

/** Old option names that still work: the card's `quality` and Studio's Graphics menu. `auto` is not a profile. */
export const PROFILE_ALIASES: Readonly<Record<string, RenderProfileName>> = {
  low: 'draft', medium: 'studio', high: 'studio', fast: 'draft', best: 'presentation',
};

/** A profile name from a profile or an alias (any case); null for auto, unknown or nothing. */
export function profileName(v: unknown): RenderProfileName | null {
  if (typeof v !== 'string') return null;
  const k = v.trim().toLowerCase();
  if ((PROFILE_NAMES as readonly string[]).includes(k)) return k as RenderProfileName;
  return PROFILE_ALIASES[k] ?? null;
}

export function profile(v: unknown, fallback: RenderProfileName = 'studio'): Readonly<RenderProfile> {
  return PROFILES[profileName(v) ?? fallback];
}

/** One profile down (draft stays draft). */
export function stepDown(name: RenderProfileName): RenderProfileName {
  return name === 'presentation' ? 'studio' : 'draft';
}

/** The WebGL capabilities a profile depends on (read from three's renderer.capabilities and extensions). */
export interface GpuCaps {
  maxTextureSize: number;
  /** Float or half-float colour render targets (SSAO's targets need them). */
  floatTargets: boolean;
  maxAnisotropy?: number;
}

/** Why `name` cannot run on a GPU with these caps, or null when it can. */
export function capsProblem(name: RenderProfileName, caps: GpuCaps): string | null {
  const p = PROFILES[name];
  if (p.shadowMapSize && caps.maxTextureSize < p.shadowMapSize) return `max texture size ${caps.maxTextureSize} < shadow map ${p.shadowMapSize}`;
  if (p.ssao && !caps.floatTargets) return 'no float render targets for SSAO';
  return null;
}

export interface ProfileChoice { profile: RenderProfileName; requested: RenderProfileName; reason: string | null }

/** Steps down until the caps fit; `reason` says why it stepped (null: as requested). */
export function fitCaps(requested: RenderProfileName, caps: GpuCaps): ProfileChoice {
  let name = requested, reason: string | null = null;
  for (let why = capsProblem(name, caps); why && name !== 'draft'; why = capsProblem(name, caps)) {
    reason = reason ? `${reason}; ${name}: ${why}` : `${name}: ${why}`;
    name = stepDown(name);
  }
  return { profile: name, requested, reason };
}

/** After the first frames: step down when their average is over 1.5 times the profile's frame budget. */
export function firstFramesVerdict(name: RenderProfileName, avgFrameMs: number): string | null {
  const b = PROFILES[name].budget.frameMs;
  if (name === 'draft' || !(avgFrameMs > 1.5 * b)) return null;
  return `${name}: first frames took ${avgFrameMs.toFixed(1)} ms on average (budget ${b} ms)`;
}

/** The pixel ratio a profile draws at for a screen ratio and a canvas size, within its pixel budget. */
export function pixelRatioFor(p: RenderProfile, devicePixelRatio: number, width: number, height: number): number {
  const want = p.fixedPixelRatio ? p.pixelRatioCap : Math.min(p.pixelRatioCap, devicePixelRatio || 1);
  if (!width || !height) return want;
  return Math.min(want, Math.max(0.75, Math.sqrt(p.pixelBudget / (width * height))));
}

// ------------------------------------------------------------------------------------------------ camera
// Shared camera semantics: house metres (x east, y north, z up), azimuth from north clockwise, polar from
// straight up, as CameraState in contract.ts. The same spec gives the same framing in every host.

export const CAMERA = {
  /** Vertical field of view (degrees) on a landscape screen; narrow screens widen it to keep the house in view. */
  fov: 25, maxFov: 70, near: 0.1, far: 200,
  /** The default 3/4 view: from the south-south-west, about 52° above the horizon (the editor viewport's focusBox direction). */
  azimuth: 197.75, polar: 37.67,
} as const;

/** Vertical field of view for a canvas aspect (width / height): 25° on landscape, wider on portrait phones. */
export function cameraFov(aspect: number): number {
  const a = aspect > 0 ? aspect : 1;
  return Math.min(CAMERA.maxFov, Math.max(CAMERA.fov, (2 * Math.atan(0.31 / a) * 180) / Math.PI));
}

/** The lens a person may choose (#832), degrees; `walk` is the normal one at eye height, CAMERA.fov the one round the house. */
export const LENS = { min: 10, max: 100, walk: 72 } as const;
const half = (deg: number) => Math.tan((deg * Math.PI) / 360);

/** The camera's angle with a lens, given as its angle on a landscape screen: a narrow canvas widens it as it does the normal one. */
export function lensFov(aspect: number, lens?: number | null): number {
  const base = cameraFov(aspect);
  if (!lens || lens === CAMERA.fov) return base;
  return Math.min(LENS.max, Math.max(LENS.min, (2 * Math.atan(half(base) * half(lens) / half(CAMERA.fov)) * 180) / Math.PI));
}
/** How many times as far away the camera stands with a lens as with the normal one, for the same size of what it looks at. */
export function lensDistance(aspect: number, lens?: number | null): number {
  const base = cameraFov(aspect), fov = lensFov(aspect, lens);
  return fov === base ? 1 : half(base) / half(fov);
}

export interface OrbitSpec { target: [number, number, number]; distance: number; azimuth: number; polar: number }

/** The camera position (house metres) for an orbit spec. */
export function orbitPosition(c: OrbitSpec): [number, number, number] {
  const az = (c.azimuth * Math.PI) / 180, pol = (c.polar * Math.PI) / 180, s = Math.sin(pol);
  return [c.target[0] + c.distance * s * Math.sin(az), c.target[1] + c.distance * s * Math.cos(az), c.target[2] + c.distance * Math.cos(pol)];
}

/** The 3/4 view that just fits a box (house metres) on a canvas of this aspect: every corner inside the frame,
 *  with `margin` (fraction) to spare. The direction is CAMERA.azimuth/polar unless given. */
export function frameBox(min: readonly number[], max: readonly number[], aspect: number,
  opts: { azimuth?: number; polar?: number; fov?: number; margin?: number } = {}): OrbitSpec {
  const azimuth = opts.azimuth ?? CAMERA.azimuth, polar = opts.polar ?? CAMERA.polar;
  const fov = opts.fov ?? cameraFov(aspect), tan = Math.tan((fov * Math.PI) / 360);
  const target: [number, number, number] = [0, 1, 2].map((i) => (min[i]! + max[i]!) / 2) as [number, number, number];
  const back = orbitPosition({ target: [0, 0, 0], distance: 1, azimuth, polar });
  // screen right = up(z) x back, screen up = back x right (unit vectors)
  const norm = (v: number[]) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
  const right = norm([-back[1], back[0], 0]);
  const up = norm([back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]]);
  const dot = (a: number[], b: number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  let distance = 0;
  for (const x of [0, 1]) for (const y of [0, 1]) for (const z of [0, 1]) {
    const p = [(x ? max[0]! : min[0]!) - target[0], (y ? max[1]! : min[1]!) - target[1], (z ? max[2]! : min[2]!) - target[2]];
    const span = Math.max(Math.abs(dot(p, right)) / (aspect > 0 ? aspect : 1), Math.abs(dot(p, up)));
    distance = Math.max(distance, dot(p, back) + span / tan);
  }
  return { target, distance: distance * (1 + (opts.margin ?? 0.04)), azimuth, polar };
}

/** Rough GPU memory (MB) of a profile's render targets for a canvas (CSS px) at a pixel ratio: the drawing buffer
 *  (colour + depth, 4x multisampled with antialias), the sun's shadow map, SSAO's half-float targets (ao.ts), and the pre-filtered environment. The model's own geometry and textures come on top (renderer.info). */
export function targetMemoryMB(p: RenderProfile, width: number, height: number, pixelRatio: number): number {
  const px = width * height * pixelRatio * pixelRatio;
  let bytes = px * 8 * (p.antialias ? 4 : 1) + (p.antialias ? px * 4 : 0);   // multisampled colour+depth, plus the resolve
  if (p.shadows !== 'off') bytes += p.shadowMapSize * p.shadowMapSize * 4 * 2;  // depth + the shadow's colour target
  if (p.ssao) bytes += px * (8 * 4 + 4 + 8 + 8) + (px / 4) * 4 * 3;          // 4x half-float + depth, resolve, rt2; GTAO's half-size targets
  if (p.environment) bytes += 256 * 256 * 6 * 8 * 1.5;                          // PMREM cube, half float, with mips
  return Math.round((bytes / 1048576) * 10) / 10;
}

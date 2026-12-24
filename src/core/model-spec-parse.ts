// parseModelSpec (#418): checks a piece of furniture described as parts (src/core/model-spec.ts). The input is
// untrusted (an AI may have written it): only plain data is read, everything is bounded, unknown keys are refused
// and a clean copy is returned. Problems name the part ("part 3 (cylinder): ...") so they can be fixed.

import { MODEL_CATEGORIES, MODEL_LIMITS, MODEL_ROLES, type ModelPart, type ModelSpec, type P2, type P3, type SpecMaterial, type SpecResult } from './model-spec.ts';

const SHAPES = ['box', 'cylinder', 'ellipsoid', 'turned', 'panel'] as const;
const PART_KEYS = ['shape', 'material', 'at', 'rot', 'repeat', 'mirror'];
const SHAPE_KEYS: Record<(typeof SHAPES)[number], string[]> = {
  box: ['size', 'round'], cylinder: ['size', 'top'], ellipsoid: ['size'], turned: ['profile'], panel: ['plane', 'points', 'thick'],
};
const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);
const MATERIAL_KEY = /^[A-Za-z0-9_-]{1,40}$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const MAX_PROBLEMS = 20;
/** the smallest side, thickness or height of a part, metres */
const THIN = 0.001;
const MAX = MODEL_LIMITS.max;

type Obj = Record<string, unknown>;
type Say = (message: string) => void;

const show = (v: unknown) => {
  const s = typeof v === 'string' ? JSON.stringify(v) : typeof v === 'number' || typeof v === 'boolean' || v === null || v === undefined ? String(v) : Array.isArray(v) ? 'a list' : `a ${typeof v}`;
  return s.length > 40 ? s.slice(0, 37) + '..."' : s;
};

/** A mapping of plain data: no class, accessor or prototype key; keys outside `known` are refused. */
function plain(v: unknown, what: string, say: Say, known?: readonly string[]): Obj | null {
  if (!v || typeof v !== 'object' || Array.isArray(v) || (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null)) {
    say(`${what} must be a mapping`);
    return null;
  }
  const out: Obj = Object.create(null);
  for (const k of Reflect.ownKeys(v)) {
    const d = Object.getOwnPropertyDescriptor(v, k)!;
    if (typeof k !== 'string' || FORBIDDEN.has(k)) { say(`${what}: the key ${show(String(k))} is not allowed`); continue; }
    if (!('value' in d)) { say(`${what}: '${k}' must be plain data`); continue; }
    if (known && !known.includes(k)) { say(`${what}: unknown key ${show(k)} (use ${known.join(', ')})`); continue; }
    if (d.value !== undefined && d.value !== null) out[k] = d.value;
  }
  return out;
}

function num(v: unknown, what: string, min: number, max: number, say: Say): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) { say(`${what} must be a number, not ${show(v)}`); return null; }
  if (v < min || v > max) { say(`${what} must be from ${min} to ${max}, not ${v}`); return null; }
  return v;
}

function tuple(v: unknown, what: string, names: string, min: number, max: number, say: Say): number[] | null {
  const n = names.split(', ').length;
  if (!Array.isArray(v) || v.length !== n) { say(`${what} must be [${names}]`); return null; }
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = num(v[i], `${what}[${i}]`, min, max, say);
    if (x === null) return null;
    out.push(x);
  }
  return out;
}

function text(v: unknown, what: string, max: number, say: Say): string | null {
  // eslint-disable-next-line no-control-regex
  if (typeof v !== 'string' || !v.trim() || v.length > max || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(v)) {
    say(`${what} must be text of 1 to ${max} characters`);
    return null;
  }
  return v.trim();
}

const cross = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const within = (a: P2, b: P2, p: P2) => p[0] >= Math.min(a[0], b[0]) - 1e-9 && p[0] <= Math.max(a[0], b[0]) + 1e-9 && p[1] >= Math.min(a[1], b[1]) - 1e-9 && p[1] <= Math.max(a[1], b[1]) + 1e-9;

function segmentsTouch(a: P2, b: P2, c: P2, d: P2): boolean {
  const o = (v: number) => (Math.abs(v) < 1e-12 ? 0 : Math.sign(v));
  const d1 = o(cross(c, d, a)), d2 = o(cross(c, d, b)), d3 = o(cross(a, b, c)), d4 = o(cross(a, b, d));
  if (d1 * d2 < 0 && d3 * d4 < 0) return true;
  return (d1 === 0 && within(c, d, a)) || (d2 === 0 && within(c, d, b)) || (d3 === 0 && within(a, b, c)) || (d4 === 0 && within(a, b, d));
}

/** Why an outline is not a simple polygon with an area, or null. */
function outlineProblem(p: P2[]): string | null {
  const n = p.length;
  for (let i = 0; i < n; i++) {
    const a = p[i], b = p[(i + 1) % n], c = p[(i + 2) % n];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-4) return `points ${i + 1} and ${((i + 1) % n) + 1} are the same (the outline closes itself; do not repeat the first point)`;
    if (Math.abs(cross(a, b, c)) < 1e-10 && (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) < 0) return `the outline doubles back on itself at point ${((i + 1) % n) + 1}`;
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;                     // neighbours
      if (segmentsTouch(p[i], p[i + 1], p[j], p[(j + 1) % n])) return `the outline crosses or touches itself (edges ${i + 1} and ${j + 1})`;
    }
  }
  let area = 0;
  for (let i = 0; i < n; i++) area += p[i][0] * p[(i + 1) % n][1] - p[(i + 1) % n][0] * p[i][1];
  if (Math.abs(area) / 2 < 1e-5) return 'the outline has no area';
  return null;
}

function points(v: unknown, what: string, least: number, say: Say, min: number, max: number, names: string): P2[] | null {
  if (!Array.isArray(v) || v.length < least || v.length > MODEL_LIMITS.points) { say(`${what} must be a list of ${least} to ${MODEL_LIMITS.points} [${names}] points`); return null; }
  const out: P2[] = [];
  for (let i = 0; i < v.length; i++) {
    const p = tuple(v[i], `${what}[${i}]`, names, min, max, say);
    if (!p) return null;
    out.push(p as P2);
  }
  return out;
}

function part(v: unknown, i: number, materials: Set<string>, problem: Say): { part: ModelPart; solids: number } | null {
  let ok = true;
  const shapeName = v && typeof v === 'object' ? Object.getOwnPropertyDescriptor(v, 'shape')?.value : undefined;
  const shape = SHAPES.find((s) => s === shapeName);
  const label = `part ${i + 1}${shape ? ` (${shape})` : ''}`;
  const say: Say = (m) => { ok = false; problem(`${label}: ${m}`); };
  const o = plain(v, 'the part', say, shape ? [...PART_KEYS, ...SHAPE_KEYS[shape]] : undefined);
  if (!o) return null;
  if (!shape) { say(`shape must be ${SHAPES.join(', ')}, not ${show(o.shape)}`); return null; }
  const out: Obj = { shape };
  if (typeof o.material !== 'string' || !materials.has(o.material)) say(`material ${show(o.material)} is not a key of materials (${[...materials].join(', ') || 'none are given'})`);
  else out.material = o.material;
  out.at = tuple(o.at, 'at', 'x, y, z', -MAX, MAX, say);
  if (o.rot !== undefined) out.rot = tuple(o.rot, 'rot', 'x, y, z', -3600, 3600, say);
  let solids = 1;
  if (o.repeat !== undefined) {
    const r = plain(o.repeat, 'repeat', say, ['count', 'step']);
    if (r) {
      const count = num(r.count, 'repeat.count', 1, MODEL_LIMITS.solids, say);
      const step = tuple(r.step, 'repeat.step', 'x, y, z', -MAX, MAX, say);
      if (count !== null && !Number.isInteger(count)) say('repeat.count is a whole number');
      else if (count !== null && step) { out.repeat = { count, step }; solids = count; }
    }
  }
  if (o.mirror !== undefined) {
    if (o.mirror !== 'x' && o.mirror !== 'y' && o.mirror !== 'xy') say(`mirror is x, y or xy, not ${show(o.mirror)}`);
    else { out.mirror = o.mirror; solids *= o.mirror === 'xy' ? 4 : 2; }
  }
  if (shape === 'box' || shape === 'cylinder' || shape === 'ellipsoid') out.size = tuple(o.size, 'size', 'width, depth, height', THIN, MAX, say);
  if (shape === 'box' && o.round !== undefined) out.round = num(o.round, 'round', 0, MAX / 2, say);
  if (shape === 'cylinder' && o.top !== undefined) out.top = num(o.top, 'top (the top width as a share of the bottom)', 0, 4, say);
  if (shape === 'turned') {
    const p = points(o.profile, 'profile', 2, say, -MAX, MAX, 'radius, height');
    if (p) {
      if (p.some(([r]) => r < 0 || r > MAX / 2)) say(`profile radii are from 0 to ${MAX / 2}`);
      else if (p.some((q, k) => k > 0 && q[1] < p[k - 1][1])) say('profile heights must go up (from the bottom to the top; the same height twice makes a step)');
      else if (p.some((q, k) => k > 0 && q[1] === p[k - 1][1] && q[0] === p[k - 1][0])) say('profile has the same point twice in a row');
      else if (p[p.length - 1][1] - p[0][1] < THIN) say('profile has no height');
      else if (!p.some(([r]) => r >= THIN)) say('profile has no width');
      else out.profile = p;
    }
  }
  if (shape === 'panel') {
    if (o.plane !== 'xy' && o.plane !== 'xz' && o.plane !== 'yz') say(`plane is xy, xz or yz, not ${show(o.plane)}`);
    else out.plane = o.plane;
    out.thick = num(o.thick, 'thick', THIN, MAX, say);
    const p = points(o.points, 'points', 3, say, -MAX, MAX, 'a, b');
    if (p) {
      const why = outlineProblem(p);
      if (why) say(why); else out.points = p;
    }
  }
  return ok ? { part: out as unknown as ModelPart, solids } : null;
}

export function parseModelSpec(value: unknown): SpecResult {
  const problems: string[] = [];
  const say: Say = (m) => { if (problems.length < MAX_PROBLEMS) problems.push(m); };
  const o = plain(value, 'the model', say, ['name', 'category', 'size', 'note', 'materials', 'parts']);
  if (!o) return { ok: false, problems };

  const name = text(o.name, 'name', MODEL_LIMITS.name, say);
  const category = MODEL_CATEGORIES.find((c) => c === o.category);
  if (!category) say(`category must be ${MODEL_CATEGORIES.join(', ')}, not ${show(o.category)}`);
  const size = tuple(o.size, 'size', 'width, depth, height', MODEL_LIMITS.min, MAX, say) as P3 | null;
  const note = o.note === undefined || o.note === '' ? undefined : text(o.note, 'note', MODEL_LIMITS.note, say);

  const materials: Record<string, SpecMaterial> = {};
  const names = new Set<string>();
  const m = plain(o.materials, 'materials', say);
  if (m) {
    const keys = Object.keys(m);
    if (!keys.length || keys.length > MODEL_LIMITS.materials) say(`materials must have 1 to ${MODEL_LIMITS.materials} entries`);
    else for (const k of keys) {
      if (!MATERIAL_KEY.test(k)) { say(`materials: ${show(k)} is not a name of letters, digits, _ and - (at most 40)`); continue; }
      names.add(k);                                              // a bad entry is said once, not again for every part
      const e = plain(m[k], `materials.${k}`, say, ['color', 'role', 'rough', 'metal']);
      if (!e) continue;
      if (typeof e.color !== 'string' || !COLOR.test(e.color)) say(`materials.${k}: color must be "#rrggbb", not ${show(e.color)}`);
      const role = MODEL_ROLES.find((r) => r === e.role);
      if (!role) say(`materials.${k}: role must be ${MODEL_ROLES.join(', ')}, not ${show(e.role)}`);
      const spec: SpecMaterial = { color: String(e.color).toLowerCase(), role: role! };
      for (const f of ['rough', 'metal'] as const) {
        if (e[f] === undefined) continue;
        const x = num(e[f], `materials.${k}.${f}`, 0, 1, say);
        if (x !== null) spec[f] = x;
      }
      materials[k] = spec;
    }
  }

  const parts: ModelPart[] = [];
  if (!Array.isArray(o.parts) || !o.parts.length || o.parts.length > MODEL_LIMITS.parts) {
    say(`parts must be a list of 1 to ${MODEL_LIMITS.parts} parts`);
  } else {
    let solids = 0;
    for (let i = 0; i < o.parts.length; i++) {
      const p = part(o.parts[i], i, names, say);
      if (p) { parts.push(p.part); solids += p.solids; }
    }
    if (solids > MODEL_LIMITS.solids) say(`the parts make ${solids} solids after repeat and mirror; the most is ${MODEL_LIMITS.solids}`);
  }

  if (problems.length) return { ok: false, problems };
  return { ok: true, spec: { name: name!, category: category!, size: size!, ...(note ? { note } : {}), materials, parts } };
}

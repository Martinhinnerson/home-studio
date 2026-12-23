// Spatial instructions for agents (P5, #314): circles, arrows and notes drawn on the model, each with its text, the
// camera it was drawn from, the objects it points at, its coordinates and the house revision. Project-local: a
// sidecar beside the house file (<house>.annotations.json), never part of the model. Pure: shared by the dev server,
// the CLI and the editor.
//
//   { version: 1, annotations: [{ id: "a1", kind: circle|arrow|note, text, color, floor, points: [[x, y, z], ...],
//     normal, camera: {position, target, fov?, ortho?}, view: plan|floor, revision, created, by, status: open|done,
//     targets: [{ ref, token, label }], pins: { <token>: TargetPin } }] }
//
// circle: [centre, a point on its rim]; arrow: [tail, head]; note: [where]. Metres, x east, y north, z up.
// A target is found again the way proposals find theirs (app/house-track.ts): by its own id, a room's key, or its
// unchanged content in the same parent. An object that is gone, or that cannot be told apart, is reported and never
// swapped for another one.
import { firstTree, findPinned, itemUid, nameOf, srcName, pinOf, type TargetPin, type Tree, type TrackedNode } from '../app/house-track.ts';
import { cameraOf } from '../core/views.ts';
import type { ViewCamera } from '../viewer/contract.ts';
import type { P3 } from './sketch.ts';

export const KINDS = ['circle', 'arrow', 'note'] as const;
export type AnnotationKind = (typeof KINDS)[number];
export interface AnnotationTarget { ref: string; token: string; label: string }
export interface Annotation {
  id: string; kind: AnnotationKind; text: string; color: string; floor: string; points: P3[]; normal: P3;
  camera: ViewCamera; view: 'plan' | 'floor'; revision: string; created: string; by: string; status: 'open' | 'done';
  targets: AnnotationTarget[]; pins: Record<string, TargetPin>;
}
export interface AnnotationFile { version: 1; annotations: Annotation[] }

export const MAX_ANNOTATIONS = 500, MAX_TEXT = 1000, MAX_TARGETS = 8;

export class AnnotationError extends Error {}

const r3 = (x: number) => Math.round(x * 1000) / 1000 + 0;
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 1e5;
const point3 = (v: unknown, what: string): P3 => {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(num)) throw new AnnotationError(`${what} must be three numbers`);
  return [r3(v[0]), r3(v[1]), r3(v[2])];
};
const NAME = /^[A-Za-z0-9_][A-Za-z0-9_ .:/[\]#'-]{0,159}$/;
const name = (v: unknown, what: string): string => {
  const s = String(v ?? '').trim();
  if (!NAME.test(s)) throw new AnnotationError(`bad ${what}: ${JSON.stringify(v)?.slice(0, 60)}`);
  return s;
};
const short = (v: unknown, what: string, max = 160): string => {
  if (typeof v !== 'string' || v.length > max) throw new AnnotationError(`${what} must be text of at most ${max} characters`);
  return v;
};
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

function cleanPin(v: unknown, at: string): TargetPin {
  if (!isObj(v)) throw new AnnotationError(`${at} must be an object`);
  const out: TargetPin = { list: short(v.list, `${at}.list`), fp: short(v.fp, `${at}.fp`), label: short(v.label, `${at}.label`) };
  if (v.id !== undefined) out.id = short(v.id, `${at}.id`);
  if (v.key !== undefined) out.key = short(v.key, `${at}.key`);
  if (v.parent !== undefined) out.parent = short(v.parent, `${at}.parent`, 400);
  return out;
}

/** A clean annotation; throws AnnotationError on anything malformed. */
export function cleanAnnotation(v: unknown): Annotation {
  if (!isObj(v)) throw new AnnotationError('an annotation must be an object');
  if (!KINDS.includes(v.kind)) throw new AnnotationError('kind must be circle, arrow or note');
  const text = typeof v.text === 'string' ? v.text.trim() : '';
  if (text.length > MAX_TEXT) throw new AnnotationError(`text must be at most ${MAX_TEXT} characters`);
  if (v.kind === 'note' && !text) throw new AnnotationError('a note needs its text');
  const color = String(v.color ?? '#ca391e');
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new AnnotationError('colour must be #rrggbb');
  if (!Array.isArray(v.points)) throw new AnnotationError('points must be a list');
  const points = v.points.map((p: unknown, i: number) => point3(p, `point ${i}`));
  if (points.length !== (v.kind === 'note' ? 1 : 2)) throw new AnnotationError(`a ${v.kind} needs ${v.kind === 'note' ? 'one point' : 'two points'}`);
  if (v.kind !== 'note' && Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1], points[1][2] - points[0][2]) < 0.01) {
    throw new AnnotationError(`draw a larger ${v.kind}`);
  }
  const normal = v.normal === undefined ? [0, 0, 1] as P3 : point3(v.normal, 'normal');
  const len = Math.hypot(...normal);
  if (len < 0.5 || len > 1.5) throw new AnnotationError('normal must be a unit vector');
  let camera: ViewCamera;
  try { camera = cameraOf(v.camera, 'camera'); } catch (e) { throw new AnnotationError((e as Error).message); }
  if (!Array.isArray(v.targets) || v.targets.length > MAX_TARGETS) throw new AnnotationError(`targets must be a list of at most ${MAX_TARGETS}`);
  if (!isObj(v.pins ?? {})) throw new AnnotationError('pins must be an object');
  const pins: Record<string, TargetPin> = {};
  for (const [k, p] of Object.entries(v.pins ?? {})) pins[short(k, 'pin token', 400)] = cleanPin(p, `pins[${k}]`);
  const targets = v.targets.map((t: unknown, i: number) => {
    if (!isObj(t)) throw new AnnotationError(`target ${i} must be an object`);
    const token = short(t.token, `target ${i} token`, 400);
    if (!pins[token]) throw new AnnotationError(`target ${i} has no pin`);
    return { ref: name(t.ref, `target ${i} ref`), token, label: short(t.label ?? t.ref, `target ${i} label`) };
  });
  return {
    id: name(v.id, 'id'), kind: v.kind, text, color: color.toLowerCase(), floor: name(v.floor, 'floor'), points,
    normal: normal.map((x) => r3(x / len)) as P3, camera, view: v.view === 'plan' || camera.ortho !== undefined ? 'plan' : 'floor',
    revision: short(v.revision, 'revision', 100), created: short(v.created ?? '', 'created', 40), by: name(v.by ?? 'owner', 'by'),
    status: v.status === 'done' ? 'done' : 'open', targets, pins,
  };
}

/** The file's annotations; an empty file or none at all is an empty list. */
export function parseAnnotations(text: string | null | undefined): AnnotationFile {
  if (!text || !text.trim()) return { version: 1, annotations: [] };
  let v: unknown;
  try { v = JSON.parse(text); } catch { throw new AnnotationError('the annotations file is not JSON'); }
  if (!isObj(v) || v.version !== 1 || !Array.isArray(v.annotations)) throw new AnnotationError('not a version 1 annotations file');
  if (v.annotations.length > MAX_ANNOTATIONS) throw new AnnotationError(`at most ${MAX_ANNOTATIONS} annotations`);
  return { version: 1, annotations: v.annotations.map(cleanAnnotation) };
}

export const annotationsText = (f: AnnotationFile) => JSON.stringify(f, null, 1) + '\n';

/** The sidecar beside a loose house file; in a project folder (project.yaml beside it), private/annotations.json. */
export function annotationsPath(house: string, projectFolder = false): string {
  if (projectFolder) return house.replace(/[^/\\]*$/, '') + 'private/annotations.json';
  return house.replace(/\.(ya?ml)$/i, '') + '.annotations.json';
}

/** The next free id: a1, a2, … (never reused while a higher one exists). */
export function nextId(f: AnnotationFile): string {
  const n = Math.max(0, ...f.annotations.map((a) => Number(/^a(\d+)$/.exec(a.id)?.[1] ?? 0)));
  return `a${n + 1}`;
}

// ---- targets --------------------------------------------------------------------------------------

const allNodes = function* (n: TrackedNode): Generator<TrackedNode> { yield n; for (const l of n.lists.values()) for (const c of l) yield* allNodes(c); };
/** What an editor or agent calls this entry: an item's uid, else its position (ground.walls[2]). */
const refOf = (tree: Tree, n: TrackedNode) => itemUid(tree, n) ?? srcName(tree, n);

function nodeOf(tree: Tree, ref: string): TrackedNode | undefined {
  for (const n of allNodes(tree.root)) if (n !== tree.root && (itemUid(tree, n) === ref || srcName(tree, n) === ref)) return n;
  return undefined;
}

/** The targets and pins of an annotation pointing at these objects (an item's uid, or a src like ground.walls[2]) in
 *  the house as it is now. A ref the house does not have is refused. */
export function pinTargets(raw: unknown, refs: string[]): { targets: AnnotationTarget[]; pins: Record<string, TargetPin> } {
  const tree = firstTree(raw);
  const targets: AnnotationTarget[] = [], pins: Record<string, TargetPin> = {};
  for (const ref of [...new Set(refs)].slice(0, MAX_TARGETS)) {
    const n = nodeOf(tree, ref);
    if (!n) throw new AnnotationError(`no ${ref} in the house`);
    for (let p: TrackedNode | undefined = n; p && p !== tree.root; p = p.parent) pins[p.token] = pinOf(tree, p);
    targets.push({ ref, token: n.token, label: nameOf(tree, n) });
  }
  return { targets, pins };
}

export type TargetState =
  | { ref: string; label: string; status: 'ok' | 'changed'; now: string; floor?: string }
  | { ref: string; label: string; status: 'missing' | 'ambiguous'; message: string };

/** Where each target of an annotation is in this house: found (maybe changed, maybe renumbered: `now`), or missing /
 *  ambiguous with the reason. Never another object in its place. */
export function resolveTargets(raw: unknown, a: Pick<Annotation, 'targets' | 'pins'>, tree = firstTree(raw)): TargetState[] {
  return a.targets.map((t) => {
    const f = findPinned(tree, a.pins, t.token);
    if ('error' in f) return { ref: t.ref, label: t.label, status: f.error, message: f.message };
    const floor = f.node.path[0] === 'floors' ? String((tree.raw as any).floors[f.node.path[1] as number]?.id) : undefined;
    return { ref: t.ref, label: t.label, status: f.changed ? 'changed' : 'ok', now: refOf(tree, f.node), ...(floor ? { floor } : {}) };
  });
}

// ---- description ----------------------------------------------------------------------------------

const m = (x: number) => (Math.round(x * 100) / 100).toString();
const at = (p: P3) => `x ${m(p[0])}, y ${m(p[1])}, z ${m(p[2])}`;

/** Where and what, in one line: "circle r 0.45 m at x 1, y 2, z 0 [ground]". */
export function describeShape(a: Pick<Annotation, 'kind' | 'points' | 'floor'>): string {
  const [p, q] = a.points;
  if (a.kind === 'circle') return `circle r ${m(Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]))} m at ${at(p)} [${a.floor}]`;
  if (a.kind === 'arrow') return `arrow from ${at(p)} to ${at(q)} [${a.floor}]`;
  return `note at ${at(p)} [${a.floor}]`;
}

export function describeTarget(t: TargetState): string {
  if (!('now' in t)) return `${t.ref}: ${t.status} (${t.message})`;
  return `${t.now}${t.now !== t.ref ? ` (was ${t.ref})` : ''}${t.status === 'changed' ? ': changed since' : ''}`;
}

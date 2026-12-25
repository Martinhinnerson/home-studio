// What a built house.glb costs to draw (#309, roadmap N6): draw calls, triangles, materials, textures and
// repeated geometry, in total, per floor and per category; and a verdict against a device profile
// (src/export/device-profiles.json) with the worst offenders and what would fix them.
// Reads only the GLB: its JSON chunk, the index and position bytes (to find repeats) and the image headers.
// No three.js and no DOM.

import { imageSize, textureBytes } from '../io/asset-inventory.ts';
import PROFILES from './device-profiles.json';

export type Category = 'walls' | 'furniture' | 'lamps' | 'trees' | 'site' | 'other';

export interface Totals { drawCalls: number; triangles: number; nodes: number }
export interface TextureInfo { name: string; width: number; height: number; bytes: number }

export interface CostNode {
  name: string;
  floor: string;                 // the floor root's key; "-" outside every floor
  category: Category;
  drawCalls: number;             // primitives: one draw call each
  triangles: number;
  interactive: boolean;          // bound to HA, clickable or named by twin.json / building.json: never merged
  repeat?: string;               // key of identical geometry + materials (same key = could be one instanced draw)
  materials: number[];           // material index per draw call
  merged?: number;               // a --profile build's merged static parts: how many
}

export interface RepeatGroup { name: string; count: number; drawCalls: number; triangles: number; category: Category; interactive: boolean }

export interface CostReport {
  bytes: number;
  totals: Totals & { materials: number; textures: number; textureBytes: number };
  byFloor: Record<string, Totals>;
  byCategory: Record<string, Totals>;
  textures: TextureInfo[];
  /** Texture count and memory by resolution ("2048x2048": {count, bytes}). */
  byResolution: Record<string, { count: number; bytes: number }>;
  /** The same geometry + materials drawn at least twice, most draw calls first. */
  repeats: RepeatGroup[];
  nodes: CostNode[];
}

export interface Profile { label: string; drawCalls: number; triangles: number; materials: number; textureMB: number; maxTexture: number;
  /** For --profile builds: merge static parts by material, simplify site objects with at least this many triangles at this cell size. */
  build: { merge: boolean; simplifyMinTriangles: number; simplifyCell: number } }

export const DEVICE_PROFILES = PROFILES.profiles as Record<string, Profile>;

/** Category of a node from its extras (role, uid) and name. */
export function categoryOf(extras: Record<string, unknown>, name: string): Category {
  const role = String(extras.role ?? ''), uid = String(extras.uid ?? '');
  if (role === 'lamp') return 'lamps';
  if (role === 'furniture') return 'furniture';
  if (/:(tree|hedge|bush|shrub)[:]/.test(uid) || /^(tree|hedge|bush|shrub|träd|häck|buske)/i.test(name) || /\btree\b/i.test(name)) return 'trees';
  if (['ground', 'ground_item', 'deck', 'retaining', 'terrain'].includes(role) || uid.startsWith('site:')) return 'site';
  if (['walls', 'wall_upper', 'facade', 'door', 'window', 'trim', 'floor', 'floor_layer', 'ceiling', 'ceiling_low', 'stairs', 'roof',
       'balcony', 'base_slab'].includes(role) || extras.room !== undefined) return 'walls';
  return 'other';
}

/** Anything the dashboard binds to Home Assistant, lets you tap, or finds by name: kept as its own node. */
export function isInteractive(extras: Record<string, unknown>, name: string, named?: Set<string>): boolean {
  if (named?.has(name)) return true;
  for (const k of ['entity_id', 'kind', 'element', 'room', 'alert', 'presence', 'floor', 'exterior', 'swing', 'stretch']) if (extras[k] !== undefined) return true;
  const role = String(extras.role ?? '');
  if (['door', 'walls', 'wall_upper', 'facade', 'window', 'trim', 'ground', 'floor', 'stairs', 'roof', 'ceiling', 'ceiling_low'].includes(role)) return true;
  // names the viewer looks for (src/viewer: core.ts, roles.ts, floor-patterns.ts): the ground, floors, doors, screens, chimneys
  return /^(Ground|Mark|Golv|Floor|Door|Dörr|Ytterdörr|Innerdörr|Screen|Skärm|Chimney|Skorsten)\b/.test(name);
}

/** Every string in twin.json / building.json: node names they refer to (doors' `object`, layers ...). */
export function namedIn(...docs: unknown[]): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === 'string') out.add(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  docs.forEach(walk);
  return out;
}

function fnv(h: number, b: Uint8Array): number {
  for (let i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 16777619) >>> 0; }
  return h;
}

/** Splits a GLB into its JSON and binary chunk. */
export function glbParts(b: Uint8Array): { json: any; bin?: Uint8Array } {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB file');
  let o = 12, json: any, bin: Uint8Array | undefined;
  while (o + 8 <= b.length) {
    const len = dv.getUint32(o, true), type = dv.getUint32(o + 4, true);
    const body = b.subarray(o + 8, o + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(body));
    else if (type === 0x004e4942 && !bin) bin = body;
    o += 8 + len;
  }
  if (!json) throw new Error('GLB without a JSON chunk');
  return { json, bin };
}

const add = (t: Totals, d: number, tr: number) => { t.drawCalls += d; t.triangles += tr; t.nodes++; };
const zero = (): Totals => ({ drawCalls: 0, triangles: 0, nodes: 0 });

/** The cost of drawing a GLB. `named`: node names twin.json / building.json refer to (they count as interactive). */
export function glbCost(bytes: Uint8Array, opts: { named?: Set<string> } = {}): CostReport {
  const { json, bin } = glbParts(bytes);
  const viewBytes = (i: number | undefined): Uint8Array => {
    const bv = i === undefined ? undefined : json.bufferViews?.[i];
    if (!bv || !bin) return new Uint8Array(0);
    return bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
  };
  const accBytes = (i: number | undefined): Uint8Array => {
    const a = i === undefined ? undefined : json.accessors?.[i];
    if (!a) return new Uint8Array(0);
    const v = viewBytes(a.bufferView), off = a.byteOffset ?? 0;
    return v.subarray(off);
  };
  // per mesh: primitives, triangles and a geometry key
  const meshInfo = (json.meshes ?? []).map((m: any) => {
    let tris = 0, h = 2166136261;
    for (const p of m.primitives ?? []) {
      const n = p.indices !== undefined ? json.accessors?.[p.indices]?.count ?? 0 : json.accessors?.[p.attributes?.POSITION]?.count ?? 0;
      const mode = p.mode ?? 4;
      tris += mode === 4 ? Math.floor(n / 3) : mode === 5 || mode === 6 ? Math.max(0, n - 2) : 0;
      h = fnv(h, accBytes(p.attributes?.POSITION)); h = fnv(h, accBytes(p.indices));
      h = fnv(h, new TextEncoder().encode(`|${p.material ?? -1}|${n}|`));
    }
    return { prims: (m.primitives ?? []).length, tris, key: h.toString(36), materials: (m.primitives ?? []).map((p: any) => p.material ?? -1) };
  });

  const nodes: CostNode[] = [];
  const byFloor: Record<string, Totals> = {}, byCategory: Record<string, Totals> = {};
  const totals = zero();
  const visit = (i: number, floor: string, parentCat: Category | null, parentInteractive: boolean, parentScale: number) => {
    const n = json.nodes?.[i];
    if (!n) return;
    const extras = n.extras ?? {};
    const name = String(n.name ?? '');
    const fl = extras.floor !== undefined ? String(extras.floor) : floor;
    const own = categoryOf(extras, name);
    const cat = own === 'other' && parentCat ? parentCat : own;
    const interactive = parentInteractive || (extras.floor === undefined && extras.exterior === undefined && isInteractive(extras, name, opts.named));
    const scale = parentScale * (n.scale ? Math.sign(n.scale[0] * n.scale[1] * n.scale[2]) : 1);
    if (n.mesh !== undefined && meshInfo[n.mesh]) {
      const mi = meshInfo[n.mesh];
      const c: CostNode = { name, floor: fl, category: cat, drawCalls: mi.prims, triangles: mi.tris, interactive,
        repeat: `${mi.key}${scale < 0 ? '-' : ''}`, materials: mi.materials, ...(typeof extras.merged === 'number' ? { merged: extras.merged } : {}) };
      nodes.push(c);
      add(totals, c.drawCalls, c.triangles);
      add(byFloor[fl] ??= zero(), c.drawCalls, c.triangles);
      add(byCategory[cat] ??= zero(), c.drawCalls, c.triangles);
    }
    for (const k of n.children ?? []) visit(k, fl, cat === 'other' ? parentCat : cat, interactive && extras.floor === undefined, scale);
  };
  const scene = json.scenes?.[json.scene ?? 0];
  for (const r of scene?.nodes ?? []) visit(r, '-', null, false, 1);

  const textures: TextureInfo[] = [];
  const byResolution: Record<string, { count: number; bytes: number }> = {};
  (json.images ?? []).forEach((im: any, i: number) => {
    const size = im.bufferView !== undefined ? imageSize(viewBytes(im.bufferView)) : undefined;
    const t = { name: String(im.name ?? im.uri ?? `image ${i}`), width: size?.width ?? 0, height: size?.height ?? 0, bytes: size ? textureBytes(size) : 0 };
    textures.push(t);
    const r = byResolution[`${t.width}x${t.height}`] ??= { count: 0, bytes: 0 };
    r.count++; r.bytes += t.bytes;
  });

  const groups = new Map<string, CostNode[]>();
  for (const c of nodes) if (c.repeat) { const g = groups.get(c.repeat); if (g) g.push(c); else groups.set(c.repeat, [c]); }
  const repeats: RepeatGroup[] = [];
  for (const g of groups.values()) if (g.length > 1) {
    repeats.push({ name: g[0].name.replace(/\.\d{3}$/, ''), count: g.length, drawCalls: g.length * g[0].drawCalls, triangles: g.length * g[0].triangles, category: g[0].category,
      interactive: g.some((n) => n.interactive) });
  }
  repeats.sort((a, b) => b.drawCalls - a.drawCalls || b.triangles - a.triangles);

  return {
    bytes: bytes.byteLength,
    totals: { ...totals, materials: (json.materials ?? []).length, textures: textures.length, textureBytes: textures.reduce((s, t) => s + t.bytes, 0) },
    byFloor, byCategory, textures, byResolution, repeats, nodes,
  };
}

// ---- verdicts ------------------------------------------------------------------------------------------------

export type Status = 'ok' | 'near' | 'over';
export interface Offender { name: string; floor: string; category: Category; drawCalls: number; triangles: number; share: number; fix: string }
export interface Verdict {
  profile: string;
  label: string;
  status: Status;
  checks: { metric: 'drawCalls' | 'triangles' | 'materials' | 'textureMB' | 'maxTexture'; value: number; budget: number; status: Status }[];
  offenders: Offender[];
}

const statusOf = (v: number, budget: number): Status => (v > budget ? 'over' : v > budget * 0.8 ? 'near' : 'ok');

/** How a report fares on a device profile: each budget, the five worst offenders and what would fix each. */
export function verdict(r: CostReport, profileName: string): Verdict {
  const p = DEVICE_PROFILES[profileName];
  if (!p) throw new Error(`unknown profile "${profileName}" (${Object.keys(DEVICE_PROFILES).join(', ')})`);
  const MB = 1024 * 1024;
  const biggest = r.textures.reduce((m, t) => Math.max(m, t.width, t.height), 0);
  const checks: Verdict['checks'] = [
    { metric: 'drawCalls', value: r.totals.drawCalls, budget: p.drawCalls, status: statusOf(r.totals.drawCalls, p.drawCalls) },
    { metric: 'triangles', value: r.totals.triangles, budget: p.triangles, status: statusOf(r.totals.triangles, p.triangles) },
    { metric: 'materials', value: r.totals.materials, budget: p.materials, status: statusOf(r.totals.materials, p.materials) },
    { metric: 'textureMB', value: Math.round((r.totals.textureBytes / MB) * 10) / 10, budget: p.textureMB, status: statusOf(r.totals.textureBytes / MB, p.textureMB) },
    { metric: 'maxTexture', value: biggest, budget: p.maxTexture, status: biggest > p.maxTexture ? 'over' : 'ok' },
  ];
  const status: Status = checks.some((c) => c.status === 'over') ? 'over' : checks.some((c) => c.status === 'near') ? 'near' : 'ok';

  // candidates: repeat groups (one line for all copies) and single nodes; scored by their share of both budgets
  const score = (d: number, t: number) => d / p.drawCalls + t / p.triangles;
  const inGroup = new Map<string, number>();
  for (const n of r.nodes) if (n.repeat) inGroup.set(n.repeat, (inGroup.get(n.repeat) ?? 0) + 1);
  const cands: Offender[] = [];
  for (const g of r.repeats) if (g.count >= 3) {
    cands.push({ name: `${g.name} ×${g.count}`, floor: '*', category: g.category, drawCalls: g.drawCalls, triangles: g.triangles, share: score(g.drawCalls, g.triangles),
      fix: g.interactive ? `${g.count} identical parts, each bound to HA or tappable: instancing in the viewer could draw them as ${g.drawCalls / g.count}`
        : `${g.count} copies of the same geometry: draw them instanced (${g.drawCalls} → ${g.drawCalls / g.count} draw calls)` });
  }
  // small static parts count as a group per floor and category: their cost is how many there are
  const statics = new Map<string, CostNode[]>();
  for (const n of r.nodes) {
    if (n.repeat && (inGroup.get(n.repeat) ?? 0) >= 3) continue;
    if (!n.interactive && n.merged === undefined && n.triangles <= 5000) {
      const k = `${n.floor}\u0000${n.category}`;
      const g = statics.get(k);
      if (g) g.push(n); else statics.set(k, [n]);
      continue;
    }
    cands.push({ name: n.name, floor: n.floor, category: n.category, drawCalls: n.drawCalls, triangles: n.triangles, share: score(n.drawCalls, n.triangles), fix: fixFor(n, p) });
  }
  for (const g of statics.values()) {
    const calls = g.reduce((s, n) => s + n.drawCalls, 0), tris = g.reduce((s, n) => s + n.triangles, 0);
    if (g.length < 4) { for (const n of g) cands.push({ name: n.name, floor: n.floor, category: n.category, drawCalls: n.drawCalls, triangles: n.triangles, share: score(n.drawCalls, n.triangles), fix: fixFor(n, p) }); continue; }
    const mats = new Set(g.flatMap((n) => n.materials)).size;
    cands.push({ name: `${g.length} static ${g[0].category} parts`, floor: g[0].floor, category: g[0].category, drawCalls: calls, triangles: tris, share: score(calls, tris),
      fix: `merge them by material: ${calls} → ${mats} draw calls${p.build.merge ? ' (--profile ' + profileName + ')' : ''}` });
  }
  cands.sort((a, b) => b.share - a.share);
  const offenders = cands.slice(0, 5).map((o) => ({ ...o, share: Math.round(o.share * 1000) / 10 }));
  for (const t of r.textures) if (Math.max(t.width, t.height) > p.maxTexture) {
    offenders.push({ name: `texture ${t.name}`, floor: '*', category: 'other', drawCalls: 0, triangles: 0, share: Math.round((t.bytes / MB / p.textureMB) * 1000) / 10,
      fix: `${t.width}×${t.height}: downsize to ${p.maxTexture} px (${Math.round(t.bytes / MB)} → ${Math.round(downsized(t, p.maxTexture) / MB)} MB)` });
  }
  offenders.sort((a, b) => b.share - a.share);
  return { profile: profileName, label: p.label, status, checks, offenders: offenders.slice(0, 5) };
}

function fixFor(n: CostNode, p: Profile): string {
  if (n.merged !== undefined) return `${n.merged} merged static parts, one draw call per material: fewer distinct materials would cut it further`;
  if (n.interactive && n.triangles > 2000) return 'bound to HA or tappable, so kept apart: use a simpler model for it';
  if (n.interactive) return 'bound to HA or tappable: kept apart';
  if (n.category === 'trees' && p.build.simplifyCell > 0 && n.triangles >= p.build.simplifyMinTriangles) return `tree or hedge: simplify (--profile, ${Math.round(p.build.simplifyCell * 100)} cm cells or coarser)`;
  if (n.triangles > 5000) return 'heavy static model: use a simpler model or simplify it';
  return 'static: merge with the floor\'s other static parts by material (--profile)';
}

/** Texture memory after limiting its larger side to `max` (keeping the aspect). */
export function downsized(t: TextureInfo, max: number): number {
  const s = Math.min(1, max / Math.max(t.width, t.height, 1));
  return textureBytes({ width: Math.max(1, Math.round(t.width * s)), height: Math.max(1, Math.round(t.height * s)) });
}

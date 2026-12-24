// Publish plan (E7, #245): compare a draft build with the deployed manifest. Pure: no I/O, no clock.
import { createHash } from 'node:crypto';

export interface PublishFile { path: string; size: number; sha256: string }
export interface ViewerRef { apiVersion: number; version: string }
export interface BuildManifest {
  format: 'home-studio-publish';
  version: string;                 // folder name: <buildId>-<6 hex of the file list>
  buildId: string;                 // the model pair's build id (twin.json build.id == house.glb extras.build.id)
  at: string;
  files: PublishFile[];
  bindings: string[];              // entity ids the twin binds
  /** Oldest viewer that reads this data. */
  requires: ViewerRef;
  /** The viewer bundle shipped in this same version (a matched pair), if any. */
  viewer?: ViewerRef;
  /** Files the house refers to that were not found when the draft was made. */
  missing?: string[];
}

export type Compat = 'ok' | 'pair' | 'blocked' | 'first';
export interface PublishPlan {
  draft: { version: string; buildId: string; files: number; bytes: number };
  deployed: { version: string; buildId: string; files: number; bytes: number } | null;
  files: { added: PublishFile[]; changed: { path: string; from: PublishFile; to: PublishFile }[]; removed: PublishFile[]; same: number };
  bindings: { added: string[]; removed: string[] };
  bytes: { total: number; delta: number; upload: number };
  compat: { status: Compat; requires: ViewerRef; deployedViewer: ViewerRef | null; reason: string };
  /** Bindings checked against Home Assistant's states before apply (#378), when the target could tell. */
  live?: LiveCheck;
  blocked: boolean;
  warnings: string[];
}

export interface LiveCheck { checked: number; missing: string[]; unavailable: string[] }

/** Which bound entities Home Assistant does not have, or has as `unavailable`, right now. */
export function liveCheck(bindings: string[], states: { entity_id: string; state: string }[]): LiveCheck {
  const by = new Map(states.map((s) => [s.entity_id, s.state]));
  const missing: string[] = [], unavailable: string[] = [];
  for (const e of [...new Set(bindings)].sort()) {
    const st = by.get(e);
    if (st === undefined) missing.push(e); else if (st === 'unavailable') unavailable.push(e);
  }
  return { checked: new Set(bindings).size, missing, unavailable };
}

export const sha256 = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex');

export function cmpVersion(a: string, b: string): number {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0), pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

/** Can the viewer that is (or will be) live read the draft's data? */
export function compatibility(draft: BuildManifest, deployed: BuildManifest | null): PublishPlan['compat'] {
  const requires = draft.requires, dv = deployed?.viewer ?? null;
  if (draft.viewer) {
    if (draft.viewer.apiVersion !== requires.apiVersion || cmpVersion(draft.viewer.version, requires.version) < 0)
      return { status: 'blocked', requires, deployedViewer: dv, reason: `the viewer shipped with the draft (${draft.viewer.version}) is older than the data needs (${requires.version}).` };
    return { status: 'pair', requires, deployedViewer: dv, reason: `published together with viewer ${draft.viewer.version}.` };
  }
  if (!deployed) return { status: 'first', requires, deployedViewer: null, reason: 'first deployment; no viewer to compare (ship one with --viewer).' };
  if (!dv) return { status: 'blocked', requires, deployedViewer: null, reason: 'the deployment has no viewer version recorded; ship the viewer with the data (--viewer).' };
  if (dv.apiVersion !== requires.apiVersion) return { status: 'blocked', requires, deployedViewer: dv, reason: `viewer API ${dv.apiVersion} cannot read data for API ${requires.apiVersion}; publish a matched viewer (--viewer).` };
  if (cmpVersion(dv.version, requires.version) < 0) return { status: 'blocked', requires, deployedViewer: dv, reason: `deployed viewer ${dv.version} is older than the ${requires.version} the data needs; publish a matched viewer (--viewer).` };
  return { status: 'ok', requires, deployedViewer: dv, reason: `deployed viewer ${dv.version} reads this data.` };
}

export function planPublish(draft: BuildManifest, deployed: BuildManifest | null, extra: { live?: LiveCheck; warnings?: string[] } = {}): PublishPlan {
  const old = new Map((deployed?.files ?? []).map((f) => [f.path, f]));
  const now = new Map(draft.files.map((f) => [f.path, f]));
  const added: PublishFile[] = [], changed: PublishPlan['files']['changed'] = [], removed: PublishFile[] = [];
  let same = 0;
  for (const f of draft.files) {
    const o = old.get(f.path);
    if (!o) added.push(f); else if (o.sha256 !== f.sha256) changed.push({ path: f.path, from: o, to: f }); else same++;
  }
  for (const f of deployed?.files ?? []) if (!now.has(f.path)) removed.push(f);
  const ob = new Set(deployed?.bindings ?? []), nb = new Set(draft.bindings);
  const sum = (fs: PublishFile[]) => fs.reduce((n, f) => n + f.size, 0);
  const compat = compatibility(draft, deployed);
  const warnings: string[] = [];
  for (const m of draft.missing ?? []) warnings.push(`missing asset: ${m} is referenced by the house but not found.`);
  if (deployed && !added.length && !changed.length && !removed.length) warnings.push('the draft is identical to the deployed version; nothing to publish.');
  if (deployed && [...ob].some((e) => !nb.has(e))) warnings.push('some entity ids are no longer bound; dashboards that use them will show nothing for them.');
  if (extra.live?.missing.length) warnings.push(`bound but not in Home Assistant: ${extra.live.missing.join(', ')}; the dashboard shows nothing for them.`);
  if (extra.live?.unavailable.length) warnings.push(`bound and unavailable in Home Assistant now: ${extra.live.unavailable.join(', ')}.`);
  warnings.push(...extra.warnings ?? []);
  return {
    draft: { version: draft.version, buildId: draft.buildId, files: draft.files.length, bytes: sum(draft.files) },
    deployed: deployed ? { version: deployed.version, buildId: deployed.buildId, files: deployed.files.length, bytes: sum(deployed.files) } : null,
    files: { added, changed, removed, same },
    bindings: { added: [...nb].filter((e) => !ob.has(e)).sort(), removed: [...ob].filter((e) => !nb.has(e)).sort() },
    bytes: { total: sum(draft.files), delta: sum(draft.files) - sum(deployed?.files ?? []), upload: sum(draft.files) },
    compat, ...(extra.live ? { live: extra.live } : {}), blocked: compat.status === 'blocked', warnings,
  };
}

/** The approval a person gives: a hash of exactly what the plan says will happen. */
export function planHash(plan: PublishPlan): string {
  return sha256(JSON.stringify(plan)).slice(0, 16);
}

export function planText(plan: PublishPlan): string {
  const kb = (n: number) => `${n < 0 ? '-' : n > 0 ? '+' : ''}${(Math.abs(n) / 1024).toFixed(1)} kB`;
  const L: string[] = [];
  L.push(`draft ${plan.draft.version} (${plan.draft.files} files, ${(plan.draft.bytes / 1024).toFixed(1)} kB)  ->  deployed ${plan.deployed ? plan.deployed.version : 'nothing'}`);
  for (const f of plan.files.added) L.push(`  + ${f.path}  ${f.size} B  ${f.sha256.slice(0, 8)}`);
  for (const f of plan.files.changed) L.push(`  ~ ${f.path}  ${f.from.size} -> ${f.to.size} B  ${f.from.sha256.slice(0, 8)} -> ${f.to.sha256.slice(0, 8)}`);
  for (const f of plan.files.removed) L.push(`  - ${f.path}  (missing from the draft)`);
  L.push(`  ${plan.files.same} unchanged; size ${kb(plan.bytes.delta)} against the deployment`);
  for (const e of plan.bindings.added) L.push(`  binding + ${e}`);
  for (const e of plan.bindings.removed) L.push(`  binding - ${e}`);
  if (!plan.bindings.added.length && !plan.bindings.removed.length) L.push('  bindings unchanged');
  if (plan.live) L.push(`  live check: ${plan.live.checked} bound, ${plan.live.missing.length} not in Home Assistant, ${plan.live.unavailable.length} unavailable`);
  L.push(`viewer: ${plan.compat.status}${plan.blocked ? ' (BLOCKED)' : ''}: ${plan.compat.reason}`);
  for (const w of plan.warnings) L.push(`warning: ${w}`);
  L.push(`plan hash: ${planHash(plan)}`);
  return L.join('\n');
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** A static page showing the plan (no scripts, no network). */
export function planPreviewHtml(plan: PublishPlan): string {
  return `<!doctype html><meta charset="utf-8"><title>Publish plan ${esc(plan.draft.version)}</title>
<style>body{font:14px system-ui;margin:2em;max-width:50em}pre{background:#f4f4f4;padding:1em;overflow:auto}.b{color:#b00}</style>
<h1>Publish ${esc(plan.draft.version)}</h1>${plan.blocked ? '<p class="b"><b>Blocked:</b> ' + esc(plan.compat.reason) + '</p>' : ''}
<pre>${esc(planText(plan))}</pre>`;
}

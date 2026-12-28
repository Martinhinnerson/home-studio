// Publish plan (E7, #245): compare a draft build with the deployed manifest. Pure: no I/O, no clock. The editor uses this part
// (drift.ts); what needs a hash is in publish-plan.ts, since `node:crypto` in a page is half a megabyte of stand-in (#787).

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
  /** Home Assistant only (#809): the stored versions this publish makes it remove, or why that cannot be said. */
  removes?: Removes;
  /** Home Assistant only (#813): the house's own files kept with the version, against the version shown now; `left`: named by
   *  the house and not kept. Absent: none, or an integration from before them */
  houseFiles?: { files: { path: string; size: number; sha256: string; how: 'same' | 'new' | 'changed' }[]; gone: string[]; left: { path: string; why: 'missing' | 'too-large' }[] };
  blocked: boolean;
  warnings: string[];
}

export interface StoredVersion { version: string; at: string | null }
export type Removes = { known: true; keep: number; versions: StoredVersion[] } | { known: false; why: string };
/** How many of the newest versions the integration keeps, besides the one shown and the one before it. MUST match KEEP in
 *  ha-home-studio custom_components/home_studio/studio.py, unless it reports its own (`keep` beside the versions). */
export const HA_KEEP = 3;

/** Which stored versions go when one more is published, by the integration's own rule (its prune()): the new one, the one
 *  shown until then and the newest `keep`, the new one counted, stay. `now` is only held against the versions' times. */
export function removedByPublish(info: { active: string | null; versions: StoredVersion[]; keep?: unknown }, now: Date): Removes {
  if (info.keep !== undefined && !(Number.isInteger(info.keep) && (info.keep as number) >= 0)) return { known: false, why: 'the integration keeps its versions by a rule this program does not know' };
  const keep = (info.keep as number | undefined) ?? HA_KEEP;
  // a version from the future (a clock that was wrong) stands before the new one, so the new one's place is not known
  const ahead = info.versions.find((v) => v.at && Date.parse(v.at) > now.getTime() + 60_000);
  if (ahead) return { known: false, why: `version ${ahead.version} has a later time than now (${ahead.at}), so their order after this publish is not known` };
  const text = (v: StoredVersion) => [v.at ?? '', v.version] as const;
  const old = [...info.versions].sort((a, b) => { const [x, m] = text(a), [y, n] = text(b); return x !== y ? (x < y ? 1 : -1) : m < n ? 1 : -1; });
  return { known: true, keep, versions: old.filter((v, i) => i + 1 >= keep && v.version !== info.active).map(({ version, at }) => ({ version, at })) };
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

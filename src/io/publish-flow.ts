// Publish flow (E7, #245): apply an approved plan to a target, verify, switch, roll back.
import { compatibility, liveCheck, planHash, planPublish, removedByPublish, sha256, type BuildManifest, type PublishFile, type PublishPlan, type ViewerRef } from '../core/publish-plan.ts';
import { usedEntities } from '../ha/match.ts';
import { HA_PUBLISH_FILES, isHaTarget, type AnyTarget, type HaTarget, type PublishTarget } from './publish-target.ts';
import { isPrivateName } from './project-deps.ts';

/** `code` changed: the plan that was approved is not the plan any more. */
export class PublishError extends Error { constructor(message: string, readonly code?: 'changed') { super(message); } }

/** `skipped`: referenced files left out because they are private, outside the folder or unsafe (#398).
 *  `houseText`: the house file, which a Home Assistant target stores with the build (as the panel does). */
export interface Draft { manifest: BuildManifest; files: Map<string, Uint8Array>; skipped?: string[]; houseText?: string }

export async function deployedManifest(t: AnyTarget, d?: Draft): Promise<BuildManifest | null> {
  if (isHaTarget(t)) return haDeployed(t, d);
  const a = await t.readActive();
  return a ? t.readManifest(a.version) : null;
}

export async function makePlan(t: AnyTarget, d: Draft): Promise<PublishPlan> {
  if (isHaTarget(t)) return haPlan(t, d);
  return planPublish(d.manifest, await deployedManifest(t));
}

// --- Home Assistant (#378): the integration stores, verifies, switches and prunes; we plan and approve ------

const dec = (b: Uint8Array) => new TextDecoder().decode(b);
/** JSON with sorted keys: the integration re-writes twin.json (drops `example`), so it is compared by content. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
const sameTwin = (a: Uint8Array, b: Uint8Array) => {
  try {
    const x = JSON.parse(dec(a)), y = JSON.parse(dec(b));
    delete x.example; delete y.example;
    return canonical(x) === canonical(y);
  } catch { return false; }
};
/** Every entity id a twin refers to. */
export const twinBindings = (twin: unknown): string[] => [...usedEntities(twin).keys()].sort();

/** The draft as Home Assistant takes it: the integration's files only (house.yaml from `houseText`); `left` the rest. */
export function haDraft(d: Draft, houseText?: string): Draft & { left: string[] } {
  const files = new Map<string, Uint8Array>(), left: string[] = [];
  for (const [p, b] of d.files) ((HA_PUBLISH_FILES as readonly string[]).includes(p) ? files.set(p, b) : left.push(p));
  if (houseText !== undefined) files.set('house.yaml', new TextEncoder().encode(houseText));
  const list: PublishFile[] = [...files].sort(([a], [b]) => a.localeCompare(b)).map(([path, b]) => ({ path, size: b.length, sha256: sha256(b) }));
  const { viewer: _viewer, ...m } = d.manifest;
  return { ...d, files, left, manifest: { ...m, files: list, version: `${m.buildId}-${sha256(JSON.stringify(list)).slice(0, 6)}` } };
}

async function haDeployed(t: HaTarget, d?: Draft, viewer?: ViewerRef | null): Promise<BuildManifest | null> {
  const info = await t.versions();
  const entry = info.active ? info.versions.find((v) => v.version === info.active) : undefined;
  if (!info.active || !entry) return null;
  const twinBytes = await t.houseFile('twin.json');
  let twin: Record<string, any> = {};
  try { twin = twinBytes ? JSON.parse(dec(twinBytes)) : {}; } catch { /* unreadable: no bindings known */ }
  const draftTwin = d?.files.get('twin.json');
  const files = Object.entries(entry.files).map(([path, f]) => {
    if (path === 'twin.json' && twinBytes && draftTwin && sameTwin(twinBytes, draftTwin)) return { path, size: draftTwin.length, sha256: sha256(draftTwin) };
    return { path, size: f.size, sha256: f.sha256 };
  }).sort((a, b) => a.path.localeCompare(b.path));
  const v = viewer === undefined ? await t.viewer() : viewer;
  return {
    format: 'home-studio-publish', version: entry.version, buildId: String(twin.build?.id ?? ''), at: entry.at ?? '', files,
    bindings: twinBindings(twin), requires: { apiVersion: 0, version: '0.0.0' }, ...(v ? { viewer: v } : {}),
  };
}

async function haPlan(t: HaTarget, d: Draft): Promise<PublishPlan> {
  if (d.manifest.viewer || d.files.has('house-viewer.js')) throw new PublishError('the dashboards\' viewer comes with the Home Studio integration; publish to Home Assistant without --viewer (update the integration to change the viewer)');
  const hd = haDraft(d, d.houseText);
  const removes = removedByPublish(await t.versions(), new Date());
  const viewer = await t.viewer();
  const deployed = await haDeployed(t, hd, viewer);
  const warnings: string[] = [];
  if (hd.left.length) warnings.push(`not uploaded (the integration stores only ${HA_PUBLISH_FILES.join(', ')}): ${hd.left.join(', ')}.`);
  const draft = await t.draft().catch(() => null);
  if (draft?.source === 'draft' && d.houseText !== undefined && draft.text !== d.houseText)
    warnings.push(`Home Assistant holds a different draft (revision ${draft.revision}); its Studio panel keeps opening that draft, not this file.`);
  const live = liveCheck(hd.manifest.bindings, await t.states());
  const plan = planPublish(hd.manifest, deployed, { live, warnings });
  // the viewer is the integration's, not the deployment's: check the data against it, on a first publish too
  const requires = hd.manifest.requires;
  const compat: PublishPlan['compat'] = !viewer
    ? { status: 'blocked', requires, deployedViewer: null, reason: 'could not read the viewer version the integration serves (/home_studio_card/vendor/house-viewer.js); update the Home Studio integration.' }
    : (() => { const c = compatibility(hd.manifest, { ...hd.manifest, viewer }); return c.status === 'ok' && !deployed ? { ...c, status: 'first' as const } : c; })();
  return { ...plan, removes, compat, blocked: compat.status === 'blocked' };
}

async function haApply(t: HaTarget, d: Draft, approve: string | undefined): Promise<ApplyResult> {
  const plan = await haPlan(t, d);
  if (!approve) throw new PublishError(`approval required: run \`publish plan\`, read it, then pass --approve ${planHash(plan)}`);
  if (approve !== planHash(plan)) throw new PublishError(`approval ${approve} is not for this plan (now ${planHash(plan)}): the draft or Home Assistant changed since you saw it; run \`publish plan\` again`, 'changed');
  if (plan.blocked) throw new PublishError(`blocked: ${plan.compat.reason}`);
  if (plan.deployed && !plan.files.added.length && !plan.files.changed.length && !plan.files.removed.length) throw new PublishError('the draft is already what Home Assistant shows');
  const hd = haDraft(d, d.houseText);
  // the draft revision the panel's Publish sends, when Home Assistant's draft is this very file: a save in
  // the panel between plan and apply then refuses the publish
  const draft = await t.draft().catch(() => null);
  const revision = draft?.source === 'draft' && draft.text === d.houseText ? draft.revision : undefined;
  const r = await t.publish(Object.fromEntries(hd.files), revision);
  // check what the integration stored against what was sent (twin.json is re-written by it, so by content)
  const info = await t.versions();
  const got = info.versions.find((v) => v.version === r.version);
  if (info.active !== r.version || !got) throw new PublishError(`Home Assistant answered ${r.version} but shows ${info.active ?? 'nothing'} as active`);
  for (const f of hd.manifest.files) {
    const have = got.files[f.path];
    if (!have) throw new PublishError(`Home Assistant did not store ${f.path}`);
    if (f.path !== 'twin.json' && (have.sha256 !== f.sha256 || have.size !== f.size)) throw new PublishError(`Home Assistant stored ${f.path} with other bytes`);
  }
  const twin = await t.houseFile('twin.json');
  if (!twin || !sameTwin(twin, hd.files.get('twin.json')!)) throw new PublishError('the twin.json Home Assistant serves is not the one sent');
  return { version: r.version, uploaded: hd.files.size, resumed: 0, pruned: r.pruned ?? [] };
}

export interface ApplyResult { version: string; uploaded: number; resumed: number; pruned: string[] }

export async function applyPlan(t: AnyTarget, d: Draft, approve: string | undefined, opts: { keep?: number; now?: string } = {}): Promise<ApplyResult> {
  if (isHaTarget(t)) return haApply(t, d, approve);
  const plan = await makePlan(t, d);
  if (!approve) throw new PublishError(`approval required: run \`publish plan\`, read it, then pass --approve ${planHash(plan)}`);
  if (approve !== planHash(plan)) throw new PublishError(`approval ${approve} is not for this plan (now ${planHash(plan)}): the draft or the deployment changed since you saw it; run \`publish plan\` again`);
  if (plan.blocked) throw new PublishError(`blocked: ${plan.compat.reason}`);
  const v = d.manifest.version;
  const active = await t.readActive();
  if (active?.version === v) throw new PublishError(`version ${v} is already active`);
  // upload into staging; a file already staged with the right hash is kept (resume)
  await t.cleanStaging(v);
  const staged = new Set(await t.stagedFiles(v));
  let uploaded = 0, resumed = 0;
  for (const f of d.manifest.files) {
    if (isPrivateName(f.path.replace(/^assets\//, ''))) throw new PublishError(`the draft holds a private file, ${f.path}; nothing was uploaded`);   // #398
  }
  for (const f of d.manifest.files) {
    const bytes = d.files.get(f.path);
    if (!bytes) throw new PublishError(`draft is missing ${f.path}`);
    if (staged.has(f.path)) {
      const have = await t.readFile(v, f.path, true);
      if (have && sha256(have) === f.sha256) { resumed++; continue; }
    }
    await t.putFile(v, f.path, bytes);
    uploaded++;
  }
  // verify what is staged, byte for byte, before anything goes live
  for (const f of d.manifest.files) {
    const have = await t.readFile(v, f.path, true);
    if (!have || have.length !== f.size || sha256(have) !== f.sha256) throw new PublishError(`verification failed for ${f.path}; nothing was switched`);
  }
  await t.commit(v, d.manifest);
  await t.writeActive({ version: v, ...(active ? { previous: active.version } : {}), at: opts.now ?? new Date().toISOString() });
  const pruned = await prune(t, opts.keep ?? 3);
  return { version: v, uploaded, resumed, pruned };
}

/** Keep the active, the previous and the newest versions up to `keep` in all. */
export async function prune(t: PublishTarget, keep: number): Promise<string[]> {
  const a = await t.readActive();
  const protectedV = new Set([a?.version, a?.previous].filter(Boolean) as string[]);
  const all: { v: string; at: string }[] = [];
  for (const v of await t.listVersions()) all.push({ v, at: (await t.readManifest(v))?.at ?? '' });
  all.sort((x, y) => y.at.localeCompare(x.at) || y.v.localeCompare(x.v));
  const gone: string[] = [];
  let kept = 0;
  for (const { v } of all) {
    if (protectedV.has(v) || kept < Math.max(keep, protectedV.size)) { kept++; continue; }
    await t.removeVersion(v); gone.push(v);
  }
  return gone;
}

export async function rollback(t: AnyTarget, now?: string): Promise<{ from: string; to: string }> {
  if (isHaTarget(t)) {
    const info = await t.versions();
    if (!info.active) throw new PublishError('nothing is deployed');
    if (!info.previous) throw new PublishError('there is no previous version to go back to');
    if (!info.versions.some((v) => v.version === info.previous)) throw new PublishError(`previous version ${info.previous} is gone`);
    const p = await t.activate(info.previous);
    return { from: info.active, to: p.version };
  }
  const a = await t.readActive();
  if (!a) throw new PublishError('nothing is deployed');
  if (!a.previous) throw new PublishError('there is no previous version to go back to');
  if (!(await t.readManifest(a.previous))) throw new PublishError(`previous version ${a.previous} is gone`);
  await t.writeActive({ version: a.previous, previous: a.version, at: now ?? new Date().toISOString() });
  return { from: a.version, to: a.previous };
}

export async function status(t: AnyTarget) {
  if (isHaTarget(t)) {
    const info = await t.versions();
    return { active: info.active ? { version: info.active, ...(info.previous ? { previous: info.previous } : {}), at: info.versions.find((v) => v.version === info.active)?.at ?? '' } : null,
      versions: info.versions.map((v) => v.version).sort(), manifest: info.active ? await haDeployed(t) : null };
  }
  const a = await t.readActive();
  return { active: a, versions: await t.listVersions(), manifest: a ? await t.readManifest(a.version) : null };
}

// Publish flow (E7, #245): apply an approved plan to a target, verify, switch, roll back.
import { planHash, planPublish, sha256, type BuildManifest, type PublishPlan } from '../core/publish-plan.ts';
import type { PublishTarget } from './publish-target.ts';
import { isPrivateName } from './project-deps.ts';

export class PublishError extends Error {}

/** `skipped`: referenced files left out because they are private, outside the folder or unsafe (#398). */
export interface Draft { manifest: BuildManifest; files: Map<string, Uint8Array>; skipped?: string[] }

export async function deployedManifest(t: PublishTarget): Promise<BuildManifest | null> {
  const a = await t.readActive();
  return a ? t.readManifest(a.version) : null;
}

export async function makePlan(t: PublishTarget, d: Draft): Promise<PublishPlan> {
  return planPublish(d.manifest, await deployedManifest(t));
}

export interface ApplyResult { version: string; uploaded: number; resumed: number; pruned: string[] }

export async function applyPlan(t: PublishTarget, d: Draft, approve: string | undefined, opts: { keep?: number; now?: string } = {}): Promise<ApplyResult> {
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

export async function rollback(t: PublishTarget, now?: string): Promise<{ from: string; to: string }> {
  const a = await t.readActive();
  if (!a) throw new PublishError('nothing is deployed');
  if (!a.previous) throw new PublishError('there is no previous version to go back to');
  if (!(await t.readManifest(a.previous))) throw new PublishError(`previous version ${a.previous} is gone`);
  await t.writeActive({ version: a.previous, previous: a.version, at: now ?? new Date().toISOString() });
  return { from: a.version, to: a.previous };
}

export async function status(t: PublishTarget) {
  const a = await t.readActive();
  return { active: a, versions: await t.listVersions(), manifest: a ? await t.readManifest(a.version) : null };
}

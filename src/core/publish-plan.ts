// Publish plan (E7, #245): the plan's hash, and the plan as text and as a page. The comparison itself is publish-compare.ts, the
// part the editor uses: never import this file from the browser, `node:crypto` weighs half a megabyte there (#787).
import { createHash } from 'node:crypto';
import type { PublishPlan, Removes } from './publish-compare.ts';

export * from './publish-compare.ts';

export const sha256 = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex');

/** The approval a person gives: a hash of exactly what the plan says will happen. */
export function planHash(plan: PublishPlan): string {
  return sha256(JSON.stringify(plan)).slice(0, 16);
}

/** Which older versions Home Assistant will remove (#809). */
export function removesText(r: Removes): string[] {
  if (!r.known) return [`older versions: cannot say which Home Assistant will remove: ${r.why}`];
  const kept = `it keeps the new one, the one shown now and the ${r.keep} newest`;
  if (!r.versions.length) return [`older versions: none is removed (${kept})`];
  return r.versions.map((v) => `removes version ${v.version}${v.at ? `, published ${v.at}` : ''}: Home Assistant deletes it and it cannot be gone back to (${kept})`);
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
  if (plan.houseFiles) {
    const { files, gone, left } = plan.houseFiles;
    L.push(`  files kept with it: ${files.length} (${kb(files.reduce((n, f) => n + f.size, 0)).replace(/^\+/, '')})`);
    for (const f of files) if (f.how !== 'same') L.push(`    ${f.how === 'new' ? '+' : '~'} ${f.path}  ${f.size} B`);
    for (const p of gone) L.push(`    - ${p}  (the house names it no more)`);
    for (const f of left) L.push(`    not kept: ${f.path}, ${f.why === 'missing' ? 'which is not found' : 'which is too large'}`);
  }
  if (plan.removes) L.push(...removesText(plan.removes));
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

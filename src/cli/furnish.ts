// home-studio style furnish (#977, docs/home-styles.md): layouts for one room in a home style, a dry run unless --write;
// --alt saves one as a design alternative. Logic: core/furnish/plan.ts.
import type { HomeStyle } from '../core/home-style.ts';
import { FURNISH_KINDS, FURNISH_OPS, furnishText, planFurnish, type FurnishKind } from '../core/furnish/plan.ts';
import { editHouse } from './edit.ts';

export interface FurnishArgs {
  file: string; source: string; revision: string; style: HomeStyle; roles: ReadonlyMap<string, readonly string[]>;
  room?: string; kind?: string; keep?: string[]; layout?: string; alt?: string; expect?: string; replace: boolean; look: boolean; write: boolean; json: boolean;
}

export async function furnish(a: FurnishArgs): Promise<number> {
  if (!a.room) throw new Error('--room KEY is needed (inspect lists the rooms)');
  if (a.kind && !(FURNISH_KINDS as readonly string[]).includes(a.kind)) throw new Error(`--kind is one of ${FURNISH_KINDS.join(', ')}`);
  const r = planFurnish(a.source, { room: a.room, style: a.style, kind: a.kind as FurnishKind | undefined, replace: a.replace, keep: a.keep, look: a.look, modelRoles: a.roles });
  const n = Number(a.layout ?? 1);
  if (!Number.isInteger(n) || n < 1 || (r.layouts.length && n > r.layouts.length)) throw new Error(`--layout is 1 to ${Math.max(1, r.layouts.length)}`);
  const one = r.layouts[n - 1];
  if (!one || (!a.write && a.alt === undefined)) {
    console.log(a.json ? JSON.stringify({ ...r, revision: a.revision, dryRun: true }) : `${furnishText(r)}${one ? `\ndry run: add --layout N --write --expect ${a.revision} to make one, or --layout N --alt "Name" to keep it as an alternative` : ''}`);
    return one ? 0 : 1;
  }
  if (a.alt !== undefined) {
    const { createAlt, nameFor } = await import('./alt.ts'), as = nameFor(a.file, a.alt);
    const alternative = await createAlt(a.file, as.name, { title: as.title, ops: one.ops, maxOps: FURNISH_OPS });
    console.log(a.json ? JSON.stringify({ ...r, layout: n, alternative }) : `saved layout ${n} (${one.id}) as the alternative ${alternative.name}${alternative.title ? ` “${alternative.title}”` : ''}; the house keeps its furniture until it is adopted (alt adopt)`);
    return 0;
  }
  const result = await editHouse({ file: a.file, expected: a.expect ?? a.revision, write: true, batch: async () => one.ops, maxOps: FURNISH_OPS });
  console.log(a.json ? JSON.stringify({ ...result, layout: n, left: one.left, stays: r.stays }) : `${furnishText({ ...r, layouts: [one] })}\nwritten: revision ${result.revision}`);
  return 0;
}

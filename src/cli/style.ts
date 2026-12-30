// home-studio style list | show | apply (#976, docs/home-styles.md): the ready-made home styles of library/styles, and
// putting one on a house. apply recolours what is there as one edit batch (one undo step), a dry run unless --write;
// --alt saves the result as a look alternative instead. Logic: core/home-style.ts and core/style-apply.ts.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { HouseDocument } from '../core/index.ts';
import { normalize } from '../core/normalize.ts';
import { surfacesFor, ROOM_KINDS, type HomeStyle, type StyleMaterial } from '../core/home-style.ts';
import { planStyle, type StylePlan } from '../core/style-apply.ts';
import { editHouse } from './edit.ts';
import { CliFailure } from './failure.ts';
import { libraryModels } from './library.ts';
import { loadStyles } from './styles.ts';

const HELP = `usage:
  home-studio style list [--json]
  home-studio style show <style> [--json]
  home-studio style apply <house.yaml> <style> [--rooms KEY,KEY] [--keep ID,ID] [--write --expect REV | --alt "Name"] [--json]
  home-studio style furnish <house.yaml> <style> --room KEY [--kind K] [--replace] [--keep ID,ID] [--look] [--layout N]
                            [--write --expect REV | --alt "Name"] [--json]
A home style (library/styles, docs/home-styles.md) is a set of colours and materials by room kind, kitchen, textiles,
one metal, one or two woods, window coverings, lamps and furniture models.
'apply' recolours what the house has: walls, floors and ceilings by room kind (from the room's name, key or area), the
trim, kitchen fronts and worktops, sofas, chairs, rugs, beds and wooden furniture, and windows' coverings. Nothing moves
and nothing is removed; a room's walls are one colour, never an accent wall. Things marked confirmed, coverings linked to
Home Assistant, screens, appliances, devices and lamps keep their look, as does every id in --keep; the reply names
them. It is a dry run unless --write --expect REV (the revision from inspect): one edit batch, one undo step. --alt
"Name" saves the result as a look alternative (alt create --look) and leaves the house as it is. --rooms limits it to
those rooms (the house-wide trim is then left alone). Applying a style twice changes nothing the second time.
'furnish' works out up to 5 different layouts for one room (living, dining, bedroom, child, office or hall; --kind when
its name does not tell) with the style's furniture, rug, lamps, curtains, plants and small things, and lists what found no
room. The furniture there is stays, and what is missing is added round it; --replace takes the loose furniture away for a
whole new layout. Built-in, plumbed, hung, connected and confirmed things, things under a rule and every id in --keep
always stay, and the layout turns to them. --look puts the style's colours on the room as well. Without --write or --alt it
only shows the layouts; --layout N (from the list, default 1) is the one that is written or saved.`;

const label = (m: StyleMaterial | undefined) => (m === undefined ? '-' : typeof m === 'string' ? m : `${m.name ?? ''} ${m.color}${m.paint ? ` (${m.paint.vendor} ${m.paint.code})` : ''}`.trim());

function showText(s: HomeStyle): string {
  const out = [`${s.name} (${s.id})${s.names?.sv ? ` · ${s.names.sv}` : ''}`, ...(s.description ? [s.description] : []), ...(s.household ? [`for: ${s.household}`] : []), ''];
  for (const k of ROOM_KINDS) {
    if (k !== 'default' && !s.rooms[k]) continue;
    const r = surfacesFor(s, k);
    out.push(`${k.padEnd(9)} walls ${label(r.walls)}; ceiling ${label(r.ceiling)}; floor ${label(r.floor)}${k === 'default' ? `; trim ${label(r.trim)}` : ''}`);
  }
  out.push(`kitchen   fronts ${label(s.kitchen.fronts)}; worktop ${label(s.kitchen.worktop)}; handles ${label(s.kitchen.handles)}`);
  out.push(`textiles  sofa ${label(s.textiles.sofa)}; rug ${label(s.textiles.rug)}; curtains ${label(s.textiles.curtains)}; cushions ${(s.textiles.cushions ?? []).map(label).join(', ')}`);
  out.push(`metal     ${label(s.metal)}; woods ${s.woods.map(label).join(', ')}`);
  out.push(`windows   ${Object.entries(s.windows).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  out.push(`lamps     ${Object.entries(s.lamps).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  out.push(`models    ${Object.entries(s.models).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  return out.join('\n');
}

export function planText(p: StylePlan, dry: boolean): string {
  const out = [`${dry ? 'would apply' : 'applied'} ${p.style}: ${p.ops.length} change${p.ops.length === 1 ? '' : 's'}${p.ops.length ? '' : ' (it is on the house already)'}`];
  out.push(`rooms: ${p.rooms.map((r) => `${r.floor}/${r.room} as ${r.kind}`).join(', ') || 'none'}`);
  for (const k of p.kept) out.push(`KEPT ${k.ref}${k.name ? ` (${k.name})` : ''}: ${k.why}`);
  for (const n of p.notes) out.push(`note: ${n}`);
  return out.join('\n');
}

export async function runStyle(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (!sub || sub === '--help' || sub === '-h') { console.log(HELP); return sub ? 0 : 1; }
  const flags: Record<string, string> = {}, pos: string[] = [];
  let json = false, write = false, replace = false, look = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === '--json') json = true;
    else if (a === '--write') write = true;
    else if (sub === 'furnish' && a === '--replace') replace = true;
    else if (sub === 'furnish' && a === '--look') look = true;
    else if (['--keep', '--expect', '--alt', ...(sub === 'furnish' ? ['--room', '--kind', '--layout'] : ['--rooms'])].includes(a)) { const v = rest[++i]; if (v === undefined) { console.error(`${a} needs a value`); return 2; } flags[a.slice(2)] = v; }
    else if (a.startsWith('--')) { console.error(`unknown flag ${a}\n${HELP}`); return 2; }
    else pos.push(a);
  }
  try {
    const styles = loadStyles();
    const find = (id: string) => styles.find((s) => s.id === id) ?? (() => { throw new Error(`no style '${id}'; the styles are ${styles.map((s) => s.id).join(', ')}`); })();
    if (sub === 'list') {
      if (json) console.log(JSON.stringify(styles.map((s) => ({ id: s.id, name: s.name, names: s.names, description: s.description, household: s.household }))));
      else for (const s of styles) console.log(`${s.id.padEnd(22)} ${s.name}${s.names?.sv ? ` · ${s.names.sv}` : ''}`);
      return 0;
    }
    if (sub === 'show') {
      if (pos.length !== 1) { console.error(HELP); return 2; }
      const s = find(pos[0]!);
      console.log(json ? JSON.stringify(s, null, 2) : showText(s));
      return 0;
    }
    if (sub !== 'apply' && sub !== 'furnish') { console.error(`unknown style command '${sub}'\n${HELP}`); return 2; }
    if (pos.length !== 2) { console.error(HELP); return 2; }
    const [file, id] = pos as [string, string];
    if (write && !flags.expect) throw new Error('--write needs --expect REV from inspect');
    if (flags.alt !== undefined && write) throw new Error('--alt saves an alternative and leaves the house: drop --write');
    const style = find(id);
    const bytes = readFileSync(file);
    const revision = createHash('sha256').update(bytes).digest('base64url');
    if (flags.expect && flags.expect !== revision) throw new CliFailure(3, { code: 'stale_revision', revision, message: 'source changed. Inspect again before retrying' });
    const doc = HouseDocument.parse(bytes.toString('utf8'));
    const roles = new Map(libraryModels().map((m) => [m.id, Object.keys(m.roles ?? {})]));
    const raw = doc.raw();
    if (sub === 'furnish') {
      const { furnish } = await import('./furnish.ts');
      return await furnish({ file, source: bytes.toString('utf8'), revision, style, roles, room: flags.room, kind: flags.kind, keep: list(flags.keep), layout: flags.layout, alt: flags.alt, expect: flags.expect, replace, look, write, json });
    }
    // normalize itself, not doc.house(): that gives a copy, and a copy's openings no longer say where in the file they are
    const plan = planStyle(raw, normalize(raw), style, { rooms: list(flags.rooms), keep: list(flags.keep), modelRoles: roles });
    if (flags.alt !== undefined) {
      const { createAlt, nameFor } = await import('./alt.ts');
      const as = nameFor(file, flags.alt);
      const r = plan.ops.length ? await createAlt(file, as.name, { title: as.title, ops: plan.ops, look: true, maxOps: plan.ops.length }) : null;
      if (json) console.log(JSON.stringify({ ...plan, alternative: r }));
      else console.log(`${planText(plan, true)}\n${r ? `saved as the look alternative ${r.name}${r.title ? ` “${r.title}”` : ''}; the house keeps its look until it is adopted (alt adopt)` : 'no alternative saved: nothing to change'}`);
      return 0;
    }
    const result = plan.ops.length ? await editHouse({ file, expected: flags.expect ?? revision, write, batch: async () => plan.ops, maxOps: plan.ops.length }) : { version: 1, revision, dryRun: !write, changes: [], warnings: [] };
    if (json) console.log(JSON.stringify({ ...result, style: plan.style, ops: plan.ops, rooms: plan.rooms, kept: plan.kept, notes: plan.notes }));
    else {
      console.log(planText(plan, !write));
      for (const w of (result as { warnings: string[] }).warnings) console.log(`warning: ${w}`);
      console.log(write ? `revision ${result.revision}` : `dry run: add --write --expect ${revision} to make it, or --alt "Name" to keep it as an alternative`);
    }
    return 0;
  } catch (e) {
    if (e instanceof CliFailure) { console.error(JSON.stringify(e.body)); return e.status; }
    console.error(e instanceof Error ? e.message : String(e));
    return 2;
  }
}

const list = (v?: string) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined);

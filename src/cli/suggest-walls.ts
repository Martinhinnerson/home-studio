// home-studio suggest-walls <house.yaml> [--max-slope %] [--accept id|all] [--json]   (#252, F7)
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { suggestionCommand, suggestWalls, type WallSuggestion } from '../geom/retaining-suggest.ts';
import { editHouse } from './edit.ts';

const HELP = `usage: home-studio suggest-walls <house.yaml> [--max-slope PCT] [--band M] [--offset M] [--accept ID[,ID]|all] [--dry-run] [--json]
Finds steep ground beside flat pads and graded paths/driveways (ground beyond the edge steeper than --max-slope %, default 50 = 1:2,
read over --band m, default 2) and suggests a retaining wall (#160) along each run, offset --offset m outward (default: the grid step),
with its height profile and a check at both ends ('meets-ground', 'open' or 'joins' a neighbour).
Default: a preview, nothing is written. --accept inserts the named suggestions (or all) as retaining walls through the edit
system (one batch: undoable, all or nothing); --accept with --dry-run only shows the edit. Others are simply not inserted.
Re-running does not suggest a stretch that already has a retaining wall.`;

const fmt = (s: WallSuggestion) => {
  const e = s.ends ? s.ends.map((x) => `${x.status}${x.status === 'meets-ground' || x.status === 'open' ? ` (${x.step.toFixed(2)} m step)` : ''}`).join(' / ') : 'closed loop';
  return [`${s.id}  ${s.kind}  ${s.length.toFixed(1)} m  height ${s.heights.start.toFixed(2)} -> ${s.heights.end.toFixed(2)} (max ${s.heights.max.toFixed(2)}) m`,
    `    ${s.reason}`, `    retain upper ${s.retain.upper} lower ${s.retain.lower}; path ${s.path.map((p) => `${p[0]},${p[1]}`).join(' ')}`, `    ends: ${e}`,
    ...s.warnings.map((w) => `    warning: ${w}`)].join('\n');
};

export async function runSuggestWalls(argv: string[]): Promise<number> {
  const pos: string[] = []; let json = false, dry = false, accept: string | null = null;
  const o: { maxSlope?: number; band?: number; offset?: number } = {};
  try {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i], num = () => { const v = Number(argv[++i]); if (!(v > 0)) throw new Error(`${a} needs a positive number`); return v; };
      if (a === '--json') json = true;
      else if (a === '--dry-run') dry = true;
      else if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
      else if (a === '--max-slope') o.maxSlope = num() / 100;
      else if (a === '--band') o.band = num();
      else if (a === '--offset') o.offset = num();
      else if (a === '--accept') accept = argv[++i] ?? '';
      else pos.push(a);
    }
    if (pos.length !== 1) { console.error(HELP); return 1; }
    if (accept === '') throw new Error('--accept needs an id, a comma list or "all"');
    const file = resolve(pos[0]), bytes = readFileSync(file);
    const l = loadHouse(bytes.toString('utf8'), { dir: dirname(file), lenient: true });
    if (l.problems.length) throw new Error(`${pos[0]}: ${problemText(l.problems)}`);
    const all = suggestWalls(l.house, o);
    let chosen: WallSuggestion[] = [];
    if (accept !== null) {
      const ids = accept.split(',').map((s) => s.trim());
      chosen = ids.includes('all') ? all : ids.map((id) => {
        const s = all.find((x) => x.id === id);
        if (!s) throw new Error(`no suggestion '${id}'; the suggestions are ${all.map((x) => x.id).join(', ') || '(none)'}`);
        return s;
      });
    }
    let written = false, revision: string | undefined;
    if (chosen.length) {
      const expected = createHash('sha256').update(bytes).digest('base64url');
      const r = await editHouse({ file, expected, write: !dry, batch: async () => chosen.map(suggestionCommand) });
      written = !dry; revision = (r as { revision?: string } | undefined)?.revision;
    }
    if (json) { console.log(JSON.stringify({ suggestions: all, accepted: chosen.map((s) => s.id), written, ...(revision ? { revision } : {}) }, null, 2)); return 0; }
    if (!all.length) console.log('no steep transitions beside pads or graded paths need a retaining wall');
    else { console.log(`${all.length} suggested retaining wall(s):`); for (const s of all) console.log(fmt(s)); }
    if (chosen.length) console.log(written ? `inserted ${chosen.length} retaining wall(s): ${chosen.map((s) => s.id).join(', ')}` : `dry run: would insert ${chosen.map((s) => s.id).join(', ')}`);
    else if (all.length) console.log('preview only: --accept <id|all> inserts (--accept id,id for several)');
    return 0;
  } catch (e) { console.error(e instanceof Error ? e.message : String(e)); return 2; }
}

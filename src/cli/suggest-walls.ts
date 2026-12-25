// home-studio suggest-walls <house.yaml> [--max-slope %] [--accept id|all] [--json]   (#252, F7)
import { lenText } from '../core/display-units.ts';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { checkSet, editSuggestion, suggestionCommand, suggestWalls, type SuggestionEdit, type WallSuggestion } from '../geom/retaining-suggest.ts';
import { editHouse } from './edit.ts';

const HELP = `usage: home-studio suggest-walls <house.yaml> [--max-slope PCT] [--band M] [--offset M] [--accept ID[,ID]|all] [--path "x,y x,y"] [--top M] [--thickness M] [--dry-run] [--json]
Suggests a retaining wall (#160) beside steep ground at flat pads, graded paths/driveways, and raised decks, terraces and ramp edges
(--max-slope % default 50; --band m 2; --offset m: the grid step), with heights (varying along the wall when the ground does) and both ends checked.
Default: a preview. --accept inserts the named ones (or all) in one undoable edit; --dry-run only shows it.
With one id, --path (new centre line, pad on its left; heights are read again), --top (wall top above grade, m) and --thickness edit it first.
A suggestion outside site.parcel, across the house footprint, or that would move the ground by more than 0.6 m beyond --band m from it is rejected, with the reason, and not inserted.
The walls named or edited are checked once more as the set they are: if one moves the ground that far, nothing is inserted.`;

const fmt = (s: WallSuggestion) => {
  const e = s.ends ? s.ends.map((x) => `${x.status}${x.status === 'meets-ground' || x.status === 'open' ? ` (${lenText(x.step, 2)} step)` : ''}`).join(' / ') : 'closed loop';
  return [`${s.id}  ${s.kind}  ${lenText(s.length, 1)}  height ${s.heights.start.toFixed(2)} -> ${s.heights.end.toFixed(2)} (max ${s.heights.max.toFixed(2)}) m`,
    `    ${s.reason}`, ...s.rejected.map((w) => `    REJECTED: ${w}`), `    retain upper ${s.retain.upper} lower ${s.retain.lower}${s.retain.stations ? ` (${s.retain.stations.length} stations)` : ''}; path ${s.path.map((p) => `${p[0]},${p[1]}`).join(' ')}`, `    ends: ${e}`,
    ...s.warnings.map((w) => `    warning: ${w}`)].join('\n');
};

export async function runSuggestWalls(argv: string[]): Promise<number> {
  const pos: string[] = []; let json = false, dry = false, accept: string | null = null;
  const o: { maxSlope?: number; band?: number; offset?: number } = {}, edit: SuggestionEdit = {};
  try {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i], num = () => { const v = Number(argv[++i]); if (!(v > 0)) throw new Error(`${a} needs a positive number`); return v; };
      if (a === '--json') json = true;
      else if (a === '--dry-run') dry = true;
      else if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
      else if (a === '--max-slope') o.maxSlope = num() / 100;
      else if (a === '--band') o.band = num();
      else if (a === '--offset') o.offset = num();
      else if (a === '--top') { const v = Number(argv[++i]); if (!Number.isFinite(v)) throw new Error('--top needs a number'); edit.top = v; }
      else if (a === '--thickness') edit.thickness = num();
      else if (a === '--path') {
        edit.path = (argv[++i] ?? '').trim().split(/\s+/).map((t) => t.split(',').map(Number) as [number, number]);
        if (edit.path.some((p) => p.length !== 2 || !p.every(Number.isFinite))) throw new Error('--path is "x,y x,y ..." (metres)');
      }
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
      if (Object.keys(edit).length) {
        if (chosen.length !== 1 || ids.includes('all')) throw new Error('--path, --top and --thickness edit one suggestion: give one --accept id');
        chosen = [editSuggestion(l.house, chosen[0], edit, o)];
      }
      const bad = chosen.filter((s) => s.rejected.length);
      if (chosen.length === 1 && bad.length) throw new Error(`${chosen[0].id} is rejected: ${chosen[0].rejected.join('; ')}`);
      if (bad.length) { console.error(`skipped rejected: ${bad.map((s) => `${s.id} (${s.rejected.join('; ')})`).join(', ')}`); chosen = chosen.filter((s) => !s.rejected.length); }
    } else if (Object.keys(edit).length) throw new Error('--path, --top and --thickness need --accept <id>');
    const held = checkSet(l.house, chosen, all, o);   // the exact set, once together (#638)
    if (held.size) throw new Error(`nothing inserted: ${[...held].map(([id, why]) => `${id} ${why}`).join('; ')}`);
    let written = false, revision: string | undefined;
    if (chosen.length) {
      const expected = createHash('sha256').update(bytes).digest('base64url');
      const r = await editHouse({ file, expected, write: !dry, batch: async () => chosen.map(suggestionCommand) });
      written = !dry; revision = (r as { revision?: string } | undefined)?.revision;
    }
    if (json) { console.log(JSON.stringify({ suggestions: all, accepted: chosen.map((s) => s.id), ...(chosen.length === 1 && Object.keys(edit).length ? { edited: chosen[0] } : {}), written, ...(revision ? { revision } : {}) }, null, 2)); return 0; }
    if (!all.length) console.log('no steep transitions beside pads or graded paths need a retaining wall');
    else { console.log(`${all.length} suggested retaining wall(s):`); for (const s of all) console.log(fmt(s)); console.log('a sketch from the shape of the ground, not engineering: high walls need a professional\'s calculation'); }
    if (chosen.length) console.log(written ? `inserted ${chosen.length} retaining wall(s): ${chosen.map((s) => s.id).join(', ')}` : `dry run: would insert ${chosen.map((s) => s.id).join(', ')}`);
    else if (all.length) console.log('preview only: --accept <id|all> inserts (--accept id,id for several)');
    return 0;
  } catch (e) { console.error(e instanceof Error ? e.message : String(e)); return 2; }
}

// home-studio hidden <house.yaml> list [--floor F] | at <wall-id> <along> <height> [--clearance m] | section <wall-id> [--json]   (H9, #268)
import { displayUnits, lenRaw, lenText, rangeText, showLength } from '../core/display-units.ts';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';
import { loadHouse } from '../core/index.ts';
import { behind, defaultSize, drillCheck, HiddenError, wallSection, type BehindItem } from '../core/hidden.ts';
import { parseRecords } from '../core/records.ts';
import { sidecarPath } from '../io/records-path.ts';

const HELP = `usage:
  home-studio hidden <house.yaml> list [--floor F] [--json]
  home-studio hidden <house.yaml> at <wall-id> <along-m> <height-m> [--clearance m] [--json]
  home-studio hidden <house.yaml> section <wall-id> [--json]
Hidden wiring, pipes, heating, drains, studs and insulation (floors[].hidden). 'at' answers "is it safe to drill here?":
along is metres from the wall's start, height metres above the floor; clearance defaults to 0.05 m (a stud conflicts within
its width). Exit 3 when something conflicts. Each run's position is confirmed, guessed or unmarked (certainty marks).
Photos and receipts are kept in <house>.records.yaml (private), never in the house file or an export.`;

const mm = (m: number) => showLength(m, (v) => `${Math.round(v * 1000)} mm`);
// a height range as written ("0.2..2.3 m") in metres; both ends in the display units otherwise (#729)
const upText = (a: number, b: number) => (a === b ? lenRaw(a) : displayUnits() === 'm' ? `${a}..${b} m` : `${lenRaw(a)}..${lenRaw(b)}`);
// `from`: there is a point it was measured from (a cut along the wall has none, #737)
const line = (i: BehindItem, from = true) => `${i.id} (${i.kind}${i.size ? ` ${mm(i.size)}` : ''})${from ? `  distance ${mm(i.distance)}, gap ${mm(i.gap)}` : ''}  position ${i.position}${i.depth != null ? `, depth ${mm(i.depth)} ${i.depthMark}` : ''}`;
// a run at one spot is not a range from that spot to itself; a stud is as wide as its size (#737)
const alongText = (i: BehindItem) => (i.along[1] > i.along[0] ? rangeText(i.along[0], i.along[1])
  : `at ${lenText(i.along[0], 2)}${i.kind === 'stud' ? `, ${mm(i.size ?? defaultSize(i.kind))} wide${i.size ? '' : ' (assumed)'}` : ''}`);

export async function runHidden(argv: string[]): Promise<number> {
  const opt: Record<string, string> = {}, pos: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') opt.json = '1';
    else if (argv[i] === '--help') { console.log(HELP); return 0; }
    else if (argv[i] === '--floor' || argv[i] === '--clearance') opt[argv[i].slice(2)] = argv[++i] ?? '';
    else pos.push(argv[i]);
  }
  if (pos.length < 2) { console.log(HELP); return 1; }
  const [file0, sub, ...rest] = pos, file = resolve(file0), json = !!opt.json;
  const out = (v: unknown, text: string) => console.log(json ? JSON.stringify(v, null, 2) : text);
  try {
    const text = await readFile(file, 'utf8');
    const loaded = loadHouse(text, { dir: dirname(file), lenient: true });
    const raw = parse(text) ?? {};
    if (sub === 'list') {
      const side = sidecarPath(file);
      const recs = existsSync(side) ? parseRecords(await readFile(side, 'utf8')).records : {};
      const rows = loaded.house.floors.filter((f) => !opt.floor || f.id === opt.floor).flatMap((f) => (f.hidden ?? []).map((r) => ({
        floor: f.id, ...r, attachments: (recs[r.id]?.photos?.length ?? 0) + (recs[r.id]?.receipts?.length ?? 0) })));
      out(rows, rows.map((r) => `${r.floor}  ${r.id}  ${r.kind}${r.size ? ` ${mm(r.size)}` : ''}${r.in_wall ? `  in ${r.in_wall.wall}` : ''}${r.confirmed?.length ? `  confirmed: ${r.confirmed.join(',')}` : ''}${r.guessed?.length ? `  guessed: ${r.guessed.join(',')}` : ''}${r.attachments ? `  [${r.attachments} private attachment(s)]` : ''}`).join('\n') || 'no hidden runs');
    } else if (sub === 'at') {
      const [wall, a, h] = rest, along = Number(a), height = Number(h);
      if (!wall || !Number.isFinite(along) || !Number.isFinite(height)) { console.error(HELP); return 1; }
      const clearance = opt.clearance !== undefined ? Number(opt.clearance) : undefined;
      if (clearance !== undefined && !(clearance >= 0)) { console.error('--clearance: metres, 0 or more'); return 1; }
      // a spot that is not on the wall has no answer: "no conflicts" there would read as safe (#729)
      const { frame } = wallSection(loaded.house, raw, wall);
      if (along < 0 || along > frame.length + 1e-6) { console.error(`hidden: ${lenRaw(along)} along is not on ${wall}, which is ${lenText(frame.length, 2)} long (measured from its start)`); return 1; }
      if (height < 0 || height > frame.height + 1e-6) { console.error(`hidden: ${lenRaw(height)} up is not on ${wall}, which is ${lenRaw(frame.height)} high`); return 1; }
      const r = drillCheck(loaded.house, raw, wall, along, height, clearance);
      const near = behind(loaded.house, raw, wall, along, height, 0.5).items;
      out({ ...r, near }, `${wall} at ${lenRaw(along)} along, ${lenRaw(height)} up: ${r.safe ? 'no conflicts' : 'CONFLICTS'}\n${r.conflicts.map((c) => '  ! ' + line(c)).join('\n')}${r.conflicts.length ? '\n' : ''}${r.note.replace(`within ${Math.round(r.clearance * 1000)} mm`, `within ${mm(r.clearance)}`)}\nbehind within ${lenRaw(0.5)}:\n${near.map((i) => '  ' + line(i)).join('\n') || '  nothing'}`);
      return r.safe ? 0 : 3;
    } else if (sub === 'section') {
      if (!rest[0]) { console.error(HELP); return 1; }
      const s = wallSection(loaded.house, raw, rest[0]);
      out(s, `${rest[0]} (${s.frame.src}), ${lenText(s.frame.length, 2)} long, ${lenRaw(s.frame.height)} high, ${mm(s.frame.thickness)} thick\n${s.runs.map((i) => `  ${alongText(i)}, ${upText(i.z[0], i.z[1])} up  ${line(i, false)}`).join('\n') || '  no hidden runs cross this wall'}`);
    } else { console.error(`hidden: unknown command ${sub}\n${HELP}`); return 1; }
    return 0;
  } catch (e) { console.error(`hidden: ${e instanceof Error ? e.message : e}`); return e instanceof HiddenError ? 1 : 2; }
}

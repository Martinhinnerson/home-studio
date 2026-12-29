// home-studio schedule <house.yaml> [rooms|finishes|openings|items|areas|all] [--csv out.csv] [--html out.html]   (#408)
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { SCHEDULE_IDS, schedules, toCsv, toHtml, type Schedule, type ScheduleId } from '../core/schedules.ts';
import { MARK_SIGN } from '../core/certainty.ts';

const HELP = `usage: home-studio schedule <house.yaml> [rooms|finishes|openings|items|areas|all] [--csv out.csv] [--html out.html] [--json]
Room, finish, opening, item and area schedules from the model. Read-only. Values carry their certainty (✓ confirmed, ~ guessed).
  rooms     name, floor, area, perimeter, ceiling height, floor finish, wall finishes
  finishes  per material: floor m² and wall m² (net of openings) and the rooms it is in
  openings  id, type, style, size, sill, wall, rooms, swing
  items     counts per type and model, with rooms
  areas     per building: living, secondary, footprint and gross area, after SS 21054 (an estimate)
  --csv F   one CSV (a "schedule" column when several schedules)   --html F   one printable A4 page   --json   the tables as JSON
With neither file, the tables print as text.`;

export function text(s: Schedule): string {
  const rows = [s.columns.map((x) => x.label), ...[...s.rows, ...(s.totals ? [s.totals] : [])].map((r) => r.map((x) => (x.mark ? `${x.v}${MARK_SIGN[x.mark]}` : String(x.v))))];
  const w = s.columns.map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  const line = (r: string[]) => r.map((v, i) => (s.columns[i].num ? v.padStart(w[i]) : v.padEnd(w[i]))).join('  ').trimEnd();
  const body = rows.map(line);
  if (s.totals) body.splice(body.length - 1, 0, '-'.repeat(line(rows[0]).length));
  body.splice(1, 0, '-'.repeat(line(rows[0]).length));
  return [s.title, ...body, ...(s.id === 'areas' && s.note ? [s.note] : [])].join('\n');
}

export function runSchedule(argv: string[]): number {
  const pos: string[] = []; let csv: string | null = null, html: string | null = null, json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    else if (a === '--csv') csv = argv[++i] ?? '';
    else if (a === '--html') html = argv[++i] ?? '';
    else if (a === '--json') json = true;
    else pos.push(a);
  }
  const which = pos[1] ?? 'all';
  if (pos.length < 1 || pos.length > 2 || (which !== 'all' && !SCHEDULE_IDS.includes(which as ScheduleId)) || csv === '' || html === '') { console.error(HELP); return 1; }
  try {
    const path = resolve(pos[0]);
    const l = loadHouse(readFileSync(path, 'utf8'), { dir: dirname(path), lenient: true });
    if (l.problems.length) throw new Error(`${pos[0]}: ${problemText(l.problems)}`);
    const list = schedules(l.document.raw(), l.house, which === 'all' ? SCHEDULE_IDS : [which as ScheduleId]);
    if (csv) { writeFileSync(csv, toCsv(list)); console.log(`wrote ${csv}`); }
    if (html) { writeFileSync(html, toHtml(list, l.house.name, new Date().toISOString().slice(0, 10))); console.log(`wrote ${html}`); }
    if (json) console.log(JSON.stringify(list, null, 2));
    else if (!csv && !html) console.log(list.map(text).join('\n\n'));
    return 0;
  } catch (e) { console.error(e instanceof Error ? e.message : String(e)); return 2; }
}

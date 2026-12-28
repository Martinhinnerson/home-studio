// P3 (#312) · Design trials. A trial set is several layouts tried from one revision of the house, each an H1 alternative
// (core/alternatives.ts) of its own, staged in isolation on the same base text. This module is pure: it sorts an
// alternative's element changes into structural and layout ones, condenses the violations of a staged house into
// clearance and collision lists, and lines the layouts up against the base. Files and the CLI are in src/cli/trial.ts.
import { diffElements, wallOfKey, type Change } from './alternatives.ts';
import type { Metrics } from './compare-alts.ts';

export const TRIAL_PART = /^[A-Za-z0-9][\w-]{0,28}$/;   // set and layout names; the alternative is `<set>.<layout>`
export const MIN_LAYOUTS = 2, MAX_LAYOUTS = 12;
export const trialAltName = (set: string, layout: string) => `${set}.${layout}`;

/** Element lists whose change alters the building itself rather than what is placed in it. */
const STRUCTURAL = new Set(['walls', 'blocks', 'chimneys', 'stairs', 'roofs', 'roof', 'dormers', 'balconies', 'columns', 'beams', 'slabs', 'buildup_zones', 'buildings', 'floors', 'voids']);

/** Which part of the house an alternatives element key (see `elements`) belongs to. */
export function changeKind(key: string): string {
  const p = key.split('/');
  if (p[0] === 'top') return p[1];
  if (p[1] === 'floor') return 'floor';
  if (wallOfKey(key)) return 'openings';
  return p[1];
}
export const isStructural = (key: string) => { const k = changeKind(key); return k === 'floor' || k === 'openings' || STRUCTURAL.has(k); };

export interface ChangeSummary { structural: Change[]; layout: Change[] }
/** The changes base -> layout, structural ones (walls, openings, floor settings, stairs, roofs, blocks) apart. */
export function classifyChanges(baseRaw: unknown, layoutRaw: unknown): ChangeSummary {
  const all = diffElements(baseRaw, layoutRaw).filter((c) => !c.ids);
  return { structural: all.filter((c) => isStructural(c.key)), layout: all.filter((c) => !isStructural(c.key)) };
}

/** The `violations` matches (src/cli/query.ts) of one staged house, as stable strings per kind. */
export interface Findings {
  /** a door's swing or clearance zone is blocked: `<door> by <item>` */
  clearance: string[];
  /** two items overlap, or an item sits in a wall: `<a> x <b>`, `<item> in <wall>` */
  collisions: string[];
  /** items outside every room, and wall diagnostics (warnings and errors) */
  outside: string[]; walls: string[];
}
export function findingsOf(matches: readonly any[]): Findings {
  const f: Findings = { clearance: [], collisions: [], outside: [], walls: [] };
  for (const m of matches) {
    const at = (s: string) => `${m.floor}: ${s}`;
    for (const d of m.doors ?? []) for (const b of d.by ?? []) f.clearance.push(at(`${d.door} by ${b.id}${b.zone ? ` (${b.zone})` : ''}`));
    for (const o of m.overlaps ?? []) f.collisions.push(at([o.a, o.b].sort().join(' x ')));
    for (const w of m.inWalls ?? []) f.collisions.push(at(`${w.id} in ${w.wall}`));
    for (const o of m.outside ?? []) f.outside.push(at(String(o.id)));
    for (const w of m.walls ?? []) f.walls.push(at(`${w.code} ${(w.walls ?? []).join(',')}`));
  }
  for (const k of Object.keys(f) as (keyof Findings)[]) f[k] = [...new Set(f[k])].sort();
  return f;
}

export interface TrialEntry { name: string; metrics: Metrics; findings: Findings; changes?: ChangeSummary; error?: string }
export interface TrialRow {
  name: string;
  area: number; storage: { items: number; volume: number };
  clearance: { count: number; new: string[]; resolved: string[] };
  collisions: { count: number; new: string[]; resolved: string[] };
  structural: { count: number; keys: string[] };
  layoutChanges: number;
  error?: string;
}
export interface TrialComparison {
  set: string; base: string;
  rows: TrialRow[];          // the base first, then each layout
  /** the best layout per criterion (fewest problems, most storage, fewest structural changes); ties keep all */
  best: { clearance: string[]; collisions: string[]; storage: string[]; structural: string[] };
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const minus = (a: string[], b: string[]) => { const s = new Set(b); return a.filter((x) => !s.has(x)); };

/** Lines up the base (first entry) and each layout on clearance, storage, collisions and structural changes. */
export function compareTrials(set: string, baseRevision: string, entries: TrialEntry[]): TrialComparison {
  const [base] = entries;
  const rows: TrialRow[] = entries.map((e, i) => ({
    name: e.name, area: e.metrics.area, storage: { items: e.metrics.storage.items, volume: r3(e.metrics.storage.volume) },
    clearance: { count: e.findings.clearance.length, new: i ? minus(e.findings.clearance, base.findings.clearance) : [], resolved: i ? minus(base.findings.clearance, e.findings.clearance) : [] },
    collisions: { count: e.findings.collisions.length, new: i ? minus(e.findings.collisions, base.findings.collisions) : [], resolved: i ? minus(base.findings.collisions, e.findings.collisions) : [] },
    structural: { count: e.changes?.structural.length ?? 0, keys: (e.changes?.structural ?? []).map((c) => `${c.op} ${c.key}`) },
    layoutChanges: e.changes?.layout.length ?? 0,
    ...(e.error ? { error: e.error } : {}),
  }));
  const layouts = rows.slice(1).filter((r) => !r.error);
  const pick = (score: (r: TrialRow) => number) => { if (!layouts.length) return []; const b = Math.min(...layouts.map(score)); return layouts.filter((r) => score(r) === b).map((r) => r.name); };
  return { set, base: baseRevision, rows, best: { clearance: pick((r) => r.clearance.count), collisions: pick((r) => r.collisions.count), storage: pick((r) => -r.storage.volume), structural: pick((r) => r.structural.count) } };
}

export function trialTable(c: TrialComparison): string {
  const col = (s: string | number) => String(s).padStart(14);
  const d = (v: number, b: number, i: number) => (i && v !== b ? `${v} (${v > b ? '+' : ''}${r3(v - b)})` : String(v));
  const b = c.rows[0];
  const line = (label: string, f: (r: TrialRow, i: number) => string) => label.padEnd(22) + c.rows.map((r, i) => col(r.error ? 'error' : f(r, i))).join('');
  const out = [
    `trial set ${c.set} from revision ${c.base.slice(0, 12)}`,
    ''.padEnd(22) + c.rows.map((r) => col(r.name)).join(''),
    line('clearance blocked', (r, i) => d(r.clearance.count, b.clearance.count, i)),
    line('collisions', (r, i) => d(r.collisions.count, b.collisions.count, i)),
    line('storage m3', (r, i) => d(r.storage.volume, b.storage.volume, i)),
    line('storage items', (r, i) => d(r.storage.items, b.storage.items, i)),
    line('structural changes', (r) => String(r.structural.count)),
    line('layout changes', (r) => String(r.layoutChanges)),
    line('area m2', (r, i) => d(r.area, b.area, i)),
    `best: clearance ${c.best.clearance.join(', ') || '-'}; collisions ${c.best.collisions.join(', ') || '-'}; storage ${c.best.storage.join(', ') || '-'}; fewest structural ${c.best.structural.join(', ') || '-'}`,
  ];
  for (const r of c.rows.slice(1)) {
    const notes = [
      ...r.clearance.new.map((x) => `+ clearance ${x}`), ...r.clearance.resolved.map((x) => `- clearance ${x}`),
      ...r.collisions.new.map((x) => `+ collision ${x}`), ...r.collisions.resolved.map((x) => `- collision ${x}`),
      ...r.structural.keys.map((x) => `structural ${x}`), ...(r.error ? [`error: ${r.error}`] : []),
    ];
    if (notes.length) out.push(`${r.name}:`, ...notes.map((n) => '  ' + n));
  }
  return out.join('\n');
}

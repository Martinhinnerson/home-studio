// Renovation feasibility across alternatives (#394): the house as it stands and each alternative (#260) get the same
// checks (feasibility-checks.ts), and line up side by side with area, cost (when a costs file is given), the renovation
// they need (#231) and their timeline phase (#328). The recommendation lists facts only: what passes, what fails,
// which furniture has to move, which room loses its only window. It never ranks by taste.
import type { House } from './spec.ts';
import type { Metrics } from './compare-alts.ts';
import type { Renovation } from './renovation.ts';
import type { IslandResult } from './feasibility.ts';
import { assess, findingLines, type Assessment, type CheckOptions } from './feasibility-checks.ts';

export const CHECKS = ['doors', 'seating', 'appliances', 'windows', 'clearance'] as const;
export type CheckName = typeof CHECKS[number];
const LABEL: Record<CheckName, string> = { doors: 'door swings', seating: 'seating pull-out', appliances: 'appliance doors', windows: 'windows', clearance: 'clearance violations' };

export interface FeasInput {
  name: string;
  house: House;
  metrics: Metrics;
  /** the renovation from the house as it stands (none for the base) */
  renovation?: Renovation;
  status?: string; planned?: string; date?: string;
  island?: IslandResult;
  note?: string;
}
export interface FeasColumn {
  name: string;
  checks: Record<CheckName, number>;
  pass: boolean;
  findings: { check: string; text: string }[];
  /** findings the base does not have */
  added: { check: string; text: string }[];
  area: number; rooms: number;
  cost?: { total: number; currency?: string };
  scope?: { wallsDemolished: number; wallsNew: number; openingsRemoved: number; openingsAdded: number };
  furniture: { moved: string[]; removed: string[]; added: string[] };
  /** rooms that had a window in the base and have none here */
  lostWindows: string[];
  phase?: string;
  island?: { feasible: boolean; summary: string };
  note?: string;
}
export interface FeasComparison { columns: FeasColumn[]; facts: string[] }

const r2 = (v: number) => Math.round(v * 100) / 100 + 0;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function compareFeasibility(inputs: FeasInput[], o: CheckOptions = {}): FeasComparison {
  const runs: { i: FeasInput; a: Assessment }[] = inputs.map(i => ({ i, a: assess(i.house, o) }));
  const base = runs[0];
  const baseLines = new Set(findingLines(base.a).map(f => f.text));
  const columns = runs.map(({ i, a }, k): FeasColumn => {
    const findings = findingLines(a);
    const checks = { doors: a.doors.length, seating: a.seating.length, appliances: a.appliances.length,
      windows: a.windows.blocked.length + a.windows.dark.length, clearance: i.metrics.clearanceViolations };
    const moved: string[] = [], removed: string[] = [], added: string[] = [];
    if (k) {
      for (const [id, b] of Object.entries(base.a.items)) {
        const n = a.items[id];
        if (!n) removed.push(id);
        else if (Math.hypot(n.at[0] - b.at[0], n.at[1] - b.at[1]) > 0.01 || Math.abs(n.rot - b.rot) > 0.5) moved.push(id);
      }
      for (const id of Object.keys(a.items)) if (!base.a.items[id]) added.push(id);
      moved.sort(); removed.sort(); added.sort();
    }
    const lostWindows = k ? Object.entries(base.a.windows.perRoom).filter(([r, n]) => n > 0 && a.windows.perRoom[r] === 0).map(([r]) => r) : [];
    const t = i.renovation?.totals;
    return {
      name: i.name, checks, pass: CHECKS.every(c => !checks[c]) && (!i.island || i.island.feasible), findings,
      added: k ? findings.filter(f => !baseLines.has(f.text)) : [],
      area: i.metrics.area, rooms: i.metrics.roomCount,
      ...(i.metrics.cost ? { cost: { total: i.metrics.cost.total, ...(i.metrics.cost.currency ? { currency: i.metrics.cost.currency } : {}) } } : {}),
      ...(t ? { scope: { wallsDemolished: t.wallsDemolished.length, wallsNew: t.wallsNew.length, openingsRemoved: t.openingsRemoved, openingsAdded: t.openingsAdded } } : {}),
      furniture: { moved, removed, added }, lostWindows,
      ...(i.status ? { phase: `${i.status}${i.planned ? ' ' + i.planned : i.date ? ' ' + i.date : ''}` } : {}),
      ...(i.island ? { island: { feasible: i.island.feasible, summary: i.island.summary } } : {}),
      ...(i.note ? { note: i.note } : {}),
    };
  });
  return { columns, facts: facts(columns) };
}

function facts(cols: FeasColumn[]): string[] {
  const out: string[] = [], [base, ...alts] = cols;
  const failed = (c: FeasColumn) => CHECKS.filter(k => c.checks[k]).map(k => `${LABEL[k]} ${c.checks[k]}`).concat(c.island && !c.island.feasible ? ['island'] : []);
  for (const c of cols) {
    const f = failed(c);
    out.push(f.length ? `${c.name} fails ${f.join(', ')}` : `${c.name} passes every check`);
  }
  for (const c of alts) {
    if (c.added.length) out.push(`${c.name} adds ${plural(c.added.length, 'problem')} the house does not have: ${c.added.map(a => a.text).join('; ')}`);
    const fixed = base.findings.filter(f => !c.findings.some(g => g.text === f.text));
    if (fixed.length) out.push(`${c.name} clears ${plural(fixed.length, 'problem')} of the house: ${fixed.map(a => a.text).join('; ')}`);
    const { moved, removed } = c.furniture;
    out.push(!moved.length && !removed.length ? `${c.name} keeps all furniture in place`
      : `${c.name} needs ${plural(moved.length, 'move')}${moved.length ? ` (${moved.join(', ')})` : ''}${removed.length ? ` and removes ${removed.join(', ')}` : ''}`);
    for (const r of c.lostWindows) out.push(`${c.name} removes the only window of ${r}`);
    const s = c.scope;
    if (s && (s.wallsDemolished || s.wallsNew)) out.push(`${c.name} demolishes ${r2(s.wallsDemolished)} m and builds ${r2(s.wallsNew)} m of wall`);
    if (s && (s.openingsRemoved || s.openingsAdded)) out.push(`${c.name} removes ${plural(s.openingsRemoved, 'opening')} and adds ${s.openingsAdded}`);
    if (s && !s.wallsDemolished && !s.wallsNew && !s.openingsRemoved && !s.openingsAdded) out.push(`${c.name} needs no building work`);
    if (c.area !== base.area) out.push(`${c.name} has ${r2(Math.abs(c.area - base.area))} m2 ${c.area > base.area ? 'more' : 'less'} floor area`);
  }
  const costed = cols.filter(c => c.cost);
  if (costed.length > 1) {
    const lo = costed.reduce((p, q) => (q.cost!.total < p.cost!.total ? q : p));
    out.push(`lowest cost: ${lo.name} (${lo.cost!.total}${lo.cost!.currency ? ' ' + lo.cost!.currency : ''})`);
  }
  if (alts.length > 1) {
    const n = (c: FeasColumn) => CHECKS.reduce((s, k) => s + c.checks[k], 0);
    const least = Math.min(...alts.map(n)), best = alts.filter(c => n(c) === least).map(c => c.name);
    if (best.length < alts.length) out.push(`fewest failed checks: ${best.join(', ')} (${least})`);
  }
  return out;
}

export function feasibilityTable(r: FeasComparison): string {
  const W = Math.max(14, ...r.columns.map(c => c.name.length + 2));
  const row = (label: string, vals: string[]) => label.padEnd(22) + vals.map(v => v.padStart(W)).join('');
  const cols = r.columns, chk = (n: number) => (n ? `FAIL ${n}` : 'pass');
  const lines = [row('', cols.map(c => c.name)),
    ...CHECKS.map(k => row(LABEL[k], cols.map(c => chk(c.checks[k])))),
    ...(cols.some(c => c.island) ? [row('island', cols.map(c => (c.island ? (c.island.feasible ? 'fits' : 'FAIL') : '-')))] : []),
    row('area m2', cols.map(c => String(c.area))), row('rooms', cols.map(c => String(c.rooms))),
    ...(cols.some(c => c.cost) ? [row('cost', cols.map(c => (c.cost ? String(c.cost.total) : '-')))] : []),
    row('walls demolished m', cols.map(c => (c.scope ? String(r2(c.scope.wallsDemolished)) : '-'))),
    row('walls new m', cols.map(c => (c.scope ? String(r2(c.scope.wallsNew)) : '-'))),
    row('openings -/+', cols.map(c => (c.scope ? `${c.scope.openingsRemoved}/${c.scope.openingsAdded}` : '-'))),
    row('furniture moved', cols.map((c, i) => (i ? String(c.furniture.moved.length + c.furniture.removed.length) : '-'))),
    ...(cols.some(c => c.phase) ? [row('phase', cols.map(c => c.phase ?? '-'))] : []),
    '', ...r.facts.map(f => '- ' + f)];
  for (const c of cols) if (c.findings.length) lines.push('', `${c.name}:`, ...c.findings.map(f => `  ${f.check}: ${f.text}`));
  for (const c of cols) if (c.note) lines.push(`note ${c.name}: ${c.note}`);
  return lines.join('\n');
}

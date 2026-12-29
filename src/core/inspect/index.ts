// H10 (#269) · The inspection tour: every geometric defect detector over a house, ranked by severity × size, with
// repeats folded into one finding ("and 5 similar") and an ignore list (`--ignore`, the house's `inspect: {ignore}`).
// Pure: a normalized house in, findings out. The CLI (cli/tour.ts) frames and renders a thumbnail of each.
import type { House } from '../spec.ts';
import type { BodyOptions } from '../../geom/clearance.ts';
import { CATALOGUE } from '../../app/catalogue.ts';
import { itemFindings } from './items.ts';
import { stairFindings } from './stairs.ts';
import { terrainFindings } from './terrain.ts';
import { surfaceFindings } from './surfaces.ts';
import { layoutFindings } from './layout.ts';
import { gardenFindings } from './garden.ts';
import { byRules } from './by-rule.ts';
import { inEveryState } from '../part-states.ts';
import type { Detector, Finding } from './types.ts';

export type { Finding, Detector, InspectSeverity, Box3 } from './types.ts';
export const DETECTORS: Detector[] = ['floating', 'clipping', 'stairs', 'terrain', 'surfaces', 'doors', 'windows', 'walkway', 'placement'];

/** A type's nominal size (w, d, h) when the file gives none: the size the 3D builds it at (an island 0.91 m high). The
 *  default for inspectHouse, so the API and the `tour` CLI judge the same bodies (#519): without it an island with no height
 *  was read as 0.5 m high and the plant on it as floating. */
export const nominalSize = (type: string): number[] | undefined => CATALOGUE.find(c => c.type === type)?.size;

export interface InspectOptions extends BodyOptions {
  /** refs, ids, places, finding keys or detector names to leave out */
  ignore?: readonly string[];
  /** the most findings to return (after folding repeats) */
  max?: number;
  /** every finding on its own (no folding of repeats), with `reaches` on the door findings (preview --collisions) */
  detail?: boolean;
}

export interface InspectReport {
  version: 1;
  counts: { high: number; medium: number; low: number; total: number; ignored: number; folded: number };
  findings: Finding[];
  /** more findings than --max */
  truncated?: number;
}

/** The house's own ignore list: `inspect: {ignore: [...]}`. */
export function houseIgnore(raw: unknown): string[] {
  const v = (raw as { inspect?: { ignore?: unknown } } | null)?.inspect?.ignore;
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

const ignored = (f: Finding, list: Set<string>) =>
  list.has(f.detector) || list.has(f.key) || list.has(f.ref) || (!!f.place && list.has(f.place)) || f.ids.some(i => list.has(i));

/** The findings an ignore list leaves in, and how many (by key) it sets aside. The one rule, for the tour and `check`. */
export function setAside(findings: readonly Finding[], ignore: readonly string[] = []): { kept: Finding[]; aside: number } {
  const skip = new Set(ignore);
  const kept = findings.filter(f => !ignored(f, skip));
  return { kept, aside: new Set(findings.filter(f => ignored(f, skip)).map(f => f.key)).size };
}

/** Every finding in one state of the house (part-states.ts), before what is set aside and folded. */
function findingsIn(house: House, opts: InspectOptions): Finding[] {
  const layout = layoutFindings(house, opts);
  // a thing through a wall is one finding (placement), not also its clipping into that wall
  const through = new Set(layout.filter(f => f.detector === 'placement' && f.ids.length === 2).map(f => f.ids.join('|')));
  const items = itemFindings(house, { ...opts, nominal: opts.nominal ?? nominalSize }).filter(f => !(f.detector === 'clipping' && through.has(f.ids.join('|'))));
  const all = [...items, ...stairFindings(house), ...terrainFindings(house), ...surfaceFindings(house), ...layout, ...gardenFindings(house, { ...opts, nominal: opts.nominal ?? nominalSize })];
  const seen = new Set<string>();
  return byRules(house, all).filter(f => !seen.has(f.key) && !!seen.add(f.key));
}

export function inspectHouse(house: House, opts: InspectOptions = {}): InspectReport {
  const unique = inEveryState(house, (h) => findingsIn(h, opts), (f) => f.key);     // today's house and the planned one, never both at once (#935)
  const { kept, aside } = setAside(unique, opts.ignore);
  kept.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  // repeats: the first (worst) of each group stands for the rest
  const lead = new Map<string, Finding>(), out: Finding[] = [];
  let folded = 0;
  for (const f of kept) {
    const g = !opts.detail && f.group && lead.get(f.group);
    if (g) {
      g.similar ??= { count: 0, refs: [] };
      g.similar.count++; g.similar.refs.push(f.ref); folded++;
      continue;
    }
    const copy = { ...f };
    if (f.group) lead.set(f.group, copy);
    out.push(copy);
  }
  for (const f of out) if (f.similar) f.reason += ` (and ${f.similar.count} similar)`;
  const n = (s: Finding['severity']) => out.filter(f => f.severity === s).length;
  const max = opts.max ?? Infinity;
  return {
    version: 1,
    counts: { high: n('high'), medium: n('medium'), low: n('low'), total: out.length, ignored: aside, folded },
    findings: out.slice(0, max),
    ...(out.length > max ? { truncated: out.length - max } : {}),
  };
}

// The review of suggested retaining walls (#383) without its page: what the person chose, laid over the core's
// suggestions, and their words. The rules, the checks and the commands are those of `home-studio suggest-walls`
// (geom/retaining-suggest.ts); nothing is decided here about where a wall is needed.
import { showLength } from '../core/display-units.ts';
import { FEATURE_TYPES, retainAt } from '../core/site-features.ts';
import type { House, P2 } from '../core/spec.ts';
import { editSuggestion, heldTop, suggestionCommand, suggestWalls, toWall, type SuggestionEdit, type WallSuggestion } from '../geom/retaining-suggest.ts';
import type { EditCommand } from './commands.ts';
export { toWall };
import { msg, t } from './i18n.ts';

/** What the person said about one suggestion, by its id: it holds when the house changes under the review. */
export interface Choice { keep?: boolean; path?: P2[]; height?: number; thickness?: number }
export interface Row {
  id: string;
  /** the suggestion with the person's changes */
  s: WallSuggestion;
  keep: boolean;
  /** changes that no longer fit the ground, left out of `s` */
  lost: ('path' | 'height')[];
}

/** A height typed to the centimetre may be this much under the exact one, m. */
const ROUNDED = 0.01 + 1e-6;

/** How high the wall stands where it is highest: the ground it holds and its parapet. */
export const wallHeight = (s: WallSuggestion): number => s.heights.max + (s.parapet ?? 0);
export const wallThickness = (s: WallSuggestion): number => s.thickness ?? FEATURE_TYPES.wall.width!;
/** The least height that still holds the ground, to the centimetre. */
export const leastHeight = (s: WallSuggestion): number => Math.floor(s.heights.max * 100 + 1e-6) / 100;

/** The suggestion as the person has it. A change the ground no longer allows is left out and named. */
export function withChoice(house: House, base: WallSuggestion, c: Choice): Row {
  const lost: Row['lost'] = [];
  let s = base;
  if (c.path) try { s = editSuggestion(house, s, { path: c.path }); } catch { lost.push('path'); }
  const more: SuggestionEdit = {};
  if (c.thickness !== undefined) more.thickness = c.thickness;
  if (c.height !== undefined) {
    if (c.height < s.heights.max - ROUNDED) lost.push('height');
    else more.top = heldTop(s) + Math.max(0, c.height - s.heights.max);
  }
  if (Object.keys(more).length) s = editSuggestion(house, s, more);
  return { id: base.id, s, keep: !s.rejected.length && c.keep !== false, lost };
}

export interface Reviewed { base: Map<string, WallSuggestion>; rows: Row[] }

/** The house's suggestions, longest first, with the choices made so far. */
export function reviewWalls(house: House, choices: ReadonlyMap<string, Choice>, all = suggestWalls(house)): Reviewed {
  return { base: new Map(all.map((s) => [s.id, s])), rows: all.map((s) => withChoice(house, s, choices.get(s.id) ?? {})) };
}

/** The commands that add the kept walls, as `suggest-walls --accept` gives them. */
export const reviewCommands = (rows: Row[]): EditCommand[] => rows.filter((r) => r.keep).map((r) => suggestionCommand(r.s) as EditCommand);

/** The wall line cut at its corners and where its heights bend, each point with the ground beside it (above grade). */
export function wallLine(s: WallSuggestion): { p: P2; low: number; high: number }[] {
  const ring = s.closed ? [...s.path, s.path[0]!] : s.path, out: { p: P2; low: number; high: number }[] = [];
  const add = (p: P2, at: number) => { const r = retainAt(s.retain, at); out.push({ p, low: Math.min(r.upper, r.lower), high: Math.max(r.upper, r.lower) + (s.parapet ?? 0) }); };
  let from = 0;
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1]!, b = ring[i]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    add(a, from);
    for (const { at } of s.retain.stations ?? []) { const u = (at - from) / L; if (u > 1e-6 && u < 1 - 1e-6) add([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u], at); }
    from += L;
  }
  add(ring[ring.length - 1]!, from);
  return out;
}

// ---- words: the core says these in English for the command line ----

/** The thing it stands beside, by the name it has in the house. */
export function sourceText(s: WallSuggestion): string {
  const edge = / \((right|left) edge\)$/.exec(s.source);
  return edge ? s.source.slice(0, edge.index) + ' ' + t(edge[1] === 'right' ? msg('(right edge)') : msg('(left edge)')) : s.source;
}
export const sizeText = (s: WallSuggestion): string => t('{length} long, up to {height} high', { length: showLength(s.length), height: showLength(wallHeight(s)) });

export function whyText(s: WallSuggestion, moved: boolean): string {
  const height = showLength(s.heights.max);
  if (moved) return t('You moved it. The ground differs by up to {height} across it.', { height });
  if (s.kind === 'deck' || s.kind === 'ramp') return t('The edge stands up to {height} above the ground beside it.', { height });
  return t(s.retain.lower < s.retain.upper ? msg('The ground beside it slopes {slope} % and drops up to {height}.') : msg('The ground beside it slopes {slope} % and rises up to {height}.'), { slope: Math.round(s.slope * 100), height });
}

/** Why it cannot be added. */
export const rejectedText = (why: string): string => {
  const [, by, far, together] = /^moves the ground by (.+?) at .+, more than (.+?) from it(, together)?/.exec(why) ?? [];
  if (by) return t(together ? msg('With the other walls added too, the ground farther than {distance} from it would move by {height}.') : msg('The ground farther than {distance} from it would move by {height}.'), { height: by, distance: far! });
  return why.startsWith('outside the parcel') ? t('It goes outside the property line.')
    : why.startsWith('crosses the parcel') ? t('It crosses the property line.')
      : why.startsWith('crosses the house') ? t('It runs through the house.') : why;
};

/** An end where a step is left in the ground. */
export function openEndText(s: WallSuggestion): string {
  const open = (s.ends ?? []).filter((e) => e.status === 'open');
  return open.length ? t('A step of {height} is left in the ground at an open end.', { height: showLength(Math.max(...open.map((e) => e.step))) }) : '';
}

/** Why a moved corner was refused. */
export const pathRefusal = (message: string): string =>
  message.includes('no level difference') ? t('The ground is level there: a wall would hold nothing back.')
    : message.includes('are not suggested') ? t('The wall would be too short.')
      : message.includes('coincide') ? t('Two corners would lie on the same spot.') : message;

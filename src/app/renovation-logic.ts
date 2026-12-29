// #436 / #450: the DOM-free part of the renovation view. What an alternative's standing is, the house it would give,
// the existing/proposed pair, and the dates the timeline scrubber stops at. Pure: texts in, data out.
import { takeOnto } from '../core/adopt.ts';
import type { Alternative } from '../core/alternatives.ts';
import { applyLook } from '../core/look.ts';
import { renovation, type Renovation } from '../core/renovation.ts';
import type { TimelineEvent, TimelinePhase } from '../core/timeline.ts';
import { stageCommands } from './commands.ts';

/** The alternative's own house text: its snapshot, or its ops replayed on its base (as cli/alt.ts altText). */
export function altHouseText(a: Alternative): string {
  if (a.text != null) return a.text;
  if (a.look) return applyLook(a, a.base.text).text;      // #855
  if (!a.ops?.length) return a.base.text;
  const maxOps = (a as { capture?: unknown }).capture && a.ops.length > 100 ? { maxOps: a.ops.length } : {};      // a traced plan is a long batch (#612)
  return stageCommands(a.base.text, a.ops as never, false, maxOps).document.toString();
}

/** Where an alternative stands. `idea`: no status, so nothing is decided. */
export type Standing = 'idea' | 'proposed' | 'approved' | 'scheduled' | 'built';
export const standingOf = (a: Pick<Alternative, 'status' | 'adopted'>): Standing =>
  a.adopted || a.status === 'done' ? 'built' : a.status ?? 'idea';
export const undecided = (s: Standing): boolean => s === 'idea' || s === 'proposed';

export type PhasePlan = { renovation: Renovation; proposed: string } | { conflicts: string[] } | { error: string };
/** The house as open (`existing`) and with the alternative taken onto it. Nothing is written. */
export function phasePlan(existing: string, a: Alternative): PhasePlan {
  try {
    const m = takeOnto(a, altHouseText(a), existing);
    if (m.mode === 'conflict' || m.text == null) return { conflicts: m.conflicts.map((c) => c.key) };
    return { renovation: renovation(existing, m.text, { dir: '.' }), proposed: m.text };
  } catch (e) { return { error: (e as Error).message }; }
}

/** The alternatives that are on the timeline (those with a status); the unreadable ones are named. */
export function timelinePhases(alts: Alternative[]): { phases: TimelinePhase[]; broken: string[] } {
  const phases: TimelinePhase[] = [], broken: string[] = [];
  for (const a of alts) {
    if (!a.status) continue;
    try {
      phases.push({ name: a.name, status: a.status, date: a.date != null ? String(a.date) : undefined, planned: a.planned != null ? String(a.planned) : undefined, base: a.base.text, text: altHouseText(a) });
    } catch { broken.push(a.name); }
  }
  return { phases, broken };
}

/** Whether the house file itself holds anything dated: a `timeline:` or an `installs:` history. */
export function hasDates(raw: unknown): boolean {
  if (Array.isArray(raw)) return raw.some(hasDates);
  if (!raw || typeof raw !== 'object') return false;
  return Object.entries(raw).some(([k, v]) => ((k === 'timeline' || k === 'installs') && !!v && typeof v === 'object') || hasDates(v));
}

/** The last moment a date stands for, comparable as text: houseAt shows the end of the period. */
const end = (d: string) => (d + '-99-99').slice(0, 10);
export interface Stop { date: string; today: boolean }
/** Where the scrubber stops: every date an event has, and today. Undated events never get a place. */
export function timelineStops(events: TimelineEvent[], today: string): Stop[] {
  const dates = new Set(events.flatMap((e) => (e.date ? [e.date] : [])));
  dates.add(today);
  return [...dates].sort((a, b) => (end(a) < end(b) ? -1 : end(a) > end(b) ? 1 : a.length - b.length)).map((date) => ({ date, today: date === today }));
}

export const localDay = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

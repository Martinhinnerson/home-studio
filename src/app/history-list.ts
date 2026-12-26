// The undo history as a list (#583): every state this session's undo stack can reach, newest first, and how many
// steps of undo or redo lead to each. Pure; history-list-ui.ts draws it.
import type { Change } from './changes.ts';
import type { History } from './history.ts';
import { t, tn } from './i18n.ts';

export interface Row {
  /** the number of edits applied in this state: 0 is the house before the oldest kept step */
  pos: number;
  label: string;
  /** when the edit was made; none for the first row */
  at?: number;
  place: 'undone' | 'now' | 'done';
  saved: boolean;
}

export function historyRows(history: History<Change>, current: string, saved: string | null): Row[] {
  const { done, undone } = history.steps;
  const cur = done.length, last = cur + undone.length;
  const textAt = (p: number) => (p < cur ? done[p]!.text : p === cur ? current : undone[p - cur - 1]!.text);
  // the saved state: the nearest one that reads as the file does
  let mark = -1;
  for (let d = 0; mark < 0 && saved !== null && d <= last; d++) {
    if (cur - d >= 0 && textAt(cur - d) === saved) mark = cur - d;
    else if (cur + d <= last && textAt(cur + d) === saved) mark = cur + d;
  }
  const rows: Row[] = [];
  for (let pos = last; pos >= 0; pos--) {
    const step = pos === 0 ? null : pos <= cur ? done[pos - 1]! : undone[pos - cur - 1]!;
    const change = step?.change;
    const label = !step ? (cur + undone.length >= history.limit ? t('Before the oldest step kept') : t('House as opened'))
      : (change?.disk ? change.label : change?.words ?? change?.label) ?? t('Edited YAML');
    rows.push({ pos, label, at: step?.at, place: pos > cur ? 'undone' : pos === cur ? 'now' : 'done', saved: pos === mark });
  }
  return rows;
}

/** The step the file on disk has, among a session's steps; undefined when it is none of them. */
export const savedPos = (rows: readonly Row[]): number | undefined => rows.find((r) => r.saved)?.pos;

/** What is not saved, in a sentence. `known`: there is a saved text to compare with (a restored draft has none). */
export function sinceSaving(rows: readonly Row[], known: boolean, dirty: boolean): string {
  if (!known) return t('The open house is a draft that is not saved yet.');
  if (!dirty) return t('Everything is saved.');
  const n = rows.find((r) => r.place === 'now')!.pos - (savedPos(rows) ?? NaN);
  if (n > 0) return tn(n, '{n} change is not saved yet.', '{n} changes are not saved yet.');
  if (n < 0) return tn(-n, '{n} saved change is taken back; that is not saved yet.', '{n} saved changes are taken back; that is not saved yet.');
  return t('There are changes that are not saved yet.');
}

/** How many of the steps are named in a summary. */
const NAMED = 3;

/** What going to `pos` would do, from the rows' own words. */
export function summary(rows: Row[], pos: number): string {
  const cur = rows.find((r) => r.place === 'now')!.pos;
  if (pos === cur) return t('This is the house as it is now.');
  const back = pos < cur;
  const passed = rows.filter((r) => (back ? r.pos > pos && r.pos <= cur : r.pos > cur && r.pos <= pos));
  if (!back) passed.reverse();          // in the order they are done
  const what = passed.slice(0, NAMED).map((r) => r.label).join(', ')
    + (passed.length > NAMED ? ' ' + tn(passed.length - NAMED, 'and {n} more', 'and {n} more') : '');
  return back
    ? tn(passed.length, 'Takes back {n} step: {what}', 'Takes back {n} steps: {what}', { what })
    : tn(passed.length, 'Does {n} step again: {what}', 'Does {n} steps again: {what}', { what });
}

export function ago(at: number, now: number): string {
  const s = Math.max(0, Math.floor((now - at) / 1000));
  if (s < 60) return t('just now');
  if (s < 3600) return t('{n} min ago', { n: Math.floor(s / 60) });
  return t('{n} h ago', { n: Math.floor(s / 3600) });
}

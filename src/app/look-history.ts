// Back and forward through what has been looked at (#316), without DOM. A thing is remembered by what identifies it
// in the house file (an item's uid, a room's key, a wall's id or ends), never by its place in a list, so a deleted
// wall is skipped and not mistaken for the next one. Never touches the undo history. Tested in test/look-history.test.ts.
import { canBack, canForward, navBack, navCurrent, navForward, navPrune, navPush, navStart, type NavHistory } from '../core/nav-history.ts';

export interface Looked { uid?: string; kind: string; index?: number; path: (string | number)[] }
export type Place = { uid: string } | { src: string };

const floorIndex = (raw: any, id: string): number => (raw?.floors ?? []).findIndex((f: any) => String(f?.id) === id);
const at = (raw: any, path: (string | number)[]): any => path.reduce((v: any, k) => v?.[k], raw);
const wallKey = (w: any): string => String(w?.id ?? JSON.stringify(Array.isArray(w) ? w : [w?.from, w?.to]));
const openingKey = (w: any, o: any): string => String(o?.id ?? `${wallKey(w)}@${o?.type}@${o?.offset}`);
/** "ground.walls[2]" from ['floors', 0, 'walls', 2]. */
export function srcOf(raw: any, path: (string | number)[]): string {
  const rest = path[0] === 'floors' ? path.slice(2) : path;
  return rest.reduce<string>((s, k) => (typeof k === 'number' ? `${s}[${k}]` : s ? `${s}.${k}` : k), path[0] === 'floors' ? String(raw.floors[Number(path[1])]?.id) : '');
}

export function identify(raw: any, s: Looked): string {
  if (s.uid) return JSON.stringify(['u', s.uid]);
  const [top, fi, list] = s.path;
  if (top === 'floors') {
    const floor = String(raw?.floors?.[Number(fi)]?.id), v = at(raw, s.path.slice(0, 4));
    if (list === 'rooms' && s.path.length === 4) return JSON.stringify(['r', floor, String(v?.key)]);
    if (list === 'walls' && s.kind === 'wall') return JSON.stringify(['w', floor, wallKey(v)]);
    if (list === 'walls' && s.kind === 'opening') return JSON.stringify(['o', floor, openingKey(v, v?.openings?.[Number(s.path[5] ?? s.index)])]);
  }
  return JSON.stringify(['s', s.path, at(raw, s.path)]);
}

/** Where that thing is now, or null when it is gone. `has` says whether an item uid exists. */
export function resolve(raw: any, id: string, has: (uid: string) => boolean): Place | null {
  const [kind, a, b] = JSON.parse(id) as [string, any, any];
  if (kind === 'u') return has(a) ? { uid: a } : null;
  if (kind === 's') {
    const path = a as (string | number)[], list = at(raw, path.slice(0, -1)), want = JSON.stringify(b), last = path.at(-1);
    if (!Array.isArray(list)) return JSON.stringify(at(raw, path)) === want ? { src: srcOf(raw, path) } : null;
    const k = JSON.stringify(list[Number(last)]) === want ? Number(last) : list.findIndex((v) => JSON.stringify(v) === want);
    return k < 0 ? null : { src: srcOf(raw, [...path.slice(0, -1), k]) };
  }
  const fi = floorIndex(raw, a);
  if (fi < 0) return null;
  const f = raw.floors[fi];
  if (kind === 'r') {
    const i = (f.rooms ?? []).findIndex((r: any) => String(r?.key) === b);
    return i < 0 ? null : { src: `${a}.rooms[${i}]` };
  }
  for (const [i, w] of (f.walls ?? []).entries()) {
    if (kind === 'w') { if (wallKey(w) === b) return { src: `${a}.walls[${i}]` }; continue; }
    const j = (w?.openings ?? []).findIndex((o: any) => openingKey(w, o) === b);
    if (j >= 0) return { src: `${a}.walls[${i}].openings[${j}]` };
  }
  return null;
}

/** The history the editor keeps: push what is selected, step to what was looked at before. */
export class LookHistory {
  private h: NavHistory<string> = navStart<string>();
  private path: string | null = null;      // the selection's place: the same place with another identity was edited

  reset(): void { this.h = navStart<string>(); this.path = null; }

  /** The selection is now this (null: nothing). */
  look(sel: { id: string; path: (string | number)[] } | null): void {
    if (!sel) { this.path = null; return; }
    const path = JSON.stringify(sel.path);
    if (path === this.path && this.h.index >= 0) this.h = { ...this.h, entries: this.h.entries.map((e, i) => (i === this.h.index ? sel.id : e)) };
    else this.h = navPush(this.h, sel.id);
    this.path = path;
  }

  /** The entry a step would show, without moving: with nothing selected, back shows the current one again. */
  peek(dir: -1 | 1, selected: boolean, keep: (id: string) => boolean): { id: string; next: NavHistory<string> } | null {
    const h = navPrune(this.h, keep);
    const cur = navCurrent(h);
    if (dir < 0 && !selected && cur !== undefined) return { id: cur, next: h };
    if (dir < 0 ? !canBack(h) : !canForward(h)) return null;
    const next = dir < 0 ? navBack(h) : navForward(h);
    return { id: navCurrent(next)!, next };
  }

  /** Takes the step peek() found. */
  take(step: { next: NavHistory<string> }, path: (string | number)[]): void {
    this.h = step.next;
    this.path = JSON.stringify(path);
  }
}

// How much detail the 3D view is drawn with while editing (#837): Settings ▸ 3D quality ▸ Detail. Kept in this browser,
// so a laptop can have less than a desktop, and never in the house. Only the editor's own views: pictures, films, what
// is published and Live's Graphics choice are not touched. What it changes is what a frame costs the graphics
// chip: the pixels drawn and the shadows (docs/rendering-profiles.md). Nothing of the house is hidden.
import { PROFILES } from '../viewer/profiles.ts';

export type Detail = 'high' | 'medium' | 'low';
export interface DetailLook { /** The most pixels drawn for one of the screen's. */ ratio: number; /** The shadow map's side; 0: no shadows. */ shadows: number }
export const DETAIL: Record<Detail, DetailLook> = {
  high: { ratio: PROFILES.studio.pixelRatioCap, shadows: 2048 },
  medium: { ratio: 1.25, shadows: 1024 },
  low: { ratio: 1, shadows: 0 },
};
export const isDetail = (v: unknown): v is Detail => typeof v === 'string' && Object.hasOwn(DETAIL, v);

const KEY = 'home-studio:detail';
let now: Detail = 'high';
try { const kept = globalThis.localStorage?.getItem(KEY); if (isDetail(kept)) now = kept; } catch { /* storage unavailable */ }
const told = new Set<() => void>();

export const detail = (): Detail => now;
export const detailLook = (): DetailLook => DETAIL[now];
/** The pixel ratio of the editor's 3D views on this screen. */
export const editRatio = (): number => Math.min(DETAIL[now].ratio, globalThis.devicePixelRatio || 1);
export const onDetail = (fn: () => void): (() => void) => { told.add(fn); return () => told.delete(fn); };

export function setDetail(to: Detail): void {
  if (to === now) return;
  now = to;
  try { globalThis.localStorage?.setItem(KEY, to); } catch { /* storage unavailable */ }
  for (const fn of told) fn();
}

export function mountDetail(choice: HTMLSelectElement): void {
  choice.value = now;
  choice.onchange = () => { if (isDetail(choice.value)) setDetail(choice.value); };
  onDetail(() => { choice.value = now; });
}

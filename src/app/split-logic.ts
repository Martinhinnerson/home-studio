// The pure parts of "Side by side" (split-view.ts): the divider's share, its keys, what it remembers, and which
// parts of the model belong to a plan layer. No DOM: test/split-logic.test.ts.

import type { PlanLayer } from './plan-pick.ts';

/** Where the split is offered: not on a phone, upright or lying down. */
export const WIDE = '(min-width: 900px) and (min-height: 480px)';
export const MIN_SHARE = 0.25, MAX_SHARE = 0.75, DEFAULT_SHARE = 0.5;

/** The plan pane's share of the width, within bounds; anything else is the default. */
export function clampShare(share: unknown): number {
  const n = typeof share === 'string' && share.trim() ? Number(share) : share;
  if (typeof n !== 'number' || !Number.isFinite(n)) return DEFAULT_SHARE;
  return Math.round(Math.min(MAX_SHARE, Math.max(MIN_SHARE, n)) * 1000) / 1000;
}

/** The share after a key on the divider; null: not a divider key. */
export function keyShare(key: string, shift: boolean, share: number): number | null {
  const step = shift ? 0.1 : 0.02;
  if (key === 'ArrowLeft') return clampShare(share - step);
  if (key === 'ArrowRight') return clampShare(share + step);
  if (key === 'Home') return MIN_SHARE;
  if (key === 'End') return MAX_SHARE;
  if (key === 'Enter') return DEFAULT_SHARE;
  return null;
}

/** The share for a pointer at x over an area from `left`, `width` wide. */
export function pointerShare(x: number, left: number, width: number): number {
  return width > 0 ? clampShare((x - left) / width) : DEFAULT_SHARE;
}

export type Pane = 'plan' | '3d';
/** The pane that `at`, just pressed, scrolled over or given the focus, belongs to: the camera keys move it from then
 *  on (#851). The plan's floating bars and lists are the whole editor's and choose nothing, except its zoom buttons. */
export function paneUsed(at: { closest(selector: string): unknown } | null, was: Pane): Pane {
  if (at?.closest('#split-3d')) return '3d';
  return at?.closest('#viewport') && (!at.closest('.float') || at.closest('#nav')) ? 'plan' : was;
}

const WALLS = new Set(['walls', 'wall_upper', 'facade', 'trim']);
/** The plan layer a part of the model belongs to, for hiding it in the 3D pane; null: none. `devices`: the uids
 *  of the floors' devices, lamps and sensors (the plan's Devices layer). */
export function layerOf(x: { role?: unknown; uid?: unknown }, devices: ReadonlySet<string>): PlanLayer | null {
  const role = String(x.role ?? ''), uid = x.uid === undefined ? '' : String(x.uid);
  if (uid && (devices.has(uid) || devices.has(uid.split('/')[0]!))) return 'devices';
  if (role === 'lamp') return 'devices';
  if (role === 'furniture') return 'items';
  if (WALLS.has(role)) return 'walls';
  if (role === 'door' || role === 'window') return 'openings';
  if (role === 'stairs') return 'stairs';
  return null;
}

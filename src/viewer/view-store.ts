// Device-scope saved views (#258, G3): kept in this browser's localStorage, one key per project, the same view shape
// as the house file's `views:`. Project views win on a clash (same id, or same name ignoring case) unless the
// device view is marked `override: true`. Pure apart from the Storage it is given.
import type { SavedView } from './contract.ts';
import { viewOf } from '../core/views.ts';
import { readStored, removeStored } from './stored.ts';

export interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
export type DeviceView = SavedView & { override?: boolean };

export const deviceKey = (project: string): string => `home-studio-views:${project}`;

/** The device's views for a project; entries that no longer parse are dropped, never thrown. */
export function loadDeviceViews(store: StorageLike | null | undefined, project: string): DeviceView[] {
  let raw: unknown;
  try { raw = JSON.parse((store && readStored(deviceKey(project), store)) ?? '[]'); } catch { return []; }
  if (!Array.isArray(raw)) return [];
  const out: DeviceView[] = [];
  raw.forEach((r, i) => {
    try { const v: DeviceView = viewOf(r, `device views[${i}]`); if ((r as any)?.override === true) v.override = true; out.push(v); } catch { /* skip */ }
  });
  return out;
}

/** Adds or replaces (by id) one device view. Returns false when storage refused (private mode, full). */
export function saveDeviceView(store: StorageLike | null | undefined, project: string, view: DeviceView): boolean {
  const all = loadDeviceViews(store, project).filter((v) => v.id !== view.id);
  all.push(view);
  try { store!.setItem(deviceKey(project), JSON.stringify(all)); return true; } catch { return false; }
}

export function deleteDeviceView(store: StorageLike | null | undefined, project: string, id: string): boolean {
  const all = loadDeviceViews(store, project), rest = all.filter((v) => v.id !== id);
  if (rest.length === all.length) return false;
  try { rest.length ? store!.setItem(deviceKey(project), JSON.stringify(rest)) : removeStored(deviceKey(project), store!); return true; } catch { return false; }
}

export interface MergedView { view: SavedView; scope: 'project' | 'device' }

/** Project views first, then the device's: a clash keeps the project's, unless the device view is marked override. */
export function mergeViews(project: readonly SavedView[], device: readonly DeviceView[]): MergedView[] {
  const key = (v: SavedView) => (v.name ?? v.id).trim().toLowerCase();
  const out: MergedView[] = project.map((view) => ({ view, scope: 'project' as const }));
  for (const d of device) {
    const i = out.findIndex((m) => m.view.id === d.id || key(m.view) === key(d));
    const { override, ...view } = d;
    if (i < 0) out.push({ view, scope: 'device' });
    else if (override && out[i].scope === 'project') out[i] = { view, scope: 'device' };
  }
  return out;
}

// The neighbours' GeoJSON beside the house (`site.context`, #406), as the editor makes and reads it (#794). Pure:
// no page and no network. Nothing here puts a coordinate in a message.
import { contextBuildings, type SiteGeo } from '../core/geo.ts';
import { changedByHand, type Collection } from '../core/neighbour-merge.ts';
import { safeRelativePath } from '../io/project-deps.ts';

export type { Collection } from '../core/neighbour-merge.ts';

/** `<house>.context.geojson`, the name `geo fetch-context` gives it. */
export function contextName(houseFile: string): string {
  const name = `${houseFile.replace(/\.(ya?ml|hstudio)$/i, '')}.context.geojson`;
  return safeRelativePath(name) && !name.includes('/') ? name : 'house.context.geojson';
}

export const fileBytes = (file: Collection): Uint8Array => new TextEncoder().encode(JSON.stringify(file) + '\n');

/** Who the outlines of a file come from. */
export function originOf(file: unknown): 'osm' | 'lm' | 'other' {
  const f = file as { source?: unknown; attribution?: unknown; features?: { properties?: { osm_id?: unknown } }[] } | null;
  if (String(f?.source ?? '').includes('Lantmäteriet')) return 'lm';
  if (String(f?.attribution ?? '').includes('OpenStreetMap')) return 'osm';
  return !f?.source && !f?.attribution && !!f?.features?.length && f.features.every((x) => x?.properties?.osm_id !== undefined) ? 'osm' : 'other';
}

/** Whether a file is still as fetching from OpenStreetMap leaves it: one line of JSON, every outline with its way
 *  number and no other words than fetching writes, and looking as it did when it came (#894). Anything else may be somebody's work, and is not replaced unsaid. */
export function asFetched(text: string): boolean {
  try {
    const f = JSON.parse(text);
    if (originOf(f) !== 'osm' || f.source !== undefined || JSON.stringify(f) !== text.trimEnd() || !Array.isArray(f.features) || changedByHand(f)) return false;
    const known = new Set(['osm_id', 'building', 'height', 'building:levels']);
    return f.features.every((x: any) => x?.properties?.osm_id !== undefined && Object.keys(x.properties).every((k) => known.has(k)));
  } catch { return false; }
}

/** Several answers as one file, each building once. */
export function merged(files: readonly Collection[]): Collection {
  const seen = new Set<unknown>();
  return { ...files[0]!, type: 'FeatureCollection', features: files.flatMap((f) => f.features).filter((x: any) => {
    const id = x?.properties?.osm_id ?? x;
    return !seen.has(id) && !!seen.add(id);
  }) };
}

/** How many of them are drawn as neighbours: as the viewer counts, so the house's own buildings (their middle on the
 *  plot) are not among them. Throws for what is no GeoJSON. */
export const neighbourCount = (file: unknown, geo: SiteGeo, plot?: readonly number[], radius?: number): number => contextBuildings(file, geo, { plot, radius }).length;

// The file may change under the same name, so what is drawn from it is told.
let changes = 0;
export const neighbourFileChanged = (): void => { changes++; };
export const neighbourFileVersion = (): number => changes;

// The files beside house.glb and twin.json that a publish sends: building.json (the building data per floor, for
// drawings; always, #497), and those that make Home Assistant create sensors: derived-entities.json (K8, #285) and
// sun.json (K10, #287). One function for `home-studio publish` (src/cli/publish.ts) and for Publish in the Home
// Assistant panel (#490: the build worker, or the page without one), so both send the same files under the same
// conditions. The sensor files exist only when the house opts in; the integration keeps every version in a folder
// of its own, so a house that stops opting in publishes a version without the file.
import { neighbours } from '../build.ts';
import { derivedPayload, DERIVED_FILE } from '../core/derived-entities.ts';
import type { House } from '../core/spec.ts';
import { builtOnly } from '../core/house-parts.ts';
import { SUN_FILE, sunTable } from '../core/sun-table.ts';
import type { ReadFile } from '../io/contracts.ts';

export interface HaExtraFiles {
  files: Map<string, Uint8Array>;
  /** Entries of ha_entities.sun that name nothing. */
  unresolved: string[];
  /** Why sun.json has no sun times (no location), when it has none. */
  sunUnavailable?: string;
  /** site.context, when the sun table was computed without it (unreadable, or no site.geo). */
  contextLeftOut?: string;
}

export interface HaExtraOptions {
  /** Reads site.context, the neighbours that shade. */
  readFile: ReadFile;
  /** When the sun table is computed (ISO). */
  now: string;
  /** build()'s `building`: building.json. */
  building: Record<string, unknown>;
}

export const BUILDING_FILE = 'building.json';

const json = (v: unknown) => new TextEncoder().encode(JSON.stringify(v, null, 1));

/** `raw` is the house file as parsed (HouseDocument.raw()), `house` the normalized house the build is made of. */
export async function haExtraFiles(house: House, raw: unknown, o: HaExtraOptions): Promise<HaExtraFiles> {
  house = builtOnly(house);   // a planned part (#843) makes no sensors
  const out: HaExtraFiles = { files: new Map([[BUILDING_FILE, json(o.building)]]), unresolved: [] };
  // deterministic (no clock), so it never changes a version alone
  if (house.ha_entities || house.ha_sensors?.some((d) => d.publish)) out.files.set(DERIVED_FILE, json(derivedPayload(house, raw, { draft: true })));
  if (house.ha_entities?.sun?.length) {
    const context = await neighbours(house, o.readFile);
    const table = sunTable(house, raw, { now: o.now, neighbours: context });
    if (table) {
      out.files.set(SUN_FILE, json(table));
      out.unresolved = table.unresolved ?? [];
      if (!table.available) out.sunUnavailable = table.reason;
      if (house.site.context && !context) out.contextLeftOut = house.site.context;
    }
  }
  return out;
}

// Whether a selected room says which Home Assistant area it is in (#707): only when there is a Home Assistant to speak
// of, that is the house already binds something to it, or a connection is set up. To everyone else "Unassigned" reads as
// something left undone. The area's field among the room's keys is there either way.
import { usedEntities } from '../ha/match.ts';
import { haStatus, onHaEntities } from './ha-data.ts';
import { fetchFeatures, inHomeAssistant } from './hosted.ts';

/** A room in an area, or anything with an entity. */
export function houseBindsHa(raw: any): boolean {
  return (raw?.floors ?? []).some((f: any) => (f?.rooms ?? []).some((r: any) => !!r?.area)) || usedEntities(raw).size > 0;
}

let connected = false;
let asked: Promise<void> | null = null;

/** Whether this editor has a Home Assistant: it runs inside one, or its server has a connection set up. */
function ask(found: () => void): void {
  asked ??= fetchFeatures().then(async (r) => {
    if (!r.ok || (await r.json()).ha !== true) return;
    onHaEntities((s) => { if (s) connected = true; });       // set up later, in Settings
    if ((await haStatus())?.configured) { connected = true; found(); }
  }).catch(() => {});
}

/** `again` draws the panel once more when the server's answer says there is a connection after all. */
export function showsHaArea(raw: unknown, again: () => void): boolean {
  if (connected || inHomeAssistant() || houseBindsHa(raw)) return true;
  ask(again);
  return false;
}

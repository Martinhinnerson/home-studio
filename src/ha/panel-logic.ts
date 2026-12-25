// The Home Assistant panel's decisions that need no page (src/ha/panel-host.ts): whether Home Assistant has a house to
// edit (#646), and what to say when it refuses a publish (#647).

/** What Home Assistant holds for the editor: its draft, else the published house.yaml, else nothing. */
export type DraftSource = 'draft' | 'published' | 'none';

/** Is there a house in Home Assistant to open? 'none': the panel opens nothing and offers the choices instead, so that
 *  no blank house is saved or published by itself. */
export function hasHouse(d: { text: string | null; source: DraftSource }): boolean {
  return d.source !== 'none' && d.text !== null;
}

export interface HouseCounts { name: string; floors: number; rooms: number; walls: number }

/** A house's name and its floors, rooms and walls (a house as `HouseDocument.house()` makes it). */
export function houseCounts(house: { name?: string; floors?: readonly { rooms?: readonly unknown[]; walls?: readonly unknown[] }[] }): HouseCounts {
  const floors = house.floors ?? [];
  return {
    name: house.name ?? '',
    floors: floors.length,
    rooms: floors.reduce((n, f) => n + (f.rooms?.length ?? 0), 0),
    walls: floors.reduce((n, f) => n + (f.walls?.length ?? 0), 0),
  };
}

/** No rooms and no walls: nothing that should ever replace a published house. */
export const isEmptyHouse = (c: HouseCounts): boolean => c.rooms === 0 && c.walls === 0;

/** The refusal Home Assistant lets be overridden with force: the house replaces a very different one (the integration
 *  answers 409 {"message", "reason": "different_house"}; its panel passes the reason on as the error's code and
 *  `reason`). Any other refusal, such as a stale revision (409 with no reason), is not: force would not help. */
export const DIFFERENT_HOUSE = 'different_house';
export function isRefusal(e: unknown): e is { code: string; message: string; reason?: string } {
  const x = e as { code?: unknown; message?: unknown; reason?: unknown } | null;
  return !!x && (x.reason === DIFFERENT_HOUSE || x.code === DIFFERENT_HOUSE) && typeof x.message === 'string' && x.message.trim() !== '';
}

/** The refusal dialog: Home Assistant's reason, the house being published, and whether "Publish anyway" is offered
 *  (never for an empty house). */
export function refusal(message: string, house: HouseCounts): { reason: string; house: HouseCounts; anyway: boolean } {
  return { reason: message.trim(), house, anyway: !isEmptyHouse(house) };
}

/** Would saving `next` as the draft in Home Assistant replace another house that is kept there (#660)? `draft` is the
 *  house the draft holds, null when there is none. Another name is another house, and so is an empty house over one
 *  with rooms or walls; the same house, edited, is not. */
export function replacesOther(draft: HouseCounts | null, next: HouseCounts): boolean {
  if (!draft) return false;
  const name = (s: string) => s.trim().toLowerCase();
  return name(draft.name) !== name(next.name) || (isEmptyHouse(next) && !isEmptyHouse(draft));
}

/** How long to wait before trying again to read Home Assistant's draft after `failures` failed tries (#661): 1 s,
 *  2 s, 4 s … and at most 30 s. */
export const retryDelay = (failures: number): number => Math.min(30_000, 1000 * 2 ** Math.max(0, failures - 1));

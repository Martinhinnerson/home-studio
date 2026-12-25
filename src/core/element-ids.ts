// Door element ids (#609): the rule the twin's elements, the register and the 3D parts share.
//
//   door:<name>             the door's name, slugged, a leading "Door " (in the house's language) left off
//   door:<building>:<name>  a detached building's door whose name another building already gives a door
//
// Door names need only be unique within one building: when two buildings give a door the same id, the house's own
// keeps it (else the building whose first floor comes first in the file) and every other building's door gets its
// building's name. Ids without a clash never change, so a register written before keeps working. Two doors with the
// same name in one building still clash: normalize refuses that house.

/** The ids' slug: lower case, Nordic letters folded, everything else a dash (spec.py slug). */
export function slug(s: unknown): string {
  let t = String(s).toLowerCase();
  for (const [a, b] of [['å', 'a'], ['ä', 'a'], ['ö', 'o'], ['é', 'e'], ['ü', 'u'], ['ø', 'o'], ['æ', 'ae']] as const)
    t = t.split(a).join(b);
  return t.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** The word a door's name may start with, per house language; ids leave it off. */
export const DOOR_WORDS: Record<string, string[]> = { en: ['Door'], sv: ['Dörr', 'Door'] };

/** A door's id from its name alone: door:<slug>. */
export function doorBaseId(name: string, language = 'en'): string {
  const words = DOOR_WORDS[language] ?? DOOR_WORDS.en;
  const word = words.find((w) => name.startsWith(w + ' '));
  return 'door:' + slug(word !== undefined ? name.slice(word.length + 1) : name);
}

export interface DoorRef { name: string; src?: string; element?: string }
export interface DoorFloor { id: string; building?: string | null; doors: DoorRef[] }

/** Gives each door that needs one its building-qualified id in `element` (left out where the plain id holds), and
 *  returns the clashes that remain: two doors with the same id in one building. Floors in file order. */
export function assignDoorIds(floors: DoorFloor[], language = 'en'): string[] {
  const groups = new Map<string, { building: string | null; door: DoorRef }[]>();
  const rank = new Map<string | null, number>();
  floors.forEach((f, i) => { const b = f.building || null; if (!rank.has(b)) rank.set(b, b === null ? -1 : i); });
  for (const f of floors)
    for (const d of f.doors) {
      delete d.element;
      const id = doorBaseId(d.name, language);
      groups.set(id, [...(groups.get(id) ?? []), { building: f.building || null, door: d }]);
    }
  const ids = new Map<string, DoorRef[]>();
  for (const [id, list] of groups) {
    const owner = list.map((e) => e.building).sort((a, b) => rank.get(a)! - rank.get(b)!)[0];
    for (const e of list) {
      const own = e.building === owner ? id : `door:${slug(e.building)}:${id.slice(5)}`;
      if (own !== id) e.door.element = own;
      ids.set(own, [...(ids.get(own) ?? []), e.door]);
    }
  }
  const problems: string[] = [];
  for (const [id, list] of [...ids].sort((a, b) => (a[0] < b[0] ? -1 : 1)))
    if (list.length > 1) problems.push(`doors with the same id ${id}: ${list.map((d) => `'${d.name}'${d.src ? ` (${d.src})` : ''}`).join(', ')}; door names are unique within a building (give the doors different names)`);
  return problems;
}

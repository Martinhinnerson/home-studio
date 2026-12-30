// A kitchen run's joined worktop (#944) is no thing in the file, so it has no uid: what moves its cabinets on the screen
// before the file has changed (a drag, a wall that takes them along) moves it too, when all of them move the same way.

/** The joined worktops whose cabinets are all among `uids`, by the first cabinet of each: they move with that one. */
export function worktopsWith<T extends { userData: Record<string, any> }>(objectsWhere: (pred: (x: Record<string, any>) => boolean) => T[], uids: readonly string[]): Map<string, T[]> {
  const all = new Set(uids), out = new Map<string, T[]>();
  if (all.size < 2) return out;
  for (const o of objectsWhere((x) => Array.isArray(x.over) && x.over.every((u: string) => all.has(u)))) out.set(o.userData.over[0], [...(out.get(o.userData.over[0]) ?? []), o]);
  return out;
}

/** Where a joined worktop goes when its cabinets have gone `by` ("dx dy", undefined where one has not moved): the same
 *  way when they all went it, else nowhere. */
export function together(by: readonly (string | undefined)[]): string | undefined {
  return by.length && by.every((b) => b !== undefined && b === by[0]) ? by[0] : undefined;
}

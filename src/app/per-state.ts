// Something worked out from the house, once per state of the house (#786). `state` is an object that stands for one
// state and is never changed: the editor's `raw` (frozen, one per state of the file) or a normalized house. The side
// panel is drawn again for every change and every selection; what it shows of the whole house (how much is checked,
// the walls against the floor above) is the same until the house is another.

const kept = new WeakMap<object, Map<string, unknown>>();

/** `make()`, or what it gave for this `state` and `key` before. What it gives is shared: read it, never change it. */
export function perState<T>(state: object, key: string, make: () => T): T {
  let by = kept.get(state);
  if (!by) kept.set(state, (by = new Map()));
  if (!by.has(key)) by.set(key, make());
  return by.get(key) as T;
}

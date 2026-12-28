// Settings kept in the browser are called home-studio-*. house3d-* is the product's old name: it is still read
// when the new key is missing, so that nothing chosen earlier is lost. Writes go to the new key, with plain
// setItem. These throw what the storage throws, like the calls they stand in for.
export const oldKey = (key: string): string => key.replace(/^home-studio-/, 'house3d-');

export function readStored(key: string, store: Pick<Storage, 'getItem'> = localStorage): string | null {
  return store.getItem(key) ?? store.getItem(oldKey(key));
}

/** Forgets a setting under both names, so that a cleared choice does not come back from the old one. */
export function removeStored(key: string, store: Pick<Storage, 'removeItem'> = localStorage): void {
  store.removeItem(key);
  store.removeItem(oldKey(key));
}

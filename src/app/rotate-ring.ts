// The ring round a selected item that turns it (#581). In the world it goes round the item; on the screen it is no
// larger than MAX_PX in radius, so a big or close thing does not get a ring wider than the view, and no smaller than
// MIN_PX, so its knob stays clear of the size handles of a small one. test/app-rotate-ring.test.ts.
export type P = [number, number];

export const MIN_PX = 36, MAX_PX = 110;
/** How far outside the item's corners the ring goes, metres. */
const MARGIN = 0.25;

/** `capped`: the ring is inside the item's corners. */
export function ringRadius(size: readonly number[], metresPerPixel: number): { R: number; capped: boolean } {
  const usual = Math.hypot(size[0]!, size[1]!) / 2 + MARGIN;
  if (!(metresPerPixel > 0)) return { R: usual, capped: false };
  const R = Math.min(Math.max(usual, MIN_PX * metresPerPixel), MAX_PX * metresPerPixel);
  return { R, capped: R < usual - 1e-9 };
}

/** Is `p` on the item's footprint (turned `deg` about `c`)? A press there on a capped ring moves the item. */
export function onFootprint(p: P, c: P, size: readonly number[], deg: number): boolean {
  const a = (-deg * Math.PI) / 180, dx = p[0] - c[0], dy = p[1] - c[1];
  return Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= size[0]! / 2 && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= size[1]! / 2;
}

// A detached building with a place of its own (#603, docs/design/buildings.md). twin.json floors[k].frame is
// {at, rot}; everything on such a floor is written in the building's own metres. The viewer turns the points
// into the site's once, when it reads the twin (siteTwin), and hangs the floor's model in a group that carries
// the frame, so the floor's root stays in the site's coordinates like every other floor. Rectangles cannot be
// turned: walls stay in the building's own metres, and whoever tests one takes the point into them first
// (frameOfFloor, toOwn). Without a frame anywhere the twin is used as it is.
import { boxOnSite, rectRing, toOwn, toSite, type SiteFrame } from '../core/frame.ts';

export { boxOnSite, rectRing, toOwn, toSite, type SiteFrame };

type Twin = Record<string, any>;

export function frameOfFloor(twin: Twin | null | undefined, floor: string | null | undefined): SiteFrame | undefined {
  const f = floor ? twin?.floors?.[floor]?.frame : undefined;
  return f && Array.isArray(f.at) && Number.isFinite(f.rot) ? f : undefined;
}

/** The twin with every position on a framed floor given on the site. The same object back when no floor has a
 *  frame. Walls keep their rectangles (the building's own metres) but lose `src` and `line`: the card's wall
 *  editor, which draws in the site's metres, then leaves them alone. Elements keep their own rectangles as
 *  `own_box` and `own_rects`; `box` and `rects` become the upright boxes round them on the site. */
export function siteTwin<T extends Twin>(twin: T): T {
  if (!Object.keys(twin.floors ?? {}).some((k) => frameOfFloor(twin, k))) return twin;
  const out: Twin = structuredClone(twin);
  const of = (floor: unknown) => frameOfFloor(out, floor as string);
  // a point (x, y and whatever follows, such as the height) onto the site; a direction only turns
  const point = (f: SiteFrame, p: number[]) => [...toSite(f, p), ...p.slice(2)];
  const direction = (f: SiteFrame, v: number[]) => [...toSite({ at: [0, 0], rot: f.rot }, v), ...v.slice(2)];
  const move = (o: any, key: string, f: SiteFrame) => { if (Array.isArray(o?.[key])) o[key] = point(f, o[key]); };
  for (const l of out.lamps ?? []) {
    const f = of(l.floor);
    if (!f) continue;
    l.points = l.points.map((p: number[]) => point(f, p));
    if (l.halo) l.halo = l.halo.map((p: number[]) => point(f, p));
    if (Array.isArray(l.aim)) l.aim = direction(f, l.aim);
  }
  for (const [list, key] of [[out.rooms, 'center'], [out.leaks, 'point'], [out.power, 'point']] as const)
    for (const x of list ?? []) { const f = of(x.floor); if (f) move(x, key, f); }
  for (const c of out.cameras ?? []) {
    const f = of(c.floor);
    if (!f) continue;
    move(c, 'at', f);
    if (c.fan) c.fan = c.fan.map((p: number[]) => point(f, p));
  }
  const grid = of(out.grid?.floor);
  if (grid) for (const k of ['box', 'street', 'entry']) move(out.grid, k, grid);
  const car = of(out.car?.floor);
  if (car) {
    move(out.car, 'label', car);
    if (Array.isArray(out.car.cable)) out.car.cable = out.car.cable.map((p: number[]) => point(car, p));
  }
  for (const p of out.electrical?.points ?? []) {
    const f = of(p.floor);
    if (!f) continue;
    move(p, 'at', f);
    if (Array.isArray(p.normal)) p.normal = direction(f, p.normal);
  }
  for (const e of out.elements ?? []) {
    const f = of(e.floor);
    if (!f) continue;
    if (e.box) {
      const [x0, y0, z0, x1, y1, z1] = e.box, b = boxOnSite(f, [x0, y0, x1, y1]);
      e.own_box = e.box;
      e.box = [b[0], b[1], z0, b[2], b[3], z1];
    }
    if (e.rects) { e.own_rects = e.rects; e.rects = e.rects.map((r: number[]) => boxOnSite(f, r)); }
  }
  for (const [k, ws] of Object.entries((out.walls ?? {}) as Record<string, any[]>)) if (of(k))
    for (const w of ws) { delete w.src; delete w.line; }
  return out as T;
}

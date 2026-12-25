// Walk at eye height (#586): straight into game mode's first person (core.ts, _game), in the room that was in view
// or at the entrance, and back to the camera as it was. Nothing here walks: the figure, the walkable map, doors
// and stairs are game mode's. For hosts without the card's game bar (Home Studio's Render): they give the bar and
// the "use" button game mode writes to. The card has its own way in and does not use this file.

/** Eye height above the floor, m. */
export const EYE = 1.6;

/** A place on the site, in the house file's coordinates (x east, y north). `heading`: degrees clockwise from north. */
export interface WalkAt { floor?: string | undefined; x: number; y: number; heading?: number | undefined }

/** A room as the choice of a start needs it. x, z: the viewer's own axes (z = -north). */
export interface WalkRoom { key: string; floor: string; x: number; z: number; area: number; holds(x: number, z: number): boolean }

export interface WalkStart { floor: string; x: number; z: number; room: WalkRoom | null }

/** Where to start: the room that holds the point looked at, on the floor looked at; else the entrance (the hall of
 *  the floor looked at, or of the base floor), else that floor's largest room, else any room. */
export function pickStart(rooms: readonly WalkRoom[], view: { floor: string | null; base: string; target: { x: number; z: number } | null; hall: (floor: string) => string | null }): WalkStart | null {
  const { floor, base, target, hall } = view;
  if (floor && target) {
    const inside = rooms.filter((r) => r.floor === floor && r.holds(target.x, target.z)).sort((a, b) => a.area - b.area)[0];
    if (inside) return { floor, x: target.x, z: target.z, room: inside };
  }
  const f = floor ?? base, largest = (list: readonly WalkRoom[]) => [...list].sort((a, b) => b.area - a.area)[0];
  const entrance = hall(f);
  const room = rooms.find((r) => r.floor === f && r.key === entrance) ?? largest(rooms.filter((r) => r.floor === f)) ?? largest(rooms);
  return room ? { floor: room.floor, x: room.x, z: room.z, room } : null;
}

/** The way to face. `free(face)`: how far one can walk that way, m (face: radians, forward is (sin, cos) in x, z).
 *  The wanted way when there is room that way, else the longest. */
export function pickFace(free: (face: number) => number, wanted: number | null): number {
  if (wanted !== null && free(wanted) >= 1.2) return wanted;
  let best = wanted ?? 0, far = -1;
  for (let i = 0; i < 16; i++) {
    const face = (i / 16) * Math.PI * 2, d = free(face);
    if (d > far + 0.05) { far = d; best = face; }
  }
  return best;
}

/** A compass heading as game mode's `face`. */
export const faceOfHeading = (deg: number): number => Math.atan2(Math.sin((deg * Math.PI) / 180), -Math.cos((deg * Math.PI) / 180));

export interface WalkParts {
  /** The bar: needs an element with data-k="room", which game mode fills. */
  bar: HTMLElement;
  /** The "use" button (game mode marks it with .can when there is something to use). */
  use: HTMLElement;
}

/** The rooms of the viewer's model. */
function roomsOf(core: any): WalkRoom[] {
  const out: WalkRoom[] = [];
  for (const [key, r] of Object.entries(core._rooms ?? {}) as [string, any][]) {
    const floor = r.def?.floor, f = floor && core._floors[floor];
    if (!f) continue;
    const box = (r.box ??= core._ownBox(r.node, f.frame));
    out.push({ key, floor, x: r.def.center[0], z: -r.def.center[1], area: (box.max.x - box.min.x) * (box.max.z - box.min.z),
      holds: (x, z) => {
        const [px, pz] = f.frame ? core._ownXZ(f.frame, { x, z }) : [x, z];
        return px >= box.min.x && px <= box.max.x && pz >= box.min.z && pz <= box.max.z;
      } });
  }
  return out;
}

/** A free place on the floor itself, as near (x, z) as there is, inside the room. */
function spawn(core: any, start: WalkStart): { x: number; z: number; y: number } {
  const nav = core._buildNav(start.floor), level = core._floors[start.floor].z;
  for (let r = 0; r < 40; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
    if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
    const x = start.x + di * nav.C, z = start.z + dj * nav.C;
    if (start.room && !start.room.holds(x, z)) continue;
    const y = core._navAt(nav, x, z, level);
    if (y != null) return { x, z, y };
  }
  return core._navSpawn(nav, start.x, start.z, level);
}

/** Start walking in first person. `at`: a place to start at; without it the room in view, or the entrance.
 *  `onEnd` runs however game mode ends. False when the viewer is not ready or already walking. */
export function startWalk(core: any, parts: WalkParts, at?: WalkAt, onEnd?: () => void): boolean {
  if (!core?._ready || core._game) return false;
  const cam = core._getCam();
  const named = at?.floor ?? cam.floor;
  const floor: string | null = core._floors[named] ? named : null;
  const target = at ? { x: at.x, z: -at.y } : floor ? { x: cam.target[0], z: -cam.target[1] } : null;
  const start = pickStart(roomsOf(core), { floor, base: core._base, target, hall: (f) => core._hallOn(f)?.key ?? null })
    ?? { floor: floor ?? core._base, x: target?.x ?? core._site.center.x, z: target?.z ?? core._site.center.z, room: null };

  if (!core._wrap.querySelector('.aim')) core._wrap.appendChild(Object.assign(core._wrap.ownerDocument.createElement('div'), { className: 'aim' }));
  core._gameEl = parts.bar;
  core._useBtn = parts.use;
  if (core._floor !== start.floor) core._setFloor(start.floor, true);
  delete core._setGame;                                 // the class's own again
  core._setGame(true);
  if (!core._game) return false;
  core._gameCam('first');
  const g = core._game, p = spawn(core, start), nav = core._buildNav(start.floor);
  g.eye = EYE;
  g.arrowsWalk = true;
  g.floor = start.floor;
  g.pos.set(p.x, 0, p.z);
  g.y = p.y;
  g.figY = null;
  g.snap = true;
  const free = (face: number) => {
    const dx = Math.sin(face), dz = Math.cos(face);
    let d = 0.1, y = p.y;
    for (; d < 7; d += 0.1) {
      const x = p.x + dx * d, z = p.z + dz * d, ny = core._navAt(nav, x, z, y);
      if (ny == null || (start.room && !start.room.holds(x, z))) break;
      y = ny;
    }
    return d;
  };
  g.face = pickFace(free, at?.heading === undefined ? null : faceOfHeading(at.heading));

  // however it ends (the card's keys, a view of all floors, focus()): tell the host once
  const own = core._setGame;
  core._setGame = (on: boolean, keepView?: boolean) => {
    if (on) return own.call(core, on, keepView);
    delete core._setGame;
    own.call(core, on, keepView);
    onEnd?.();
  };
  core._invalidate();
  return true;
}

/** Where the walker is now, to start there again (after the model is built anew). */
export function walkPlace(core: any): WalkAt | null {
  const g = core?._game;
  if (!g) return null;
  const heading = (Math.atan2(Math.sin(g.face), -Math.cos(g.face)) * 180) / Math.PI;
  return { floor: g.floor, x: g.pos.x, y: -g.pos.z, heading: (heading + 360) % 360 };
}

/** Stop walking and put the camera (getCamera()'s value) back as it was. */
export function stopWalk(core: any, before?: any): void {
  if (!core) return;
  if (core._game) core._setGame(false, true);
  if (!before) return;
  core._setFloor(before.floor, true);
  core._setCam(before, false);
  core._resize();
}

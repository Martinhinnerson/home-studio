// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// Where the house stands: its site, and the outline of its outer walls.
import * as THREE from 'three';
import { frameOfFloor, toOwn } from './frames.ts';
import { isWithin } from './within.ts';
import { groundFn, isTwinTerrain } from './terrain.ts';

// Where the house stands (twin.json `site`, Blender metres), with defaults from the outer walls.
// Returns three.js values: center/outdoor (Vector3), plot {x0, x1, z0, z1}, footprint {x0, x1, z0, z1}.
export function siteFrom(twin) {
  const s = twin.site || {};
  let fp = s.footprint;
  if (!fp) {
    const rs = Object.values(twin.walls || {}).flat().filter((w) => w.outer).map((w) => w.rect);
    fp = rs.length ? [Math.min(...rs.map((r) => r[0])), Math.min(...rs.map((r) => r[1])), Math.max(...rs.map((r) => r[2])), Math.max(...rs.map((r) => r[3]))]
      : [0, 0, 10, 10];
  }
  const plot = s.plot || [fp[0] - 12, fp[1] - 10, fp[2] + 12, fp[3] + 12];
  const c = s.center || [(fp[0] + fp[2]) / 2, (fp[1] + fp[3]) / 2];
  const o = s.outdoor_center || [(plot[0] + plot[2]) / 2, (plot[1] + plot[3]) / 2];
  // the ground's height at a three.js (x, z): site.terrain's grid (#159), and past the plot its slope carried on
  // and levelling out; flat at grade without terrain. `low`/`high`: its range over the plot.
  const grade = s.grade ?? 0, terrain = isTwinTerrain(s.terrain), at = groundFn(s.terrain, grade);
  const hs = terrain ? s.terrain.h.map((v) => v / 100) : [grade];
  return {
    footprint: { x0: fp[0], x1: fp[2], z0: -fp[3], z1: -fp[1] },
    plot: { x0: plot[0], x1: plot[2], z0: -plot[3], z1: -plot[1] },
    center: new THREE.Vector3(c[0], 0, -c[1]),
    outdoor: new THREE.Vector3(o[0], 0, -o[1]),
    grade,
    terrain,
    ground: (x, z) => at(x, -z),
    low: Math.min(...hs), high: Math.max(...hs),
    lift: s.lift ?? 4.5,
    roof: s.roof,             // {axis: x|y (the ridge's direction), ridge (its y or x), half, eave, slope, low}
    latitude: s.latitude, longitude: s.longitude,
    // where it is on the earth (#406): {lat, lon, north (the bearing of +y), anchor}; the neighbours' outlines
    geo: s.geo && Number.isFinite(Number(s.geo.lat)) && Number.isFinite(Number(s.geo.lon))
      ? { lat: Number(s.geo.lat), lon: Number(s.geo.lon), north: Number(s.geo.north) || 0, anchor: Array.isArray(s.geo.anchor) ? s.geo.anchor : [0, 0] } : null,
    north: (s.geo && Number(s.geo.north)) || 0,
    context: Array.isArray(s.context) ? s.context : null,
    within: isWithin(s.within) ? s.within : null,      // the building the home is in (#917)
  };
}

// The house's outline from its outer walls (every floor), as a 10 cm grid: a cell is in the house
// when the outside can't reach it without crossing an outer wall, so bays and L-shapes work. Grown
// by `grow` metres, so things standing against a wall still count. Blender metres (x east, y north).
// Without outer walls, the footprint rectangle.
// (x, y) is on the site; the walls of a building with a place of its own (#603) are an outline of their own,
// in its own metres, asked about the point as that building sees it.
export function houseOutline(twin, site, grow = 0.3, floor = null) {
  const by = new Map();                            // one set of walls per frame ('' the site's)
  for (const k of floor ? [floor] : Object.keys(twin.walls || {})) {
    const rs = ((twin.walls || {})[k] || []).filter((w) => w.outer).map((w) => w.rect);
    if (!rs.length) continue;
    const frame = frameOfFloor(twin, k), key = frame ? `${frame.at},${frame.rot}` : '';
    if (!by.has(key)) by.set(key, { frame, rs: [] });
    by.get(key).rs.push(...rs);
  }
  const F = site.footprint;
  if (!by.size) return { inside: (x, y) => x >= F.x0 - grow && x <= F.x1 + grow && y >= -F.z1 - grow && y <= -F.z0 + grow };
  const parts = [...by.values()].map((g) => ({ frame: g.frame, grid: outlineGrid(g.rs, grow) }));
  if (parts.length === 1 && !parts[0].frame) return parts[0].grid;
  return { inside: (x, y) => parts.some((p) => p.grid.inside(...toOwn(p.frame, [x, y]))) };
}

// One floor's outline from its own outer walls, in its own metres (a building with a place of its own: as it
// sees itself), as houseOutline's grid; null when the floor has no outer walls, or when they have a gap (a house
// being drawn): the outline then holds the walls alone, which shows as most rooms' middles lying outside it.
export function floorOutline(twin, floor, grow = 0) {
  const rs = ((twin.walls || {})[floor] || []).filter((w) => w.outer).map((w) => w.rect);
  if (!rs.length) return null;
  const grid = outlineGrid(rs, grow), rooms = (twin.rooms || []).filter((r) => r.floor === floor && r.center);
  return rooms.length && rooms.filter((r) => !grid.inside(r.center[0], r.center[1])).length > rooms.length / 2 ? null : grid;
}

function outlineGrid(rs, grow) {
  const S = 0.1, pad = Math.ceil(grow / S) + 2;
  const x0 = Math.min(...rs.map((r) => r[0])) - pad * S, y0 = Math.min(...rs.map((r) => r[1])) - pad * S;
  const nx = Math.ceil((Math.max(...rs.map((r) => r[2])) - x0) / S) + pad, ny = Math.ceil((Math.max(...rs.map((r) => r[3])) - y0) / S) + pad;
  const g = new Uint8Array(nx * ny);                 // 0 not known yet, 1 wall, 2 outside
  for (const r of rs) {                              // a wall takes every cell it touches, so small gaps at corners close
    for (let j = Math.floor((r[1] - y0) / S); j <= Math.floor((r[3] - y0) / S); j++)
      for (let i = Math.floor((r[0] - x0) / S); i <= Math.floor((r[2] - x0) / S); i++) g[j * nx + i] = 1;
  }
  const todo = [0];
  g[0] = 2;
  while (todo.length) {
    const c = todo.pop(), i = c % nx, j = (c - i) / nx;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= nx || b >= ny || g[b * nx + a]) continue;
      g[b * nx + a] = 2;
      todo.push(b * nx + a);
    }
  }
  const k = Math.round(grow / S), house = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (g[j * nx + i] === 2) continue;
    for (let b = Math.max(0, j - k); b <= Math.min(ny - 1, j + k); b++)
      for (let a = Math.max(0, i - k); a <= Math.min(nx - 1, i + k); a++) house[b * nx + a] = 1;
  }
  return {
    inside: (x, y) => {
      const i = Math.floor((x - x0) / S), j = Math.floor((y - y0) / S);
      return i >= 0 && j >= 0 && i < nx && j < ny && house[j * nx + i] === 1;
    },
  };
}

// The house's outline (houseOutline) as a few rectangles in the scene's x, z (x0, z0, x1, z1), for a shader:
// the 10 cm cells, greedily joined into the widest, then tallest runs. More than 8: the footprint instead;
// no real notch: the box round them.
export function houseRects(plan, F) {
  const S = 0.1, nx = Math.ceil((F.x1 - F.x0) / S) + 6, nz = Math.ceil((F.z1 - F.z0) / S) + 6, x0 = F.x0 - 3 * S, z0 = F.z0 - 3 * S;
  const cell = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) cell[j * nx + i] = plan.inside(x0 + (i + 0.5) * S, -(z0 + (j + 0.5) * S)) ? 1 : 0;
  const out = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    if (cell[j * nx + i] !== 1) continue;
    let w = 1;
    while (i + w < nx && cell[j * nx + i + w] === 1) w++;
    let h = 1;
    const full = (b) => { for (let a = i; a < i + w; a++) if (cell[b * nx + a] !== 1) return false; return true; };
    while (j + h < nz && full(j + h)) h++;
    for (let b = j; b < j + h; b++) for (let a = i; a < i + w; a++) cell[b * nx + a] = 2;
    out.push([x0 + i * S, z0 + j * S, x0 + (i + w) * S, z0 + (j + h) * S]);
  }
  const big = out.filter((r) => (r[2] - r[0]) * (r[3] - r[1]) > 0.5);   // slivers left by the grid don't matter
  if (!big.length || big.length > 8) return [[F.x0, F.z0, F.x1, F.z1]];
  // each rectangle costs the garden's shaders a test per lamp (about 2 ms a frame for a second one), so
  // only a real notch (an L, a terrace in a corner: 3 m² or more) is worth it; else the box round them
  const box = [Math.min(...big.map((r) => r[0])), Math.min(...big.map((r) => r[1])), Math.max(...big.map((r) => r[2])), Math.max(...big.map((r) => r[3]))];
  const gap = (box[2] - box[0]) * (box[3] - box[1]) - big.reduce((t, r) => t + (r[2] - r[0]) * (r[3] - r[1]), 0);
  return gap < 3 ? [box] : big;
}

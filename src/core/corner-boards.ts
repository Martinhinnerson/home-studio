// Corner boards (#885): the boards that cover a panelled house's corners (Swedish knutbrädor), as the house file
// says them. `corner_boards:` stands where `facade:` does: on the house, on a floor over it, on one wall over that.
// Its value is {material, width}, true (white, 12 cm) or false (none). Without the key anywhere nothing is built.
//
// Boards belong to a facade of boards. The house's setting therefore passes over a facade of another material (a
// rendered ground floor, a brick bay); written on a floor or a wall it is asked for there and counts whatever its
// facade is, but on a floor it still passes over a wall with another facade of its own.
import type { CornerBoards, Floor, House } from './spec.ts';
import { lenText } from './display-units.ts';
import { parseLength } from './units.ts';

export type { CornerBoards } from './spec.ts';

/** 12 cm: a planed 22 × 120 mm board, a stock size and the usual one on Swedish houses. */
export const CORNER_WIDTH = 0.12;
export const CORNER_MATERIAL = 'white';
export const CORNER_WIDTHS: [number, number] = [0.05, 0.4];
export const CORNER_KEYS = ['material', 'width'] as const;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The value of a `corner_boards:` key: the boards, false for none, undefined when it is not given. */
export function cornerBoardsOf(v: unknown, fail: (m: string) => never): CornerBoards | false | undefined {
  if (v === undefined || v === null) return undefined;
  if (v === false) return false;
  if (v === true) return { material: CORNER_MATERIAL, width: CORNER_WIDTH };
  if (!isObj(v)) fail('corner_boards is {material, width}, true or false');
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!(CORNER_KEYS as readonly string[]).includes(k)) fail(`corner_boards has no '${k}'; use material, width`);
  const material = o.material ?? CORNER_MATERIAL, width = o.width ?? CORNER_WIDTH, [lo, hi] = CORNER_WIDTHS;
  if (typeof material !== 'string' || !material) fail('corner_boards.material is a material id or #rrggbb');
  if (typeof width !== 'number' || !(width >= lo - 1e-9 && width <= hi + 1e-9)) fail(`corner_boards.width is ${lenText(lo, 2)} to ${lenText(hi, 2)}`);
  return { material: material as string, width: width as number };
}

const BOARDS = new Set(['boards', 'boards_black', 'panel_white', 'timber', 'decking', 'decking_grey', 'fence']);
/** Is this facade of boards? A library material, or one of the house's own by its kind, pattern or what it is like. */
export function isBoards(id: unknown, materials: House['materials'] | undefined): boolean {
  if (typeof id !== 'string') return false;
  const seen = new Set<string>();
  for (let at = id; !seen.has(at);) {
    seen.add(at);
    const m = (materials as Record<string, any> | undefined)?.[at];
    if (!isObj(m)) return BOARDS.has(at);
    if (m.kind === 'cladding' || m.kind === 'wood') return true;
    if (typeof m.kind === 'string') return false;
    if (typeof m.pattern === 'string') return BOARDS.has(m.pattern);
    if (typeof m.like !== 'string') return BOARDS.has(at);
    at = m.like;
  }
  return BOARDS.has(id);
}

/** Notes on every outer wall the corner boards it has (`corners`), from its own, its floor's or the house's key. */
export function placeCornerBoards(house: unknown, floors: Floor[], materials: House['materials'] | undefined, fail: (m: string) => never): void {
  const whole = isObj(house) ? cornerBoardsOf(house.corner_boards, fail) : undefined;
  const raws = isObj(house) && Array.isArray(house.floors) ? house.floors : [];
  floors.forEach((f, i) => {
    const raw = raws[i], own = isObj(raw) ? cornerBoardsOf(raw.corner_boards, (m) => fail(`floor ${f.id}: ${m}`)) : undefined;
    const walls = isObj(raw) && Array.isArray(raw.walls) ? raw.walls : [];
    f.walls.forEach((w, k) => {
      const mine = isObj(walls[k]) ? cornerBoardsOf((walls[k] as Record<string, unknown>).corner_boards, (m) => fail(`floor ${f.id}, wall ${k + 1}: ${m}`)) : undefined;
      if (!w.outer || !f.facade) return;
      const facade = w.facade ?? f.facade, other = !!w.facade && w.facade !== f.facade;
      const got = mine !== undefined ? mine : own !== undefined ? own && (!other || isBoards(facade, materials)) && own : whole && isBoards(facade, materials) && whole;
      if (got) w.corners = got;
    });
  });
}

/** What a command may write as `corner_boards`: null (inherit), true, false, or the given ones of {material, width};
 *  a width may be text ("12 cm"). */
export function cornerBoardsRaw(v: unknown, fail: (m: string) => never): null | boolean | Record<string, unknown> {
  if (v === null) return null;
  if (typeof v === 'boolean') return v;
  let out: unknown = v;
  if (isObj(v)) {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (x !== null && x !== undefined) o[k] = x;
    if (typeof o.width === 'string') {
      const r = parseLength(o.width);
      if (!r.ok) fail(`corner_boards.width: ${r.message}`);
      o.width = Math.round((r as { metres: number }).metres * 1000) / 1000;
    }
    if (typeof o.material === 'string' && o.material.startsWith('#') && !/^#[0-9a-f]{6}$/i.test(o.material)) fail('corner_boards.material: a colour is #rrggbb');
    out = o;
  }
  cornerBoardsOf(out, fail);
  return Object.keys(out as object).length ? out as Record<string, unknown> : true;
}

// The DOM-free part of the sheet layout (#444): the page's measures, where a new view fits, what a wall face is
// called, and composeSheet's problems in plain words. sheet-layout.ts is the dialog.

import { showLength } from '../core/display-units.ts';
import type { SheetSpec, SheetViewSpec } from '../core/sheets.ts';
import { roomAt } from '../core/sun-study.ts';
import type { House, P2 } from '../core/spec.ts';
import { SHEETS, textWidth } from '../export/drawing.ts';
import { facadeChoices, sideOfFacade } from '../export/facade.ts';
import { elevationFaces, elevationSvg } from '../export/elevation.ts';
import { FRAME, PAD, STRIP } from '../export/sheet.ts';
import { CAPTION, type ComposedSheet, type PlacedView } from '../export/sheets.ts';
import { lang, t } from './i18n.ts';
import { sheetLanguage } from './sheet-names.ts';

/** [x0, y0, x1, y1] in sheet millimetres. */
export type Box = [number, number, number, number];

export function pageOf(spec: Pick<SheetSpec, 'size' | 'orientation'>): { w: number; h: number; area: Box } {
  const [a, b] = SHEETS[spec.size], w = spec.orientation === 'landscape' ? a : b, h = spec.orientation === 'landscape' ? b : a;
  return { w, h, area: [FRAME + PAD, FRAME + PAD, w - FRAME - PAD, h - FRAME - STRIP - PAD] };
}

/** What a placed view takes with its caption, as composeSheet reckons it. */
export function fullBox(v: PlacedView, title?: string): Box {
  const [x0, y0, x1, y1] = v.box;
  const caption = Math.max(textWidth(`${v.index}  ${title ?? v.name}`, 3.2, true) + textWidth(`1:${v.scale}`, 2.6) + 4, 60);
  return [x0, y0, x0 + Math.max(x1 - x0, caption), y1 + CAPTION];
}

/** The top-most, then left-most place for a `w` x `h` view that touches no other; null when the sheet is full. */
export function freeSpot(area: Box, taken: readonly Box[], w: number, h: number, gap = 10): [number, number] | null {
  const xs = [area[0], ...taken.map((b) => b[2] + gap)].sort((a, b) => a - b);
  const ys = [area[1], ...taken.map((b) => b[3] + gap)].sort((a, b) => a - b);
  for (const y of ys) for (const x of xs) {
    if (x + w > area[2] + 1e-6 || y + h > area[3] + 1e-6) continue;
    if (!taken.some((b) => b[0] < x + w && x < b[2] && b[1] < y + h && y < b[3])) return [Math.ceil(x), Math.ceil(y)];
  }
  return null;
}

export interface WallChoice { wall: string; face: 'inner' | 'outer' | 'left' | 'right'; floor: string; label: string }

/** The wall faces that have something to show (as the drawing set picks them), by where they are: no wall ids. */
export function wallChoices(house: House, raw: unknown): WallChoice[] {
  // a face looking south is on the top (north) wall of its room
  const inRoom = { s: t('Top wall'), n: t('Bottom wall'), w: t('Right wall'), e: t('Left wall') };
  const outside = { n: t('Outside, top side'), s: t('Outside, bottom side'), e: t('Outside, right side'), w: t('Outside, left side') };
  const step: Record<string, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };
  const seen = new Map<string, number>();
  return elevationFaces(house, raw).map(({ wall, floor, face }) => {
    const d = elevationSvg(house, raw, wall, { face, floor, date: '' });
    const f = house.floors.find((x) => x.id === floor)!, w = f.walls.find((x) => x.src === wall)!;
    const [x0, y0, x1, y1] = w.rect, off = Math.min(x1 - x0, y1 - y0) / 2 + 0.2, [dx, dy] = step[d.side]!;
    const room = face === 'outer' ? null : roomAt(f, [(x0 + x1) / 2 + dx * off, (y0 + y1) / 2 + dy * off]);
    const where = face === 'outer' ? outside[d.side] : inRoom[d.side];
    const base = [f.name || f.id, room, `${where}, ${showLength(d.length, (m) => `${m.toFixed(1)} m`)}`].filter(Boolean).join(' · ');
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { wall: d.wall, face, floor, label: n > 1 ? `${base} (${n})` : base };
  });
}

/** A view's name in the list: its own title, else what it shows. */
export function viewName(house: House, v: SheetViewSpec, walls: readonly WallChoice[] = []): string {
  if (v.title) return v.title;
  if (v.view === 'section') {
    const cut = house.sections?.find((s) => s.id === v.section);
    return cut ? t('Section {name}', { name: cut.name }) : t('Section (removed)');
  }
  if (v.view === 'facade') {
    try { return facadeChoices(house, { ...sheetLanguage(undefined, lang, lang), planned: true }).find((c) => c.building === (v.building ?? null) && sideOfFacade(house, c.side, c.building) === sideOfFacade(house, v.side!, c.building))?.name ?? t('Facade'); } catch { return t('Facade'); }
  }
  if (v.view === 'elevation') return walls.find((w) => w.wall === v.wall && w.face === (v.face ?? w.face))?.label ?? t('Wall elevation');
  if (v.floor === 'site') return t('Site plan');
  const f = v.floor === undefined ? house.floors[0] : house.floors.find((x) => x.id === v.floor);
  return f ? f.name || f.id : t('Floor plan (removed floor)');
}

/** composeSheet's problems, said without ids or coordinates. `name` gives view n's (1 is first) name. */
export function plainProblem(problem: string, name: (n: number) => string): string {
  const m = /^sheet .*? view (\d+) \([^)]*\): (.*)$/s.exec(problem);
  if (!m) return problem;
  const n = Number(m[1]), why = m[2]!, v = { n, name: name(n) };
  const fit = /^does not fit at 1:(\d+): it needs (\d+) x (\d+) mm .*?(?:the drawing area is (\d+) x (\d+) mm|move it inside)/.exec(why);
  if (fit?.[4]) return t('View {n} ({name}) does not fit at 1:{scale}: it needs {w} × {h} mm and the sheet has room for {rw} × {rh} mm. Choose a smaller scale or larger paper.', { ...v, scale: fit[1]!, w: fit[2]!, h: fit[3]!, rw: fit[4], rh: fit[5]! });
  if (fit) return t('View {n} ({name}) is partly outside the drawing area. Move it inwards.', v);
  const over = /^overlaps view (\d+)/.exec(why);
  if (over) return t('View {n} ({name}) overlaps view {m}.', { ...v, m: over[1]! });
  if (/^no section /.test(why)) return t('View {n} cannot be drawn: its section line has been removed.', v);
  if (/^No wall is /.test(why)) return t('View {n} cannot be drawn: its wall has been removed.', v);
  if (/^No building /.test(why)) return t('View {n} cannot be drawn: its building has been removed, or is only planned.', v);
  if (/^No floor /.test(why)) return t('View {n} cannot be drawn: its floor has been removed.', v);
  return t('View {n} cannot be drawn: {why}', { ...v, why });
}

export const problemsOf = (c: ComposedSheet, name: (n: number) => string): string[] => c.problems.map((p) => plainProblem(p, name));

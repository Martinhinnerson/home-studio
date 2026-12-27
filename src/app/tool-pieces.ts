// Ready-made pieces (#797). The Doors & windows tool's Balcony and Porch roof: the outer wall under the pointer shows
// the piece's outline where a click puts it (centred there, or over the door there), and a click writes it with
// sensible defaults (balcony.add, or canopy.add: a lean-to on posts), one undo step, and selects it. The Building
// tool's Carport is in tool-building.ts. Logic in piece-logic.ts, Properties in panel-pieces.ts.
import { pairText } from '../core/display-units.ts';
import type { Rect } from '../core/spec.ts';
import type { EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { DRAW, polyline } from './overlay.ts';
import type { WallLine } from './snap.ts';
import { docHouse } from './tool-roof.ts';
import { toolOverlay } from './tool-overlay.ts';
import { wallHit } from './tool-openings.ts';
import { freeRoofName, rectSize, wallPieceSpot, type WallPiece } from './piece-logic.ts';
import type { Piece } from './piece-pick.ts';
import { t } from './i18n.ts';

type P3 = [number, number, number];
export { piecePick } from './piece-pick.ts';

export const PIECE_NAMES: Record<Piece, string> = { balcony: t('Balcony'), porch: t('Porch roof'), carport: t('Carport') };

const WHY: Record<string, string> = {
  'no-wall': t('There is no wall here.'),
  'not-outer': t('It goes on an outer wall: point at one.'),
  'not-straight': t('Point at a straight wall along x or y.'),
  'too-short': t('This wall is too short for it.'),
};

/** The outline of a rect at height z. */
export const rectRing = (r: Rect, z: number): P3[] => [[r[0], r[1], z], [r[2], r[1], z], [r[2], r[3], z], [r[0], r[3], z]];

/** A balcony or porch roof on the outer wall under the pointer, for the Doors & windows tool. */
export class WallPiecePlacer {
  constructor(private ed: Editor, private walls: () => WallLine[], private commit: (cmds: EditCommand[]) => Record<string, any>[] | null) {}

  private get ov() { return toolOverlay(this.ed.vp); }

  /** Where `piece` goes for this pointer: its spot, or why not; null off the walls. */
  spotAt(ev: PointerEvent | MouseEvent, piece: WallPiece) {
    const h = docHouse(this.ed);
    const hit = h && wallHit(this.ed, ev, this.walls());
    if (!h || !hit) return null;
    const w = hit.wall, L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) || 1;
    const p = [w.from[0] + ((w.to[0] - w.from[0]) * hit.t) / L, w.from[1] + ((w.to[1] - w.from[1]) * hit.t) / L];
    const horiz = Math.abs(w.to[0] - w.from[0]) >= Math.abs(w.to[1] - w.from[1]);
    return wallPieceSpot(h, w.src, horiz ? p[0] : p[1], piece, freeRoofName(h, t('Porch roof')));
  }

  /** The piece's outline where a click puts it, or why it cannot go there; false off the walls. */
  hover(ev: PointerEvent, piece: WallPiece): boolean {
    const s = this.spotAt(ev, piece);
    if (!s) { this.clear(); return false; }
    const z = this.ed.vp.floorZ() + 0.05;
    if ('why' in s) {
      this.ov.set('piece-ghost', null);
      const q = this.ed.vp.floorPoint(ev);
      this.ov.tag('piece', WHY[s.why] ?? s.why, q ? [q[0], q[1], z + 0.2] : undefined, 'warning');
      return true;
    }
    const { width, depth } = rectSize(s.rect, s.against);
    this.ov.set('piece-ghost', polyline(rectRing(s.rect, z), DRAW, true));
    this.ov.tag('piece', `${PIECE_NAMES[piece]} · ${pairText(width, depth)}`, [(s.rect[0] + s.rect[2]) / 2, (s.rect[1] + s.rect[3]) / 2, z + 0.2], 'plain');
    return true;
  }

  /** Put the piece at the pointer and select it; false off the walls. */
  click(ev: PointerEvent, piece: WallPiece): boolean {
    const s = this.spotAt(ev, piece);
    this.clear();
    if (!s) return false;
    if ('why' in s) { this.ov.note(WHY[s.why] ?? s.why, 'warning', 4000); return true; }
    selectChange(this.ed, this.commit([s.cmd]));
    return true;
  }

  clear(): void {
    this.ov.set('piece-ghost', null);
    this.ov.tag('piece', null);
  }
}

/** Select what the first change made: a balcony ("upper.balconies[0]") or a roof (its src). */
export function selectChange(ed: Editor, changes: Record<string, any>[] | null): boolean {
  const c = changes?.[0];
  const src = typeof c?.src === 'string' ? c.src : typeof c?.id === 'string' ? c.id : '';
  const sel = src ? ed.selectionFrom({ src }) : null;
  if (sel) ed.select(sel);
  return !!sel;
}

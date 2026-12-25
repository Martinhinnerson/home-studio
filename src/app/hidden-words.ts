// "What is behind here?" (#268) in plain words. It says only what has been entered in the file: an empty answer is
// "nothing entered", never that a spot is safe, and every answer says to use a detector.
import { showLength } from '../core/display-units.ts';
import { behind, drillCheck, wallHits, type BehindItem } from '../core/hidden.ts';
import type { House } from '../core/spec.ts';
import { kindName } from './hidden-draw.ts';
import { t } from './i18n.ts';

export const CLEARANCE = 0.05, REACH = 0.5;       // metres: what counts as at the spot, and how far around is listed
export const mm = (m: number): string => showLength(m, (v) => `${Math.round(v * 1000)} mm`);

export interface Answer { title: string; at: string[]; around: string[]; caution: string; conflicts: number }

function itemWords(i: BehindItem, face: 'left' | 'right'): string {
  const name = `${kindName(i.kind)} (${i.id})`;
  const where = i.gap <= 0.0005 ? t('at this spot') : t('{d} from this spot', { d: mm(i.gap) });
  const depth = i.depth === null ? t('depth not entered') : i.side === undefined ? t('{d} deep, from which side is not noted', { d: mm(i.depth) })
    : i.side === face ? t('{d} in from this side', { d: mm(i.depth) }) : t('{d} in from the other side', { d: mm(i.depth) });
  const sure = i.position === 'confirmed' ? t('position measured') : i.position === 'guessed' ? t('position guessed') : t('position not checked');
  // every entered depth says how sure it is: silence would read as measured
  const deepSure = i.depth === null ? '' : `, ${i.depthMark === 'confirmed' ? t('depth measured') : i.depthMark === 'guessed' ? t('depth guessed') : t('depth not checked')}`;
  return `${name}: ${where}, ${depth}, ${sure}${deepSure}.`;
}

/** What is entered at and around a spot on a wall face: `along` metres from the wall's start, `height` above the floor. */
export function answer(house: House, raw: unknown, wall: string, along: number, height: number, face: 'left' | 'right'): Answer {
  const hit = drillCheck(house, raw, wall, along, height, CLEARANCE);
  const near = behind(house, raw, wall, along, height, REACH).items;
  const here = new Set(hit.conflicts.map((c) => c.id));
  const entered = wallHits(house, raw, wall).hits.length;
  const title = hit.conflicts.length ? t('Entered within {d} of this spot:', { d: mm(CLEARANCE) })
    : !entered ? t('Nothing entered in this wall.') : near.length ? t('Nothing entered at this spot.') : t('Nothing entered here.');
  return {
    title, conflicts: hit.conflicts.length,
    at: hit.conflicts.map((c) => itemWords(c, face)),
    around: near.filter((i) => !here.has(i.id)).map((i) => itemWords(i, face)),
    caution: t('Only what has been entered is known. Check with a detector before you drill or cut.'),
  };
}

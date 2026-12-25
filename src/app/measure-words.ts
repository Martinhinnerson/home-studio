// What to measure, in words (#614): from which face to which. One text for the panel and the CLI (t() is English there).
import { isFallback, type Compass, type Span, type SpanEnd } from '../core/measure-spans.ts';
import type { Ranked } from '../core/measure-session.ts';
import { t } from './i18n.ts';

const SIDE: Record<Compass, () => string> = {
  n: () => t('north'), ne: () => t('north-east'), e: () => t('east'), se: () => t('south-east'),
  s: () => t('south'), sw: () => t('south-west'), w: () => t('west'), nw: () => t('north-west'),
};
type Name = (wall: string) => string;

/** "ground.walls[2]" as "wall 3"; an id as it is. */
export const wallName: Name = (w) => { const m = /\.walls\[(\d+)\]$/.exec(w); return m ? t('wall {n}', { n: Number(m[1]) + 1 }) : w; };

const end = (e: SpanEnd, name: Name) => e.kind === 'free' ? t('its free end') : e.kind === 'corner' ? t('the outer corner at {wall}', { wall: name(e.wall!) }) : t('the face of {wall}', { wall: name(e.wall!) });

function reason(s: Span, name: Name): string {
  const wall = s.wall ? name(s.wall) : '';
  switch (s.why!) {
    case 'curved': return t('the wall is curved');
    case 'angle': return t('it meets {wall} at an angle', { wall });
    case 'runs-on': return t('it runs on in line with {wall}', { wall });
    case 'blocked': return t('{wall} stands in the way', { wall });
    case 'corner': return t('the corner with {wall} has two thicknesses', { wall });
    case 'gap': return t('its end is not joined to {wall}', { wall });
    case 'short': return t('it is too short');
    case 'shape': return t('the room is not one rectangle');
    case 'open-side': return t('one of its sides has no wall');
    case 'uneven': return t('the walls on one side are not in line');
  }
}

/** What to measure, as an instruction. */
export function spanText(s: Span, what: Ranked['what'], name: Name = wallName): string {
  if (what === 'opening.width') return t('The hole in the wall, from side to side, frame included');
  if (what === 'opening.sill') return t('From the floor up to the bottom of the hole in the wall');
  if (what === 'opening.height') return s.key === 'leaf' ? t('The door leaf, from the floor to its top') : t('The hole in the wall, from its bottom to its top, frame included');
  if (what === 'floor.ceiling') return t('From the floor up to the ceiling, where it is highest');
  if (s.ends) {
    const ends = { a: end(s.ends[0], name), b: end(s.ends[1], name) };
    if (s.key === 'x') return t('Across the room from west to east: from {a} to {b}', ends);
    if (s.key === 'y') return t('Across the room from south to north: from {a} to {b}', ends);
    if (s.room) return t('Inside {room}, along the wall: from {a} to {b}', { room: s.room, ...ends });
    return s.outer ? t('Outside, along the wall: from {a} to {b}', ends) : t('Along the {side} side of the wall: from {a} to {b}', { side: SIDE[s.side!](), ...ends });
  }
  const room = what === 'room.width';
  if (!isFallback(s)) return room ? t('The room’s drawn outline') : t('Between the ends of the wall’s centre line');
  return room ? t('The room’s drawn outline. There is no one distance between wall faces: {why}', { why: reason(s, name) })
    : t('Between the ends of the wall’s centre line, not its faces. There is no one distance between faces: {why}', { why: reason(s, name) });
}

/** A distance of a target in a word or two, for choosing between them. */
export function spanChoice(s: Span): string {
  if (s.key === 'centre') return t('Centre line');
  if (s.key.startsWith('outline')) return t('Drawn outline');
  if (s.key === 'x' || s.key === 'y') return t('Between the walls');
  if (s.room) return t('Inside {room}', { room: s.room });
  return s.outer ? t('Outside') : t('{side} side', { side: SIDE[s.side!]() });
}

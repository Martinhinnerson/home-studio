// Choosing how a door opens (#778): on hinges, sliding along the wall, into it, as two leaves passing each other, or
// as a double door. Which style says so (keeping the door's own look), which way a sliding leaf fits, and what to
// offer when it does not. Nothing here refuses: the checks of door-form-checks.ts are advice. Pure.
import { lookupStyle, resolveInlineStyle, type OpeningStyle, type StyleLib } from '../geom/opening-styles.ts';
import type { DoorForm } from '../geom/door-forms.ts';
import { doorFormIssues, type DoorFormCode } from './door-form-checks.ts';
import type { Door, Floor, Side } from './spec.ts';

export const OPEN_WAYS = ['hinged', 'sliding', 'pocket', 'bypass', 'double', 'folding'] as const;
export type OpenWay = (typeof OPEN_WAYS)[number];
/** A patio door is two panels of which one slides past the other, so it counts as two leaves sliding. */
export const wayOf = (form: DoorForm | undefined): OpenWay => (form === 'patio' ? 'bypass' : form ?? 'hinged');

const WANT: Record<OpenWay, Record<string, unknown>> = {
  hinged: {}, sliding: { slide: 'surface' }, pocket: { slide: 'pocket' }, bypass: { slide: 'bypass' }, double: { leaves: 2 }, folding: { fold: 2 },
};
/** Built-in styles that are a plain flush leaf but for the way they open: naming one in `like` adds nothing. */
const PLAIN_LEAF = ['flush', 'double', 'sliding', 'pocket', 'bypass', 'folding'];

/** The `style` that makes a door open `way`, keeping the look and colours it has; null: no style (a plain door). */
export function wayStyle(current: unknown, way: OpenWay, local: StyleLib): unknown {
  let look: Record<string, unknown> = typeof current === 'string' ? { like: current }
    : current && typeof current === 'object' ? { ...(current as Record<string, unknown>) } : {};
  const now = typeof current === 'string' ? lookupStyle(current, local)
    : current ? resolveInlineStyle(current, 'style', local).style : undefined;
  delete look.slide; delete look.leaves; delete look.fold; delete look.kind; delete look.label;
  // a leaf that slides has no side light (#883)
  const slides = 'slide' in WANT[way];
  if (slides) { delete look.side_light; if (look.like === 'side-light' && !local['side-light']) delete look.like; }
  // a garage door's leaf is no other door's: only its colours and trim go along
  if (now?.kind === 'door' && now.overhead) { delete look.like; delete look.overhead; }
  const like = typeof look.like === 'string' ? look.like : undefined;
  if (like !== undefined && !local[like] && PLAIN_LEAF.includes(like)) delete look.like;
  const base: OpeningStyle | undefined = typeof look.like === 'string' ? lookupStyle(look.like, local) : undefined;
  const out: Record<string, unknown> = { ...look, ...WANT[way] };
  if (base?.kind === 'door') {
    if (base.slide && out.slide === undefined) out.slide = null;
    if (base.leaves === 2 && way !== 'double') out.leaves = null;
    if (base.overhead) out.overhead = null;
    if (base.fold && way !== 'folding') out.fold = null;
    if (base.side_light && slides) out.side_light = null;
  }
  const keys = Object.keys(out);
  if (!keys.length) return null;
  if (out.like !== undefined) return keys.length === 1 ? out.like : out;
  // an own style needs a style to start from; the built-in one of this way is enough when nothing else differs
  if (way !== 'hinged' && keys.length === 1) return way;
  return { like: 'flush', ...out };
}

export type Flip = 'hinge' | 'swing';
const OPPOSITE: Record<Side, Side> = { n: 's', s: 'n', e: 'w', w: 'e' };

const flipped = (d: Door, flips: readonly Flip[]): Door => ({
  ...d,
  ...(flips.includes('hinge') ? { hinge: d.free, free: d.hinge } : {}),
  ...(flips.includes('swing') ? { opens: OPPOSITE[d.opens], ...(d.opens_vec ? { opens_vec: [-d.opens_vec[0], -d.opens_vec[1]] as [number, number] } : {}) } : {}),
});

/** The checks' findings for door `src` if it had this form and these flips. */
function issuesIf(floor: Floor, door: Door, form: DoorForm, flips: readonly Flip[] = []) {
  const tried: Door = { ...flipped(door, flips), form };
  return doorFormIssues({ ...floor, doors: [tried] });
}

/** Which way round a leaf of this form fits, as the flips from how the door is now: [] when it fits as it is,
 *  null when it fits no way. The other jamb is tried before the other face of the wall. */
export function fittingFlips(floor: Floor, src: string, form: DoorForm): Flip[] | null {
  const door = floor.doors.find((d) => d.src === src);
  if (!door) return null;
  const tries: Flip[][] = form === 'sliding' ? [[], ['hinge'], ['swing'], ['hinge', 'swing']] : [[], ['hinge']];
  return tries.find((f) => !issuesIf(floor, door, form, f).length) ?? null;
}

/** Below this two sliding leaves are too narrow to be worth offering, metres. */
export const BYPASS_MIN = 1.2;

export type DoorFix = { flip: Flip[] } | { way: OpenWay };
export interface DoorAdvice { code: DoorFormCode; need: number; have: number; fixes: DoorFix[] }

/** What to say about a door as it is, each with the one or two changes that put it right (best first). */
export function doorAdvice(floor: Floor, src: string): DoorAdvice[] {
  const door = floor.doors.find((d) => d.src === src);
  if (!door?.form) return [];
  return issuesIf(floor, door, door.form).map((i) => {
    const fixes: DoorFix[] = [];
    if (i.code === 'double-narrow') fixes.push({ way: 'hinged' });
    else {
      const turn = i.code === 'pocket-curved' ? null : fittingFlips(floor, src, door.form!);
      if (turn?.length) fixes.push({ flip: turn });
      if (door.width >= BYPASS_MIN - 1e-6) fixes.push({ way: 'bypass' });
      const other = door.form === 'pocket' ? 'sliding' : 'pocket';
      if (fittingFlips(floor, src, other)) fixes.push({ way: other });
      if (!fixes.length) fixes.push({ way: 'hinged' });
    }
    return { code: i.code, need: i.need, have: i.have, fixes: fixes.slice(0, 2) };
  });
}

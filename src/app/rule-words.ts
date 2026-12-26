// A kept relationship (#213) in plain words, and why a locked or confirmed thing stops an edit because of one.
import { describeConstraint, type Constraint } from '../core/constraints.ts';
import { areaOf, isLink, roomAt, stairOf, wallOf } from '../core/constraints-links.ts';
import { CertaintyError } from '../core/certainty.ts';
import { showArea, showLength } from '../core/display-units.ts';
import { parseOpeningRef } from '../core/edit-ops.ts';
import { wallPlace } from '../core/human.ts';
import type { HouseDocument } from './document.ts';
import { t } from './i18n.ts';
import { capital, wallName } from './link-words.ts';
import { LockedError } from './object-states.ts';

/** A design alternative (#388) is on show: the plan and the panels are not the open house, so nothing of its rules is
 *  drawn or offered. Read this way so it also holds before the editor has alternatives. */
export const lookingElsewhere = (ed: object): boolean => !!(ed as { alternative?: string | null }).alternative;

export const floorName = (raw: any, fi: number) => String(raw.floors[fi]?.name ?? raw.floors[fi]?.id);
export const wallNameAt = (raw: any, fi: number, wi: number, from?: number) => wallName(wallPlace(raw, fi, wi, from));
export const area = (m2: number) => showArea(m2, (a) => `${a.toFixed(1)} m²`);
export function named(raw: any, ref: string): string { const w = wallOf(raw, null, ref); return w ? wallNameAt(raw, w.fi, w.wi) : ref; }

/** One rule in plain words; one that cannot be read is shown as the core says it. */
export function wordsOf(doc: HouseDocument | null, raw: any, c: Constraint): string {
  const item = (uid: string) => { const it: any = doc?.findItem(uid)?.item; return String(it?.name ?? it?.type ?? uid); };
  const floor = (id: string) => { const f = (raw?.floors ?? []).find((x: any) => String(x?.id) === id); return String(f?.name ?? id); };
  const cm = (v: number) => String(Math.round(v * 1000) / 10);
  if (isLink(c)) {
    const stair = (ref: string) => { const s = stairOf(raw, ref); return s ? floorName(raw, s.fi) : ref; };
    if (c.kind === 'parallel') return capital(t('{a} and {b} stay {d} apart', { a: named(raw, c.a), b: named(raw, c.b), d: showLength(+c.distance) }));
    if (c.kind === 'area') {
      const r = roomAt(raw, c.room), now = doc ? areaOf(doc, c.room) : null;
      const room = String(r?.room?.name ?? r?.room?.key ?? c.room);
      return now === null ? t('{room} should be {area}', { room, area: area(+c.area) }) : t('{room} should be {area}; it is {now} now', { room, area: area(+c.area), now: area(now) });
    }
    if (c.other !== undefined) return t('The stair on {floor} stays aligned with the stair on {other}', { floor: stair(c.stair), other: stair(c.other) });
    return t('The stair on {floor} stays {d} from {wall}', { floor: stair(c.stair), d: showLength(+c.distance!), wall: named(raw, c.wall!) });
  }
  if (c.kind === 'centre') {
    let what = c.opening;
    try { const p = parseOpeningRef(raw, c.opening), o = raw.floors[p.fi].walls[p.wi].openings[p.j]; what = String(o.name ?? (o.type === 'door' ? t('A door') : t('A window'))); } catch { /* gone */ }
    return c.on === 'wall' ? t('{what} stays centred on its wall', { what }) : t('{what} stays centred on a side of the room {room}', { what, room: c.room });
  }
  if (c.kind === 'gap') return t('{a} and {b} stay {n} cm apart', { a: item(c.a), b: item(c.b), n: cm(+c.distance) });
  if (c.kind === 'offset') {
    const names = { a: item(c.terrace), b: floor(c.floor), n: cm(Math.abs(+c.dz)) };
    return +c.dz < 0 ? t('{a} stays {n} cm below the floor {b}', names) : t('{a} stays {n} cm above the floor {b}', names);
  }
  return describeConstraint(c);
}

/** A locked or confirmed thing stopped what the rules `pulled`: say what, and which rules. Null for other errors. */
export function blockedWords(e: unknown, doc: HouseDocument, pulled: Constraint[]): string | null {
  if (!pulled.length || !(e instanceof LockedError || e instanceof CertaintyError)) return null;
  const raw = doc.raw();
  const rules = [...new Map(pulled.map((c) => [c.id, c])).values()].map((c) => wordsOf(doc, raw, c)).join('; ');
  let what = e.message;
  if (e instanceof CertaintyError) {
    const id = e.result.violations[0]?.id ?? '';
    what = t('{what} is confirmed. Unlock its measurement to change it.', { what: capital(named(raw, id)) });
  }
  return `${what} ${t('A rule pulls it: {rules}.', { rules })}`;
}

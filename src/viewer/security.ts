// The security layer (#970): doors, windows and garage doors by their contacts, locks, and the alarm. It shows and never
// acts: nothing is locked, armed or opened from here, and of an alarm only its state is read, never a code.
//
// Home Assistant reports a contact, a lock or an alarm when it changes, and a door may stay shut for a week. So none of
// them is called old by its age, as a number is: only when the connection is lost. The time shown is of the last change.

import { lockSays as ofState, type LockSays } from '../core/lock-state.ts';
import { freshness, type FreshnessOptions, type ReadState } from './layers.ts';
import { joined, nameOf, since, type LiveHouse, type LiveInput, type LiveLayer, type LivePicture, type LiveRow, type LiveTag, type Tone } from './live-picture.ts';

type Known = 'unavailable' | 'unknown' | 'stale' | null;
/** Whether what an on/off thing says can be believed: not judged by age (see above). */
export const heard = (raw: ReadState | undefined, o: FreshnessOptions): Known => { const f = freshness(raw, { connectionStale: o.connectionStale }); return f === 'ok' ? null : f; };
export const unheard = (k: Exclude<Known, null>): string => (k === 'stale' ? 'old reading' : k);

/** A contact, or a cover where a garage door has no contact of its own. */
export const isOpen = (raw: ReadState | undefined): boolean => ['on', 'open', 'opening', 'closing'].includes(String(raw?.state));

export const lockSays = (raw: ReadState | undefined): LockSays => ofState(String(raw?.state));
const LOCK_WORD: Record<LockSays, string> = { locked: 'locked', unlocked: 'unlocked', moving: 'the lock is turning', jammed: 'the lock is jammed', unknown: 'unknown' };

export interface DoorReading { tone: Tone; words: string[]; sign?: string }
/** A door from its contact and its lock, either of which may be missing (undefined: it has none). */
export function doorReading(contact: { known: Known; open: boolean } | undefined, lock: { known: Known; says: LockSays } | undefined): DoorReading {
  const words: string[] = [];
  if (contact) words.push(contact.known ? unheard(contact.known) : contact.open ? 'open' : 'closed');
  if (lock) words.push(lock.known ? `lock ${unheard(lock.known)}` : LOCK_WORD[lock.says]);
  const open = contact && !contact.known ? contact.open : null, says = lock && !lock.known ? lock.says : null;
  if (says === 'jammed') return { tone: 'poor', words };
  if (open && says === 'locked') return { tone: 'poor', words: ['open, but the lock says locked'] };
  if (open || says === 'unlocked' || says === 'moving') return { tone: 'raised', words };
  // good only when everything it has says so
  if (contact?.known || lock?.known || says === 'unknown') return { tone: 'none', words, sign: '?' };
  return { tone: 'good', words };
}

const ALARM: Record<string, { tone: Tone; word: string; dashed?: true }> = {
  disarmed: { tone: 'none', word: 'Alarm off' },
  armed_home: { tone: 'good', word: 'Alarm on, at home' }, armed_away: { tone: 'good', word: 'Alarm on, away' }, armed_night: { tone: 'good', word: 'Alarm on, night' },
  armed_vacation: { tone: 'good', word: 'Alarm on, on holiday' }, armed_custom_bypass: { tone: 'good', word: 'Alarm on, with parts left out' },
  arming: { tone: 'raised', word: 'Alarm is being turned on', dashed: true }, disarming: { tone: 'raised', word: 'Alarm is being turned off', dashed: true },
  pending: { tone: 'raised', word: 'Alarm waits for its code', dashed: true }, triggered: { tone: 'poor', word: 'The alarm has gone off' },
};
/** The alarm of the house: the one its file names, else the only one Home Assistant has. */
export const alarmOf = (i: Pick<LiveInput, 'house' | 'states'>): string | null => {
  if (i.house.alarm) return i.house.alarm;
  const all = Object.keys(i.states).filter((e) => e.startsWith('alarm_control_panel.'));
  return all.length === 1 ? all[0]! : null;
};
/** Locks that stand in the house as things of their own, not in a door's opening. */
const looseLocks = (h: LiveHouse): string[] => { const own = new Set(h.openings.map((o) => o.lock)); return h.placed.filter((e) => e.startsWith('lock.') && !own.has(e)); };

function read(i: LiveInput): LivePicture {
  const { t, ago } = i.words, tags: LiveTag[] = [], legend: LiveRow[] = [];
  const reading = (e: string | undefined) => (e ? { raw: i.states[e], known: heard(i.states[e], i.fresh) } : undefined);
  const count = { open: 0, unlocked: 0, unheard: 0 };
  const label = (key: string, at: string, name: string, contact?: string, lock?: string, quiet = false) => {
    const c = reading(contact), l = reading(lock);
    const says = l && { known: l.known, says: lockSays(l.raw) }, d = doorReading(c && { known: c.known, open: isOpen(c.raw) }, says);
    if (c && !c.known && isOpen(c.raw)) count.open++;
    if (says && !says.known && says.says === 'unlocked') count.unlocked++;
    if (d.sign === '?') count.unheard++;
    if (quiet && d.tone === 'good') { tags.push({ key, entity: at, tone: 'good', title: t('closed') }); return; }      // a shut window: no more than that
    // the later of the two is when it came to be like this
    const when = [since(c?.raw), since(l?.raw)].filter((x): x is string => !!x).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
    tags.push({ key, entity: at, tone: d.tone, sign: d.sign, title: name, text: joined(...d.words.map((w) => t(w))), small: ago(when) });
  };
  for (const o of i.house.openings) label(o.key, o.contact ?? o.lock!, o.name, o.contact, o.lock, o.kind === 'window');
  for (const e of looseLocks(i.house)) label(e, e, nameOf(e, i.states[e]), undefined, e);

  let frame: LivePicture['frame'];
  const alarm = alarmOf(i);
  if (alarm) {
    const raw = i.states[alarm], known = heard(raw, i.fresh), a = !known && Object.hasOwn(ALARM, String(raw!.state)) ? ALARM[String(raw!.state)]! : null;
    frame = { tone: a?.tone ?? 'none', dashed: !a || !!a.dashed };
    legend.push({ tone: frame.tone, sign: a ? undefined : '?', text: a ? t(a.word) : `${t('Alarm')}: ${t(known ? unheard(known) : 'unknown')}`, small: ago(since(raw)) });
  }
  if (tags.length) legend.push(
    { tone: 'good', text: t('Closed or locked') }, { tone: 'raised', text: joined(t('Open or unlocked'), count.open > 0 && t('{n} open', { n: count.open }), count.unlocked > 0 && t('{n} unlocked', { n: count.unlocked })) },
    { tone: 'poor', text: t('Contradicts itself, jammed or gone off') }, { tone: 'none', sign: '?', text: joined(t('Not known'), count.unheard > 0 && String(count.unheard)) });
  return { tags, tints: [], legend, frame, notes: [t('This only shows. Nothing is locked or turned on or off here.'), ...(tags.length ? [t('Doors and windows without a contact or a lock are not shown.')] : []), ...(alarm ? [t('The line round the house shows the alarm.')] : [])] };
}

export const security: LiveLayer = {
  has: (i) => i.house.openings.length > 0 || looseLocks(i.house).length > 0 || alarmOf(i) !== null,
  read,
};

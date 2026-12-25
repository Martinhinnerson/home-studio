// Which of the four states Render is in (#239): Simulated, Observing (live, controls off), Controls enabled
// (live, a tap acts on real devices) and Historical (playback). Pure: no DOM, no timers, no network. The
// server still decides every command (src/ha/control.ts); this only says what the page may offer and show.
//
// Rules held here: entering Live starts in Observing; controls go off on leaving, another instance, a lost
// connection, a replaced house and playback, and never come back by themselves. A 'stale' stream keeps the
// mode but allows nothing. `epoch` changes with every such interruption, so an enable answered after one is
// refused.

export type Mode = 'simulated' | 'observing' | 'controls' | 'historical';
export type Link = 'connecting' | 'live' | 'stale' | 'reconnecting' | 'auth-failed';

export interface LiveState {
  readonly mode: Mode;
  readonly link: Link;
  /** the address of the Home Assistant instance being shown (null in Simulated) */
  readonly instance: string | null;
  /** when data last arrived from it (ms), null before the first */
  readonly updatedAt: number | null;
  readonly epoch: number;
}

export type LiveEvent =
  | { type: 'enter-live'; instance: string }
  | { type: 'leave' }                                  // Live or Render left, or another house
  | { type: 'link'; link: Link }
  | { type: 'instance'; instance: string }             // what the dev server is connected to, as read again
  | { type: 'data'; at: number }
  | { type: 'enabled'; instance: string; epoch: number }   // the server granted control, asked for at `epoch`
  | { type: 'disabled' }
  | { type: 'interrupt' }                              // controls off and anything being enabled is void
  | { type: 'history' }
  | { type: 'back-live' };

export const initialState: LiveState = Object.freeze({ mode: 'simulated', link: 'connecting', instance: null, updatedAt: null, epoch: 0 });

/** Controls off (if on) and a new epoch. */
const off = (s: LiveState, more: Partial<LiveState> = {}): LiveState =>
  ({ ...s, ...more, mode: (more.mode ?? (s.mode === 'controls' ? 'observing' : s.mode)), epoch: s.epoch + 1 });

export function reduce(s: LiveState, e: LiveEvent): LiveState {
  if (e.type === 'enter-live') return { mode: 'observing', link: 'connecting', instance: e.instance, updatedAt: null, epoch: s.epoch + 1 };
  if (e.type === 'leave') return { ...initialState, epoch: s.epoch + 1 };
  if (s.mode === 'simulated') return s;                // nothing live reaches Simulated
  switch (e.type) {
    case 'link':
      if (e.link === s.link) return s;
      return e.link === 'reconnecting' || e.link === 'auth-failed' ? off(s, { link: e.link }) : { ...s, link: e.link };
    case 'instance': return e.instance === s.instance ? s : off(s, { instance: e.instance, updatedAt: null });
    case 'data': return { ...s, updatedAt: e.at };
    case 'enabled': return mayEnable(s) && e.epoch === s.epoch && e.instance === s.instance ? { ...s, mode: 'controls' } : s;
    case 'disabled': return s.mode === 'controls' ? { ...s, mode: 'observing' } : s;
    case 'interrupt': return off(s);
    case 'history': return s.mode === 'historical' ? s : off(s, { mode: 'historical' });
    case 'back-live': return s.mode === 'historical' ? off(s, { mode: 'observing' }) : s;
    default: return s;
  }
}

export const mayEnable = (s: LiveState): boolean => s.mode === 'observing' && s.link === 'live';
export const mayControl = (s: LiveState): boolean => s.mode === 'controls' && s.link === 'live';

export type Freshness =
  | { kind: 'simulated' } | { kind: 'connecting' } | { kind: 'reconnecting' } | { kind: 'refused' }
  | { kind: 'updated'; seconds: number | null } | { kind: 'stale'; seconds: number | null };

/** How fresh what is on screen is (not meaningful in Historical, which shows its own time). */
export function freshness(s: LiveState, now: number): Freshness {
  if (s.mode === 'simulated') return { kind: 'simulated' };
  if (s.link === 'connecting') return { kind: 'connecting' };
  if (s.link === 'reconnecting') return { kind: 'reconnecting' };
  if (s.link === 'auth-failed') return { kind: 'refused' };
  const seconds = s.updatedAt === null ? null : Math.max(0, Math.floor((now - s.updatedAt) / 1000));
  return { kind: s.link === 'stale' ? 'stale' : 'updated', seconds };
}

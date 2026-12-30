// What a lock says, by Home Assistant's states of a lock; anything else is unknown (#970). A file of its own, so that the
// viewer's Security layer needs nothing of the capability catalogue, which knows Home Assistant's services.
export type LockSays = 'locked' | 'unlocked' | 'moving' | 'jammed' | 'unknown';
export const LOCK_LEVEL: Readonly<Record<LockSays, number>> = { locked: 0, unlocked: 1, moving: 0.5, jammed: 0, unknown: 0 };
export function lockSays(state: string): LockSays {
  if (state === 'locked' || state === 'jammed') return state;
  if (state === 'unlocked' || state === 'open') return 'unlocked';
  return ['locking', 'unlocking', 'opening'].includes(state) ? 'moving' : 'unknown';
}

// The four states of Render (#239): every transition of src/app/live-state.ts.
import { describe, expect, test } from 'bun:test';
import { freshness, initialState, mayControl, mayEnable, reduce, type Link, type LiveEvent, type LiveState, type Mode } from '../src/app/live-state.ts';

const A = 'http://ha.test:8123', B = 'http://other.test:8123';
const run = (...events: LiveEvent[]) => events.reduce(reduce, initialState);
const enabled = (s: LiveState, instance = A): LiveEvent => ({ type: 'enabled', instance, epoch: s.epoch });
const observing = run({ type: 'enter-live', instance: A }, { type: 'link', link: 'live' });
const controls = reduce(observing, enabled(observing));
const historical = reduce(controls, { type: 'history' });
const ALL: Record<Mode, LiveState> = { simulated: initialState, observing, controls, historical };

const EVENTS: LiveEvent[] = [
  { type: 'enter-live', instance: A }, { type: 'leave' }, { type: 'instance', instance: B }, { type: 'instance', instance: A },
  { type: 'data', at: 5 }, { type: 'disabled' }, { type: 'interrupt' }, { type: 'history' }, { type: 'back-live' },
  ...(['connecting', 'live', 'stale', 'reconnecting', 'auth-failed'] as Link[]).map((link) => ({ type: 'link' as const, link })),
];
/** event -> the mode after it, from [simulated, observing, controls, historical] */
const TABLE: Record<string, [Mode, Mode, Mode, Mode]> = {
  'enter-live': ['observing', 'observing', 'observing', 'observing'],
  leave: ['simulated', 'simulated', 'simulated', 'simulated'],
  [`instance ${B}`]: ['simulated', 'observing', 'observing', 'historical'],
  [`instance ${A}`]: ['simulated', 'observing', 'controls', 'historical'],
  data: ['simulated', 'observing', 'controls', 'historical'],
  disabled: ['simulated', 'observing', 'observing', 'historical'],
  interrupt: ['simulated', 'observing', 'observing', 'historical'],
  history: ['simulated', 'historical', 'historical', 'historical'],
  'back-live': ['simulated', 'observing', 'controls', 'observing'],
  'link connecting': ['simulated', 'observing', 'controls', 'historical'],
  'link live': ['simulated', 'observing', 'controls', 'historical'],
  'link stale': ['simulated', 'observing', 'controls', 'historical'],
  'link reconnecting': ['simulated', 'observing', 'observing', 'historical'],
  'link auth-failed': ['simulated', 'observing', 'observing', 'historical'],
};
const key = (e: LiveEvent) => e.type === 'link' ? `link ${e.link}` : e.type === 'instance' ? `instance ${e.instance}` : e.type;

describe('live state', () => {
  test('every event from every state', () => {
    for (const e of EVENTS) {
      const got = (['simulated', 'observing', 'controls', 'historical'] as Mode[]).map((m) => reduce(ALL[m], e).mode);
      expect([key(e), ...got]).toEqual([key(e), ...TABLE[key(e)]!]);
    }
  });

  test('a page starts Simulated, and entering Live starts Observing', () => {
    expect(initialState.mode).toBe('simulated');
    expect(run({ type: 'enter-live', instance: A })).toMatchObject({ mode: 'observing', link: 'connecting', instance: A });
    // left while controls were on, then entered again
    expect(reduce(reduce(controls, { type: 'leave' }), { type: 'enter-live', instance: A }).mode).toBe('observing');
  });

  test('control is only granted to Observing with a live link, the same instance and nothing in between', () => {
    expect(controls.mode).toBe('controls');
    expect(reduce(initialState, enabled(initialState)).mode).toBe('simulated');
    expect(reduce(historical, enabled(historical)).mode).toBe('historical');
    const connecting = run({ type: 'enter-live', instance: A });
    expect(reduce(connecting, enabled(connecting)).mode).toBe('observing');
    const stale = reduce(observing, { type: 'link', link: 'stale' });
    expect(reduce(stale, enabled(stale)).mode).toBe('observing');
    expect(reduce(observing, enabled(observing, B)).mode).toBe('observing');
    // asked for, then the connection broke and came back / history was shown and left, then answered
    for (const between of [[{ type: 'link', link: 'reconnecting' }, { type: 'link', link: 'live' }], [{ type: 'history' }, { type: 'back-live' }],
      [{ type: 'interrupt' }]] as LiveEvent[][]) {
      const later = between.reduce(reduce, observing);
      expect(mayEnable(later)).toBe(true);
      expect(reduce(later, enabled(observing)).mode).toBe('observing');
    }
  });

  test('control never comes back by itself', () => {
    for (const lost of [{ type: 'link', link: 'reconnecting' }, { type: 'link', link: 'auth-failed' }, { type: 'instance', instance: B }, { type: 'history' }] as LiveEvent[]) {
      let s = reduce(controls, lost);
      for (const e of [{ type: 'link', link: 'live' }, { type: 'instance', instance: A }, { type: 'data', at: 9 }, { type: 'back-live' }] as LiveEvent[]) s = reduce(s, e);
      expect(s.mode).toBe('observing');
    }
  });

  test('a stale link keeps the mode but allows nothing', () => {
    const s = reduce(controls, { type: 'link', link: 'stale' });
    expect(s.mode).toBe('controls');
    expect(mayControl(s)).toBe(false);
    expect(mayControl(reduce(s, { type: 'link', link: 'live' }))).toBe(true);
    expect([initialState, observing, controls, historical].map(mayControl)).toEqual([false, false, true, false]);
  });

  test('back to live goes to Observing', () => {
    expect(reduce(historical, { type: 'back-live' }).mode).toBe('observing');
  });

  test('freshness', () => {
    expect(freshness(initialState, 0)).toEqual({ kind: 'simulated' });
    expect(freshness(run({ type: 'enter-live', instance: A }), 0)).toEqual({ kind: 'connecting' });
    expect(freshness(observing, 0)).toEqual({ kind: 'updated', seconds: null });
    const s = reduce(observing, { type: 'data', at: 1000 });
    expect(freshness(s, 6500)).toEqual({ kind: 'updated', seconds: 5 });
    expect(freshness(reduce(s, { type: 'link', link: 'stale' }), 61_000)).toEqual({ kind: 'stale', seconds: 60 });
    expect(freshness(reduce(s, { type: 'link', link: 'reconnecting' }), 0)).toEqual({ kind: 'reconnecting' });
    expect(freshness(reduce(s, { type: 'link', link: 'auth-failed' }), 0)).toEqual({ kind: 'refused' });
    // another instance's data age is not carried over
    expect(reduce(s, { type: 'instance', instance: B }).updatedAt).toBe(null);
  });
});

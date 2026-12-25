// HistoryStateSource (roadmap E5, task #243): a HouseViewer v1 StateSource (src/viewer/contract.ts) that replays
// recorded HA history from the playback engine (src/core/playback.ts), so the viewer replays without changes. It has
// two modes: 'history' (the engine's states at its position) and 'live' (it passes the live source through). Going
// back to live restores the live states at once. No DOM and no network; the timer is injected.
//
// Playback never dispatches actions: playbackActions() wraps the host's adapter and, while the source is in history
// mode, lists nothing as allowed and refuses every perform() without calling the host.

import type { Action, ActionAdapter, ActionResult, ActionSpec, EntityState, Registry, SourceStatus, StateEvent, StateMap,
  StateSource } from './contract.ts';
import { NO_DATA, Playback, formatInstant, type Speed } from '../core/playback.ts';

/** Attributes that describe an entity rather than its state at a moment; only these are borrowed from the live
 *  state during playback (history is read without attributes). Brightness, colours and the like are not shown. */
export const STATIC_ATTRIBUTES = ['friendly_name', 'device_class', 'unit_of_measurement', 'state_class', 'icon', 'supported_features'] as const;

export interface PlaybackClock {
  now(): number;
  /** Calls fn every `ms` of wall time until the returned function is called. */
  every(ms: number, fn: () => void): () => void;
}

export const realClock: PlaybackClock = {
  now: () => Date.now(),
  every: (ms, fn) => { const h = setInterval(fn, ms); return () => clearInterval(h); },
};

export interface HistorySourceOptions {
  /** The live source to return to (absent: 'offline' when live). */
  live?: StateSource | null;
  clock?: PlaybackClock;
  /** Wall time between playback steps while playing (ms). */
  tickMs?: number;
  /** The HA instance's time zone, for `label`. */
  timeZone?: string;
  /** Entities worked out from the shown instant instead of read from history (the sun: history carries no
   *  attributes, and the viewer lights the house by its elevation). */
  derive?: (at: number) => Record<string, EntityState>;
}

export type PlaybackMode = 'live' | 'history';

export class HistoryStateSource implements StateSource {
  private subs = new Set<(e: StateEvent) => void>();
  private _mode: PlaybackMode = 'live';
  private shown: Record<string, EntityState> = {};
  private stopTimer: (() => void) | null = null;
  private unsubLive: (() => void) | null = null;
  private readonly live: StateSource | null;
  private readonly clock: PlaybackClock;
  private readonly tickMs: number;
  readonly timeZone: string;
  private readonly derive: HistorySourceOptions['derive'];

  constructor(readonly engine: Playback, opts: HistorySourceOptions = {}) {
    this.live = opts.live ?? null;
    this.clock = opts.clock ?? realClock;
    this.tickMs = opts.tickMs ?? 250;
    this.timeZone = opts.timeZone ?? 'UTC';
    this.derive = opts.derive;
    this.unsubLive = this.live?.subscribe((e) => { if (this._mode === 'live') this.emit(e.changed, e.removed, e.status); }) ?? null;
  }

  get mode(): PlaybackMode { return this._mode; }
  /** History: HA's data, but not current, so 'stale' (the viewer keeps the states and marks them). */
  get status(): SourceStatus { return this._mode === 'history' ? 'stale' : (this.live?.status ?? 'offline'); }
  get position(): number | null { return this._mode === 'history' ? this.engine.position : null; }
  get playing(): boolean { return this._mode === 'history' && this.engine.playing; }
  /** The position in the HA time zone, or 'live'. */
  get label(): string { return this._mode === 'history' ? formatInstant(this.engine.position, this.timeZone) : 'live'; }

  snapshot(): StateMap {
    return Object.freeze(this._mode === 'history' ? { ...this.shown } : { ...(this.live?.snapshot() ?? {}) });
  }

  registry(): Registry { return this.live?.registry?.() ?? {}; }

  subscribe(cb: (e: StateEvent) => void): () => void {
    this.subs.add(cb);
    return () => { this.subs.delete(cb); };
  }

  /** Enters history mode at t (clamped to the recorded window). */
  seek(t: string | number): void { this.engine.seek(t); this.refresh(); }

  play(speed?: Speed): void {
    this.engine.play(speed);
    this.refresh();
    if (this.stopTimer) return;
    let last = this.clock.now();
    this.stopTimer = this.clock.every(this.tickMs, () => {
      const now = this.clock.now();
      const moved = this.engine.advance(now - last);
      last = now;
      if (moved) this.refresh();
      if (!this.engine.playing) this.stop();
    });
  }

  pause(): void { this.engine.pause(); this.stop(); }

  /** Steps to the next (+1) or previous (-1) recorded change; false when there is none. */
  step(dir: 1 | -1): boolean {
    this.pause();
    const t = dir > 0 ? this.engine.next() : this.engine.prev();
    this.refresh();
    return t !== null;
  }

  /** Back to now: stops playback and shows the live states again. */
  goLive(): void {
    this.pause();
    if (this._mode === 'live') return;
    this._mode = 'live';
    const now = this.live?.snapshot() ?? {};
    const removed = Object.keys(this.shown).filter((id) => !(id in now));
    this.shown = {};
    this.emit(now, removed, this.status);
  }

  dispose(): void { this.stop(); this.unsubLive?.(); this.unsubLive = null; this.subs.clear(); }

  /** The states at the engine's position: every entity the history or the live source knows. One the history does
   *  not hold is unknown, never its live state. */
  private build(): Record<string, EntityState> {
    const live = this.live?.snapshot() ?? {};
    const out: Record<string, EntityState> = {};
    for (const id of new Set([...this.engine.entities, ...Object.keys(live)])) {
      const s = this.engine.stateOf(id);
      const at = new Date(s.since).toISOString();
      const attributes: Record<string, unknown> = {};
      const la = live[id]?.attributes ?? {};
      for (const k of STATIC_ATTRIBUTES) if (k in la) attributes[k] = la[k];
      out[id] = { entity_id: id, state: s.known ? s.state : NO_DATA, attributes, last_changed: at, last_updated: at };
    }
    return Object.assign(out, this.derive?.(this.engine.position));
  }

  private refresh(): void {
    const wasLive = this._mode === 'live';
    this._mode = 'history';
    const next = this.build();
    const changed: Record<string, EntityState> = {};
    for (const [id, s] of Object.entries(next)) {
      const p = this.shown[id];
      if (wasLive || !p || p.state !== s.state || p.last_changed !== s.last_changed) changed[id] = s;
    }
    const removed = wasLive ? Object.keys(this.live?.snapshot() ?? {}).filter((id) => !(id in next)) : Object.keys(this.shown).filter((id) => !(id in next));
    this.shown = next;
    if (wasLive || Object.keys(changed).length || removed.length) this.emit(changed, removed, this.status);
  }

  private stop(): void { this.stopTimer?.(); this.stopTimer = null; }

  private emit(changed: StateMap, removed: string[], status: SourceStatus): void {
    const e: StateEvent = { changed, removed, status };
    for (const cb of [...this.subs]) cb(e);
  }
}

/** The host's action adapter, guarded by playback: while `source` is in history mode nothing is allowed and every
 *  perform() is refused without reaching the host. `refused` records those calls (for tests and diagnostics). */
export function playbackActions(inner: ActionAdapter | null, source: HistoryStateSource): ActionAdapter & { readonly refused: Action[] } {
  const refused: Action[] = [];
  return {
    refused,
    get allowed(): readonly ActionSpec[] { return source.mode === 'history' || !inner ? [] : inner.allowed; },
    async perform(action: Action): Promise<ActionResult> {
      if (source.mode === 'history' || !inner) { refused.push(action); return 'denied'; }
      return inner.perform(action);
    },
  };
}

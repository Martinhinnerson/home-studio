// Read-only historical playback (roadmap E5, task #243): a pure engine over recorded HA state changes. seek(t) gives
// every entity's state at an instant; play() moves the position at 1x, 10x, 60x or 600x when the host calls
// advance(realMs); next()/prev() step to the neighbouring recorded change. No DOM, no timers, no network and no
// actions: the engine only reads the history it was given.
//
// Rules:
// - Time is UTC milliseconds throughout. Only formatInstant()/localDay() look at a time zone (the HA instance's),
//   so daylight saving changes never shift, repeat or drop a recorded change.
// - A state holds from its recorded time until the next record (HA records changes, not samples). Nothing is ever
//   interpolated.
// - Missing intervals are 'unknown': before an entity's first record, inside a declared gap (a failed read, the
//   recorder off) and after a gap until the entity's next record. HA's own 'unavailable' records stay as they are;
//   the E3 normalisation (src/core/capabilities.ts) draws both as unknown.

/** One recorded state: the shape readHistory() (src/ha/snapshot-source.ts) and GET /api/ha/history give. */
export interface HistoryPoint { state: string; at: string }
export type History = Readonly<Record<string, readonly HistoryPoint[]>>;

/** An interval with no data for any entity (HA was down, or a part of the history could not be read). */
export interface Gap { start: string | number; end: string | number }

export const SPEEDS = [1, 10, 60, 600] as const;
export type Speed = (typeof SPEEDS)[number];

/** What a missing interval shows. */
export const NO_DATA = 'unknown';

export interface PlaybackOptions {
  /** The recorded window. Seeking is clamped to it. */
  start: string | number;
  end: string | number;
  gaps?: readonly Gap[];
}

export interface StateAt {
  state: string;
  /** When this state began (UTC ms): its record, or the start of the missing interval. */
  since: number;
  /** false: a missing interval (no data); the state is NO_DATA. */
  known: boolean;
}

const ms = (t: string | number, what: string): number => {
  const v = typeof t === 'number' ? t : Date.parse(t);
  if (!Number.isFinite(v)) throw new Error(`${what} is not a time: ${String(t)}`);
  return v;
};

interface Track { t: number[]; s: string[] }

export class Playback {
  readonly start: number;
  readonly end: number;
  /** Every instant inside the window where some entity's state (or a gap) begins or ends, sorted, no repeats. */
  readonly changes: readonly number[];
  readonly entities: readonly string[];
  private tracks = new Map<string, Track>();
  private gaps: { s: number; e: number }[];
  private pos: number;
  private _speed: Speed = 1;
  private _playing = false;

  constructor(history: History, opts: PlaybackOptions) {
    this.start = ms(opts.start, 'start');
    this.end = ms(opts.end, 'end');
    if (this.end <= this.start) throw new Error('the playback window must end after it starts');
    this.gaps = (opts.gaps ?? []).map((g) => ({ s: ms(g.start, 'gap start'), e: ms(g.end, 'gap end') }))
      .filter((g) => g.e > g.s).sort((a, b) => a.s - b.s);
    const times = new Set<number>();
    for (const [id, points] of Object.entries(history)) {
      const rows = points.map((p) => ({ t: Date.parse(p.at), s: p.state === '' ? NO_DATA : p.state }))
        .filter((p) => Number.isFinite(p.t)).sort((a, b) => a.t - b.t);
      const tr: Track = { t: [], s: [] };
      for (const r of rows) {
        // two records at one instant: the later one wins; a repeat of the same state is not a change
        if (tr.t.length && tr.t[tr.t.length - 1] === r.t) { tr.s[tr.s.length - 1] = r.s; continue; }
        if (tr.s.length && tr.s[tr.s.length - 1] === r.s) continue;
        tr.t.push(r.t); tr.s.push(r.s);
      }
      this.tracks.set(id, tr);
      for (const t of tr.t) if (t > this.start && t <= this.end) times.add(t);
    }
    for (const g of this.gaps) for (const t of [g.s, g.e]) if (t > this.start && t <= this.end) times.add(t);
    this.changes = [...times].sort((a, b) => a - b);
    this.entities = [...this.tracks.keys()].sort();
    this.pos = this.start;
  }

  get position(): number { return this.pos; }
  get speed(): Speed { return this._speed; }
  get playing(): boolean { return this._playing; }

  /** One entity's state at t (clamped to the window). An entity the history does not hold is unknown. */
  stateOf(id: string, t = this.pos): StateAt {
    t = this.clamp(t);
    const gap = this.gaps.find((g) => g.s <= t && t < g.e);
    if (gap) return { state: NO_DATA, since: gap.s, known: false };
    const tr = this.tracks.get(id);
    const i = tr ? lastAtOrBefore(tr.t, t) : -1;
    if (!tr || i < 0) return { state: NO_DATA, since: this.start, known: false };
    const at = tr.t[i];
    // a gap after this record: the state after the gap is not known until the next record
    const after = this.gaps.filter((g) => g.e > at && g.e <= t);
    if (after.length) return { state: NO_DATA, since: after[after.length - 1].e, known: false };
    return { state: tr.s[i], since: Math.max(at, this.start), known: true };
  }

  /** Every entity's state at t. */
  statesAt(t = this.pos): Record<string, StateAt> {
    const out: Record<string, StateAt> = {};
    for (const id of this.entities) out[id] = this.stateOf(id, t);
    return out;
  }

  /** Moves the position (clamped to the window); returns it. Playing continues from there. */
  seek(t: string | number): number { this.pos = this.clamp(ms(t, 'seek time')); return this.pos; }

  play(speed: Speed = this._speed): void {
    if (!SPEEDS.includes(speed)) throw new Error(`speed must be one of ${SPEEDS.join(', ')}`);
    this._speed = speed;
    if (this.pos >= this.end) this.pos = this.start;     // play again from the start
    this._playing = true;
  }

  pause(): void { this._playing = false; }

  /** realMs of wall time passed: moves the position by realMs × speed while playing. Stops at the end.
   *  Returns whether the position moved. */
  advance(realMs: number): boolean {
    if (!this._playing || !(realMs > 0)) return false;
    const before = this.pos;
    this.pos = Math.min(this.end, this.pos + realMs * this._speed);
    if (this.pos >= this.end) this._playing = false;
    return this.pos !== before;
  }

  /** Steps to the next recorded change after the position; null (and no move) when there is none. */
  next(): number | null {
    const t = this.changes.find((c) => c > this.pos);
    if (t === undefined) return null;
    return (this.pos = t);
  }

  /** Steps to the previous recorded change before the position, or to the window start; null at the start. */
  prev(): number | null {
    if (this.pos <= this.start) return null;
    const i = lastAtOrBefore(this.changes as number[], this.pos - 1);
    return (this.pos = i >= 0 ? this.changes[i] : this.start);
  }

  private clamp(t: number): number { return Math.min(this.end, Math.max(this.start, t)); }
}

function lastAtOrBefore(a: readonly number[], t: number): number {
  let lo = 0, hi = a.length - 1, r = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (a[m] <= t) { r = m; lo = m + 1; } else hi = m - 1; }
  return r;
}

// ------------------------------------------------------------------------------------------------
// time zones: display only

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(timeZone: string): Intl.DateTimeFormat {
  let f = fmtCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'longOffset' });
    fmtCache.set(timeZone, f);
  }
  return f;
}

function parts(t: number, timeZone: string) {
  const p: Record<string, string> = {};
  for (const x of fmt(timeZone).formatToParts(new Date(t))) p[x.type] = x.value;
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(p.timeZoneName ?? '');
  const offsetMin = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0;
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second, offsetMin };
}

/** The UTC offset (minutes) of a time zone at instant t. */
export function utcOffset(t: number, timeZone: string): number { return parts(t, timeZone).offsetMin; }

const two = (n: number) => String(n).padStart(2, '0');

/** "2027-03-28 03:00:00 +02:00": the instant's wall time in the HA instance's time zone, with its offset, so the
 *  repeated hour of an autumn change reads unambiguously. */
export function formatInstant(t: number, timeZone: string): string {
  const p = parts(t, timeZone);
  const o = Math.abs(p.offsetMin);
  return `${p.y}-${two(p.mo)}-${two(p.d)} ${two(p.h)}:${two(p.mi)}:${two(p.s)} ${p.offsetMin < 0 ? '-' : '+'}${two(Math.floor(o / 60))}:${two(o % 60)}`;
}

/** The UTC instants of a local calendar day 'YYYY-MM-DD' in a time zone: 23 h or 25 h long on a change day. */
export function localDay(date: string, timeZone: string): { start: number; end: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error(`not a date: ${date}`);
  const midnight = (y: number, mo: number, d: number) => {
    const wall = Date.UTC(y, mo - 1, d);
    let t = wall - utcOffset(wall, timeZone) * 60_000;
    t = wall - utcOffset(t, timeZone) * 60_000;        // once more, in case the first guess crossed a change
    return t;
  };
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const next = new Date(Date.UTC(y, mo - 1, d + 1));
  return { start: midnight(y, mo, d), end: midnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()) };
}

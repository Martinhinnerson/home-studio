// What Home Assistant reports about the plan's players (#325), in the Sound section: apart from the plan's estimates,
// read only and only shown. It is the editor's Home Assistant snapshot (twin-data.ts), read again while the section is
// on screen. Only the allow-list of core/audio.ts's reportedStates is used (state, volume, muted, source, group):
// no titles, artists, pictures or user names. Nothing is written to the house file, an export or the browser's storage.
import { reportedStates, type ReportedPlayer } from '../core/audio.ts';
import type { House } from '../core/spec.ts';
import type { HaSnapshotV1 } from '../ha/snapshot.ts';
import { readTwinSnapshot } from './twin-data.ts';
import { msg, t } from './i18n.ts';

export const REFRESH_MS = 10_000;

const STATES: Record<string, string> = {
  playing: msg('Playing|player'), paused: msg('Paused|player'), idle: msg('Idle|player'), off: msg('Off|player'),
  on: msg('On|player'), standby: msg('Standby|player'), buffering: msg('Buffering|player'), unavailable: msg('Unavailable|player'),
};
export const isPlayer = (entity: unknown): entity is string => typeof entity === 'string' && entity.startsWith('media_player.');

/** The last good reading, and whether the last try got one. */
export interface Reading { snapshot: HaSnapshotV1 | null; at: number; ok: boolean }

export const ago = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 5 ? t('just now') : s < 90 ? t('{n} s ago', { n: s }) : s < 5400 ? t('{n} min ago', { n: Math.round(s / 60) }) : t('{n} h ago', { n: Math.round(s / 3600) });
};

/** One line: how old the reading is, or that there is no connection. */
export function readingLine(r: Reading | null, now: number): string {
  if (!r) return t('Reading from Home Assistant…');
  if (!r.snapshot) return t('Not connected to Home Assistant');
  const lost = r.snapshot.connection.status !== 'connected';
  if (!r.ok || lost) {
    const since = lost ? Date.parse(r.snapshot.connection.since) : r.at;
    return t('Not connected to Home Assistant. What is shown was read {age}.', { age: ago(now - Math.min(r.at, Number.isFinite(since) ? since : r.at)) });
  }
  return t('Read {age}', { age: ago(now - r.at) });
}

/** A player as the facts shown, in order: what it is doing, then volume, muted, source and its group. */
export interface Fact { key: 'state' | 'volume' | 'muted' | 'source' | 'group'; label: string; value: string }

/** `nameOf` names another player by the speaker in the plan that has its entity; entity ids are never shown. */
export function playerFacts(p: ReportedPlayer, nameOf: (entity: string) => string | undefined): Fact[] {
  if (!p.found) return [{ key: 'state', label: t('State'), value: t('No state for this player') }];
  const state = STATES[p.state ?? ''];
  const out: Fact[] = [{ key: 'state', label: t('State'), value: state ? t(state) : t('Unknown|player') }];
  if (p.state === 'unavailable') return out;
  if (p.volume !== undefined) out.push({ key: 'volume', label: t('Volume'), value: `${Math.round(Math.min(1, Math.max(0, p.volume)) * 100)} %` });
  if (p.muted !== undefined) out.push({ key: 'muted', label: t('Muted'), value: p.muted ? t('Yes') : t('No') });
  if (p.source) out.push({ key: 'source', label: t('Source'), value: p.source });
  const others = [...new Set(p.groupMembers ?? [])].filter(e => e !== p.entity);
  if (others.length) {
    const named = [...new Set(others.map(nameOf).filter((n): n is string => !!n))], rest = others.filter(e => !nameOf(e)).length;
    if (rest) named.push(rest === 1 ? t('1 player not on the plan') : t('{n} players not on the plan', { n: rest }));
    out.push({ key: 'group', label: t('Grouped with'), value: named.join(', ') });
  }
  return out;
}

/** The same, short, for a line beside an estimate (without the group and source). */
export const playerLine = (p: ReportedPlayer): string => playerFacts(p, () => undefined)
  .filter(f => f.key === 'state' || f.key === 'volume' || (f.key === 'muted' && p.muted))
  .map(f => f.key === 'volume' ? t('volume {v}', { v: f.value }) : f.key === 'muted' ? t('muted') : f.value).join(', ');

/** Speaker id -> what was read about its player. Empty without a snapshot. */
export function playersOf(house: House, r: Reading | null): Map<string, ReportedPlayer> {
  return new Map(r?.snapshot ? reportedStates(house, r.snapshot.states).players.map(p => [p.speaker, p]) : []);
}

let reading: Reading | null = null, tried = -Infinity, inflight: Promise<void> | null = null;

function read(): Promise<void> {
  tried = Date.now();
  return inflight ??= readTwinSnapshot().then((snapshot) => {
    reading = snapshot ? { snapshot, at: Date.now(), ok: true } : { snapshot: reading?.snapshot ?? null, at: reading?.at ?? Date.now(), ok: false };
  }).finally(() => { inflight = null; });
}

/** Calls `draw` now, every second, and after each new reading, for as long as `box` is on the page. */
export function follow(box: HTMLElement, draw: (r: Reading | null, now: number) => void): void {
  const paint = () => draw(reading, Date.now());
  const step = () => { if (Date.now() - tried >= REFRESH_MS) void read().then(paint); else if (inflight) void inflight.then(paint); };
  const timer = setInterval(() => {
    if (!box.isConnected) return clearInterval(timer);
    step();
    paint();
  }, 1000);
  paint();
  step();
}

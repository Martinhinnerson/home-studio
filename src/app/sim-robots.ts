// Live, simulated (#949): made-up robots that drive, so that following one can be seen without having any. A mower mows
// the lawn round its dock in stripes, a vacuum takes the rooms of its floor one by one. The way is worked out from the
// house; nothing is read from Home Assistant and nothing is written. Which house things count: devices with `track:`
// (they drive at once), and mowers and vacuums without one (they stand still until they are asked to drive).

import { toSite } from '../core/frame.ts';
import { doubtful, middleOf, robotKind, trackSpec, type RobotArea, type RobotLines, type RobotTrack } from '../core/robot-track.ts';
import type { House, Item, P2 } from '../core/spec.ts';
import { robotWay } from '../geom/robot-cover.ts';
import { h } from './panel.ts';
import { msg, t } from './i18n.ts';

// what the tags say (core/robot-words.ts); looked up in the same dictionaries
msg('Mowing'); msg('Cleaning'); msg('On its way home'); msg('In its dock'); msg('Paused'); msg('Needs help'); msg('Robot mower'); msg('Robot vacuum');
msg('no map yet'); msg('not heard from'); msg('seen just now'); msg('seen {n} s ago'); msg('seen {n} min ago'); msg('seen {n} h ago'); msg('seen {n} d ago');

export interface SimRobot { id: string; kind: 'mower' | 'vacuum'; floor: string; name: string; entity?: string; at: P2; followed: boolean }

/** The mowers and vacuums of a house: a dock without `track:` is none. */
export function simRobots(house: House): SimRobot[] {
  const out: SimRobot[] = [];
  const take = (it: Item, floor: string, frame?: { at: P2; rot: number }) => {
    const followed = !!trackSpec(it.track), entity = typeof it.entity === 'string' ? it.entity : undefined;
    const robot = (it.kind === 'mower' && !/dock/.test(String(it.model ?? ''))) || it.kind === 'vacuum' || !!entity?.startsWith('vacuum.');
    if ((!followed && !robot) || !it.at || it.at.length < 2) return;
    const kind = robotKind(it.kind);
    out.push({ id: it.uid, kind, floor: kind === 'mower' ? 'site' : floor, name: String(it.name ?? t(kind === 'mower' ? 'Robot mower' : 'Robot vacuum')), at: toSite(frame, it.at), followed, ...(entity && { entity }) });
  };
  for (const f of house.floors) for (const it of [...f.devices, ...f.furniture]) take(it, f.id, f.frame);
  for (const it of house.site.outdoor ?? []) take(it, 'site');
  return out;
}

/** Metres a second, and how much of the round is behind it when it is first seen. */
const SPEED = { mower: 0.9, vacuum: 0.5 }, HEAD_START = 0.38, HOME_S = 12;
/** A point of the trail each half metre, as a real one would be heard. */
const HEARD = 0.5;

/** One robot's made-up round: out over its ground, home, a rest, and again. */
export class SimRound {
  private readonly ends: number[] = [0];
  readonly length: number;
  drives: boolean;
  /** Out of touch since this moment of the clock (ms); null: heard from. */
  lost: number | null = null;
  /** A vacuum carried to another floor (#957): the round it makes there, and whether it is there now. */
  away: SimRound | null = null;
  carried = false;
  /** It has mapped the home again: what it says no longer lies on the drawing. */
  remapped = false;
  /** Sent somewhere by a person (#958): to rooms and home, or straight home. It stands in its dock after that. */
  trip: SimRound | null = null;
  homeward = false;
  paused = false;
  private s: number;
  private rest = 0;
  constructor(readonly robot: SimRobot, readonly way: P2[], head = HEAD_START) {
    way.forEach((p, i) => { if (i) this.ends.push(this.ends[i - 1]! + Math.hypot(p[0] - way[i - 1]![0], p[1] - way[i - 1]![1])); });
    this.length = this.ends[this.ends.length - 1]!;
    this.drives = robot.followed && this.length > 1;
    this.s = this.length * head;
  }
  private leg(s: number): number { let i = 1; while (i < this.ends.length - 1 && this.ends[i]! < s) i++; return i; }
  private point(s: number): { p: P2; h: number } {
    const i = this.leg(s), a = this.way[i - 1]!, b = this.way[i]!, l = this.ends[i]! - this.ends[i - 1]! || 1, u = Math.min(1, Math.max(0, (s - this.ends[i - 1]!) / l));
    return { p: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u], h: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI + 360) % 360 };
  }
  /** Drive on for so many seconds. */
  step(seconds: number): void {
    if (this.carried && this.away) return this.away.step(seconds);
    if (this.lost !== null || this.paused) return;
    if (this.trip) { this.trip.step(seconds); if (this.trip.s >= this.trip.length) this.trip = null; return; }
    if (!this.drives || this.length <= 1) return;
    if (this.s < this.length) { this.s = Math.min(this.length, this.s + SPEED[this.robot.kind] * seconds); this.rest = 0; }
    else if ((this.rest += seconds) > HOME_S) this.s = 0;
  }
  /** What it does now, and where it is. */
  get now(): { activity: 'docked' | 'working' | 'returning' | 'paused'; at: P2 } {
    const t = this.drive(0, []), a = t.activity;
    return { activity: a === 'working' || a === 'returning' || a === 'paused' ? a : 'docked', at: [t.position!.x, t.position!.y] };
  }
  /** Off over this way, and nothing after it. */
  send(way: P2[], homeward: boolean): boolean {
    const trip = new SimRound({ ...this.robot, followed: true }, way, 0);
    this.paused = false; this.drives = false;
    if (trip.length <= 0.5) { this.trip = null; return homeward; }
    trip.homeward = homeward;
    this.trip = trip;
    return true;
  }
  /** The whole round from its beginning, or on with what it was doing. */
  begin(): boolean {
    if (this.paused) { this.paused = false; return true; }
    if (this.length <= 1) return false;
    if (!this.drives || this.trip || this.s >= this.length) this.s = 0;
    this.trip = null; this.drives = true;
    return true;
  }
  track(now: number, areas: RobotArea[] = []): RobotTrack {
    if (this.remapped) return doubtful(this.drive(now, areas), this.robot, 'changed');
    if (!this.carried || !this.away) return this.drive(now, areas);
    const { dock: _, ...there } = this.away.drive(this.lost ?? now, areas);       // its dock stays where it is
    return there;
  }
  private drive(now: number, areas: RobotArea[]): RobotTrack {
    if (this.trip) { const t = this.trip.drive(this.lost ?? now, areas); return { ...t, ...(this.trip.homeward && { activity: 'returning' as const, trail: [], done: [] }), ...(this.paused && { activity: 'paused' as const }) }; }
    const { id, kind, name, entity, floor, at } = this.robot, home = !this.drives || this.s >= this.length;
    const base = { id, kind, name, ...(entity && { entity }), frame: floor, areas, dock: at, updated: new Date(this.lost ?? now).toISOString(), freshness: 'ok' as const, source: 'simulated' };
    if (home || this.length <= 1) return { ...base, position: { x: at[0], y: at[1], heading: 90 }, trail: [], route: [], done: [], activity: 'docked' };
    const here = this.point(this.s), i = this.leg(this.s), trail: P2[] = [], back = this.s > this.ends[this.ends.length - 2]!;
    for (let s = 0, k = 1; s < this.s; s += HEARD) { while (k < i && this.ends[k]! <= s) trail.push(this.way[k++]!); trail.push(this.point(s).p); }
    trail.push(here.p);
    const route: RobotLines = [[here.p, ...this.way.slice(i)]];
    return { ...base, position: { x: here.p[0], y: here.p[1], heading: here.h, accuracy: 0.1 }, trail: [trail], route, done: [], progress: this.s / this.length, activity: this.paused ? 'paused' : back ? 'returning' : 'working' };
  }
}

/** What a made-up robot does when it is asked, by the names Home Assistant's services have; false: it cannot. */
export function askRound(house: House, r: SimRound, service: string, rooms: string[] = []): boolean {
  const { activity, at } = r.now;
  if (service === 'pause' || service === 'stop') { r.paused = activity !== 'docked'; return true; }
  if (service === 'start' || service === 'start_mowing') return r.begin();
  if (service === 'return_to_base' || service === 'dock') return activity === 'docked' || r.send(robotWay(house, r.robot, { from: at, rooms: [] }), true);
  if (service !== 'clean_area') return false;
  const which = (house.floors.find((f) => f.id === r.robot.floor)?.rooms ?? []).flatMap((q, i) => (rooms.includes(q.key) ? [i] : []));
  return which.length > 0 && r.send(robotWay(house, r.robot, { from: at, rooms: which }), false);
}

/** The round of a vacuum on the next floor that has rooms to drive in, from the middle of its largest room. */
function roundAway(house: House, r: SimRobot): SimRound | null {
  if (r.kind !== 'vacuum') return null;
  for (const f of house.floors) {
    if (f.id === r.floor || !f.rooms.length) continue;
    const size = (q: (typeof f.rooms)[number]) => q.rects.reduce((s, [a, b, c, d]) => s + Math.abs((c - a) * (d - b)), 0), room = f.rooms.reduce((a, b) => (size(b) > size(a) ? b : a));
    const big = room.rects.reduce((a, b) => ((b[2] - b[0]) * (b[3] - b[1]) > (a[2] - a[0]) * (a[3] - a[1]) ? b : a), room.rects[0]!);
    const at: P2 = room.points ? middleOf(room.points) : [(big[0] + big[2]) / 2, (big[1] + big[3]) / 2];
    const there = { ...r, floor: f.id, at: toSite(f.frame, at), followed: true }, round = new SimRound(there, robotWay(house, there));
    if (round.length > 1) return round;
  }
  return null;
}

const STEP_MS = 2000;
/** The made-up robots of Live, and their part of the panel. `show`: the viewer's setRobotTracks. */
export class SimRobots {
  readonly rounds: SimRound[];
  readonly el: HTMLElement | null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly house: House | null;
  private readonly boxes = new Map<SimRound, HTMLInputElement>();
  /** Told at each step, for a box that shows what one does. */
  onStep: (() => void) | null = null;
  constructor(house: House | null, private readonly now: () => Date, private readonly show: (tracks: RobotTrack[] | null) => void, before?: SimRobots | null) {
    this.house = house;
    this.rounds = house ? simRobots(house).map((r) => new SimRound(r, robotWay(house, r))) : [];
    for (const r of this.rounds) { const b = before?.rounds.find((x) => x.robot.id === r.robot.id); if (b) { r.drives = b.drives && r.length > 1; r.trip = b.trip; r.paused = b.paused; r.lost = b.lost; r.remapped = b.remapped; if (b.carried) this.carry(r, true); } }
    this.el = this.rounds.length ? this.section() : null;
  }
  /** Carry it to another floor, or back. */
  private carry(r: SimRound, on: boolean): void { if (on && this.house) r.away ??= roundAway(this.house, r.robot); r.carried = on && !!r.away; }
  private section(): HTMLElement {
    const list = h('div', { class: 'render-list' });
    for (const r of this.rounds) {
      const box = (label: string, id: string, on: boolean, change: (on: boolean) => void) => {
        const b = h('input', { type: 'checkbox', 'data-sim': id }) as HTMLInputElement;
        b.checked = on;
        b.onchange = () => { change(b.checked); this.draw(); };
        return h('label', { class: 'r' }, b, ' ', label);
      };
      const drives = box(t('{name} drives', { name: r.robot.name }), `robot:${r.robot.id}`, r.drives, (on) => { r.drives = on; r.trip = null; r.paused = false; });
      this.boxes.set(r, drives.querySelector('input')!);
      if (r.length <= 1) { drives.querySelector('input')!.disabled = true; drives.title = t('There is no free ground round it to drive on.'); }
      list.append(drives, box(t('{name}: no news for 12 minutes', { name: r.robot.name }), `robot-lost:${r.robot.id}`, r.lost !== null, (on) => { r.lost = on ? this.now().getTime() - 12 * 60e3 : null; }));
      if (r.robot.kind !== 'vacuum') continue;
      const floors = this.house!.floors.filter((f) => f.id !== r.robot.floor && f.rooms.length);
      if (floors.length) list.append(box(t('{name}: carried to another floor', { name: r.robot.name }), `robot-carried:${r.robot.id}`, r.carried, (on) => this.carry(r, on)));
      list.append(box(t('{name}: has made a new map', { name: r.robot.name }), `robot-remapped:${r.robot.id}`, r.remapped, (on) => { r.remapped = on; }));
    }
    return h('section', { class: 'render-sec render-robots' }, h('h5', {}, t('Robots')), list);
  }
  /** Asked by a person in the simulation (#958): only the picture changes. `rooms`: their keys, on the robot's floor. */
  ask(id: string, service: string, rooms: string[] = []): boolean {
    const r = this.rounds.find((x) => x.robot.id === id);
    if (!r || !this.house) return false;
    if (r.carried) {                                                   // back on its own floor first
      r.carried = false;
      for (const b of this.el?.querySelectorAll<HTMLInputElement>('input[data-sim]') ?? []) if (b.dataset.sim === `robot-carried:${id}`) b.checked = false;
    }
    const ok = askRound(this.house, r, service, rooms);
    this.draw();
    return ok;
  }
  start(): void { if (this.rounds.length && !this.timer) { this.draw(); this.timer = setInterval(() => { for (const r of this.rounds) r.step(STEP_MS / 1000); this.draw(); this.onStep?.(); }, STEP_MS); } }
  stop(): void { clearInterval(this.timer); this.timer = undefined; }
  draw(): void {
    const now = this.now().getTime();
    // one that was never asked to drive is left to the house as it is
    for (const [r, b] of this.boxes) b.checked = r.drives;
    this.show(this.rounds.filter((r) => r.robot.followed || r.drives || r.trip || r.paused).map((r) => r.track(now)));
  }
}

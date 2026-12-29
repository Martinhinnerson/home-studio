// Walking round the house to link devices (Q1, #323): a person works one thing by hand, Home Assistant says what
// changed, and the changes heard are ranked as what the thing could be. Pure: no DOM, no network, no clock of its own.
// Nothing here links anything: a person confirms, and `walkOp` is the ordinary edit command for that.
//
// A round: listening -> settling (something changed; what changes with it is waited for) -> heard, or timeout. Several
// entities heard at once are all offered, and "do it again" keeps those that changed both times.
import type { ModelNode } from './home-graph.ts';
import { nameSimilarity } from './commission.ts';
import { fit, kindForDevice, type HaEntity, type HaKind } from '../ha/match.ts';

export const SETTLE_MS = 2500, TIMEOUT_MS = 60_000;
/** An entity heard in this many rounds that were not for it changes by itself: it is offered last. */
export const RESTLESS = 2;

export type WalkDo = 'light' | 'open' | 'motion' | 'wet' | 'play' | 'run' | 'climate' | 'use';
export interface WalkTarget {
  id: string; src: string; kind: 'lamp' | 'door' | 'window' | 'motion' | 'leak' | 'device';
  /** its name in the house, when it has one of its own */
  name?: string;
  room?: string; roomName?: string; area?: string; floor: string;
  takes: HaKind; do: WalkDo;
}

const DOES: Partial<Record<HaKind, WalkDo>> = { media: 'play', running: 'run', climate: 'climate', water: 'run', lift: 'open', binary: 'run', mower: 'run', any: 'use' };
/** What a device of no known kind may be: things that are switched, never a meter that changes by itself. */
const WORKED = new Set(['light', 'switch', 'media_player', 'climate', 'cover', 'lock', 'fan', 'vacuum', 'lawn_mower', 'valve', 'water_heater', 'humidifier', 'binary_sensor', 'input_boolean']);
const BY_ITSELF = new Set(['motion', 'occupancy', 'presence', 'moving', 'connectivity', 'battery', 'battery_charging', 'update', 'problem', 'light', 'sound', 'vibration']);
const NOT_WORKED = new Set(['unavailable', 'unknown', '']);

/** The things of the house that can be worked by hand and are linked to nothing, floor by floor and room by room.
 *  `item`: the raw entry behind a node's src. */
export function walkTargets(nodes: ModelNode[], floors: string[], item: (src: string) => any): WalkTarget[] {
  const byId = new Map(nodes.map((n) => [n.id, n])), out: (WalkTarget & { order: number })[] = [];
  const roomOrder = new Map(nodes.filter((n) => n.kind === 'room').map((n) => [n.id, Number(/\.rooms\[(\d+)\]/.exec(n.src ?? '')?.[1] ?? 99)]));
  for (const n of nodes) {
    if (!n.src || n.uninstrumented || n.entities?.length) continue;
    const raw = item(n.src);
    if (!raw || raw.installs) continue;                   // an installation history is kept where it is written
    let kind: WalkTarget['kind'], takes: HaKind, act: WalkDo | undefined;
    if (n.kind === 'opening' && (n.type === 'door' || n.type === 'window')) { kind = n.type; takes = 'contact'; act = 'open'; }
    else if (n.kind !== 'item') continue;
    else if (n.type === 'lamp') { kind = 'lamp'; takes = 'light'; act = 'light'; }
    else if (n.type === 'motion') { kind = 'motion'; takes = 'motion'; act = 'motion'; }
    else if (n.type === 'leak') { kind = 'leak'; takes = 'moisture'; act = 'wet'; }
    else if (n.type === 'device') { kind = 'device'; takes = kindForDevice(raw.kind); act = DOES[takes]; }
    else continue;
    if (!act) continue;                                   // a charger's or a car's readings are not worked by hand
    const parent = n.parent ? byId.get(n.parent) : undefined, room = parent?.kind === 'room' ? parent : undefined;
    const floor = /^([^.:/]+)/.exec(n.src)![1]!;
    const own = raw.name ?? raw.door?.name;
    out.push({ id: n.id, src: n.src, kind, floor, takes, do: act, ...(own ? { name: String(own) } : {}),
      ...(room ? { room: room.id, roomName: room.name, ...(room.area ? { area: room.area } : {}) } : {}),
      order: (room ? roomOrder.get(room.id) ?? 99 : 100) });
  }
  const level = (f: string) => { const i = floors.indexOf(f); return i < 0 ? floors.length : i; };
  return out.map((x, i) => ({ x, i })).sort((a, b) => level(a.x.floor) - level(b.x.floor) || a.x.order - b.x.order || a.i - b.i).map(({ x: { order: _, ...x } }) => x);
}

/** 0: what the thing takes, 1: could be; null: never. */
export function couldBe(target: WalkTarget, e: Pick<HaEntity, 'domain' | 'device_class' | 'own'>): 0 | 1 | null {
  if (target.takes === 'any' && !WORKED.has(e.domain)) return null;
  const tier = fit(target.takes, e);
  // a person walking about sets off motion sensors: never what a door or a machine is
  if (e.domain === 'binary_sensor' && target.takes !== 'motion' && BY_ITSELF.has(e.device_class ?? '')) return null;
  // a sensor that says it is another kind than the thing is not it; one that does not say may be
  if (tier === 0 && target.kind === 'window' && /door/.test(e.device_class ?? '')) return 1;
  if (tier === 0 && target.kind === 'door' && e.device_class === 'window') return 1;
  return tier === 1 && e.device_class && ['contact', 'motion', 'moisture'].includes(target.takes) ? null : tier;
}

/** The entities to listen to for a target, the likeliest first (a long list may be cut off). */
export function listenTo(target: WalkTarget, entities: HaEntity[]): string[] {
  return entities.flatMap((e) => { const tier = couldBe(target, e); return tier === null ? [] : [{ id: e.entity_id, tier, far: target.area && e.area_id === target.area ? 0 : 1 }]; })
    .sort((a, b) => a.tier - b.tier || a.far - b.far || (a.id < b.id ? -1 : 1)).map((x) => x.id);
}

export interface Heard { from: string; to: string; first: number; times: number }
export type Phase = 'listening' | 'settling' | 'heard' | 'timeout';
export interface Offer {
  entity: HaEntity; from: string; to: string;
  sameArea: boolean; again: boolean; restless: boolean;
  /** linked to something else already: said, never offered */
  used: boolean;
}

/** One thing being worked. Feed it every state that arrives; ask it what it has heard. */
export class WalkRound {
  private now: Record<string, string>;
  private got = new Map<string, Heard>();
  private kept: Set<string> | null = null;
  private not = new Set<string>();
  private since: number;
  private closed = false;
  constructor(states: Record<string, string>, at: number, private settleMs = SETTLE_MS, private timeoutMs = TIMEOUT_MS) { this.now = { ...states }; this.since = at; }

  /** The states as they are after a break: nothing between is a sign of anything. */
  rebase(states: Record<string, string>, at: number): void { this.now = { ...states }; if (!this.got.size) this.since = at; }

  hear(entity: string, to: string, at: number): void {
    const from = this.now[entity];
    this.now[entity] = to;
    // a device that came or went, and one never seen before, was not worked by anybody
    if (this.not.has(entity) || from === undefined || from === to || NOT_WORKED.has(from) || NOT_WORKED.has(to)) return;
    const phase = this.phase(at);
    const was = this.got.get(entity);
    if (was) { was.to = to; was.times++; return; }
    if (phase === 'heard' || phase === 'timeout') return;       // too late to belong to it
    this.got.set(entity, { from, to, first: at, times: 1 });
  }

  phase(at: number): Phase {
    if (this.closed) return this.got.size ? 'heard' : 'timeout';
    if (!this.got.size) { if (at - this.since < this.timeoutMs) return 'listening'; this.closed = true; return 'timeout'; }
    const first = Math.min(...[...this.got.values()].map((h) => h.first));
    if (at - first < this.settleMs) return 'settling';
    this.closed = true;
    return 'heard';
  }

  /** Listen once more. What was heard so far is remembered: what changes both times comes first. */
  again(at: number): void {
    if (this.got.size) this.kept = new Set(this.got.keys());
    this.got.clear();
    this.closed = false;
    this.since = at;
  }

  /** The person says it is none of what was heard: those are not offered again for this thing. */
  reject(at: number): void {
    for (const id of this.got.keys()) this.not.add(id);
    this.got.clear();
    this.kept = null;
    this.again(at);
  }

  heard(): ReadonlyMap<string, Heard> { return this.got; }

  /** What it could be, the likeliest first. After "again" only what changed both times, if anything did. */
  offers(target: WalkTarget, entities: HaEntity[], used: ReadonlySet<string>, restless: ReadonlyMap<string, number> = new Map()): Offer[] {
    const known = new Map(entities.map((e) => [e.entity_id, e]));
    const name = [target.roomName, target.name].filter(Boolean).join(' ');
    let list = [...this.got].flatMap(([id, h]) => {
      const entity = known.get(id), tier = entity && couldBe(target, entity);
      if (!entity || tier === null || tier === undefined) return [];
      const offer: Offer = { entity, from: h.from, to: h.to, sameArea: !!target.area && entity.area_id === target.area, again: !!this.kept?.has(id), restless: (restless.get(id) ?? 0) >= RESTLESS, used: used.has(id) };
      return [{ offer, tier, alike: name ? Math.max(nameSimilarity(name, entity.name), target.name ? nameSimilarity(target.name, entity.name) : 0) : 0, first: h.first }];
    });
    if (list.some((x) => x.offer.again)) list = list.filter((x) => x.offer.again);
    const n = (b: boolean) => (b ? 0 : 1);
    return list.sort((a, b) => n(!a.offer.used) - n(!b.offer.used) || n(!a.offer.restless) - n(!b.offer.restless) || a.tier - b.tier
      || n(a.offer.sameArea) - n(b.offer.sameArea) || b.alike - a.alike || a.first - b.first).map((x) => x.offer);
  }
}

/** The edit command that links a target to the entity a person confirmed. */
export function walkOp(t: WalkTarget, entity: string): Record<string, unknown> {
  switch (t.kind) {
    case 'lamp': return { op: 'lamp.set', id: t.id, entity };
    case 'device': return { op: 'device.set', id: t.id, entity };
    case 'door': return { op: 'opening.set', opening: t.src, door: { entity } };
    case 'window': return { op: 'opening.set', opening: t.src, entity };
    default: return { op: 'sensor.set', sensor: t.src, entity };
  }
}

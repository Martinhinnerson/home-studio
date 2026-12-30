// Live's energy layer (#960, #963): makes the picture the viewer shows from the states on show (Home Assistant's, a replay
// or the made-up ones). It works only while the layer is on. With Home Assistant it reads which sensors are the home's
// energy from the snapshot, once, and follows those the house does not bind itself on a stream of its own, which also asks
// for the day's prices: one day at a time, at most once an hour, tomorrow's only when they are out. The house's own stream,
// and any control on it, is never touched by this. Inside Home Assistant's panel only what the house file says is shown.
import type { HouseViewer, StateMap, StateSource } from '../viewer/contract.ts';
import { energyEntities, sourcesInHouse, type EnergySources, type EnergyState } from '../core/energy-model.ts';
import { energyPicture, withHouseConsumers, type EnergyPicture } from '../core/energy-picture.ts';
import { joinPrices, priceReads, priceStrip, pricesFrom, type PricePicture, type PricePoint } from '../core/price-strip.ts';
import { parseRead, readKey } from '../core/response-services.ts';
import { createHaLive, type HaLive } from './ha-live.ts';
import type { ReadResult } from '../ha/response-poll.ts';

/** What is on show now. */
export interface EnergyShow {
  raw: any; viewer: HouseViewer | null;
  /** the states on show */
  states: StateSource | null;
  kind: 'simulated' | 'live' | 'history';
  /** the house's name on the dev server; null inside Home Assistant's panel, where there is no server to ask */
  house: string | null;
  now: number; timeZone?: string | undefined;
  /** the made-up prices of a simulated day */
  prices?: PricePoint[] | null;
}

const has = (s: EnergySources) => !!(s.grid.length || s.solar.length || s.battery.length);
/** Does the house file say anything the layer could show: a fuse box or energy sensors? */
export const showsEnergy = (raw: any): boolean => typeof raw?.grid?.sensor === 'string' || (!!raw?.energy && typeof raw.energy === 'object');

export async function readEnergySettings(doFetch: typeof fetch = fetch): Promise<EnergySources | null> {
  try {
    const r = await doFetch('/api/ha/snapshot', { cache: 'no-store' });
    return r.ok ? (await r.json())?.energy ?? null : null;
  } catch { return null; }
}

/** The price part: now from the sensor, ahead from the answers. */
export function pricePicture(now: EnergyNowPrice, points: PricePoint[], at: number, timeZone?: string): PricePicture | undefined {
  if (!now) return undefined;                                                   // a fixed price or none: nothing to choose by
  const strip = points.length ? priceStrip(points, at, { ...(timeZone ? { timeZone } : {}) }) : null;
  return { now: now.value, unit: now.unit, ...(now.stale ? { stale: true } : {}), ...(strip ?? {}), ...(timeZone ? { timeZone } : {}) };
}
type EnergyNowPrice = { value: number | null; unit: string | null; stale?: boolean } | null;

export class EnergyFeed {
  /** The last picture given to the viewer (tests read it). */
  picture: EnergyPicture | null = null;
  /** Home Assistant's Energy settings; undefined: not read yet. */
  private settings: EnergySources | null | undefined;
  private asked = false;
  private turn = 0;
  private own: HaLive | null = null;
  private answers = new Map<string, unknown>();
  private noPrices = '';
  private off: (() => void) | null = null;
  private source: StateSource | null = null;
  private viewer: HouseViewer | null = null;
  private last = '';
  private tick: ReturnType<typeof setInterval> | null = null;
  private frame: unknown = null;

  constructor(private readonly show: () => EnergyShow, private readonly on: () => boolean, private readonly drawn: () => void = () => {},
    private readonly o: { live?: () => HaLive; settings?: () => Promise<EnergySources | null> } = {}) {}

  /** Something changed: the layer, the states' source, the house or the view. */
  update(): void {
    if (!this.on()) { this.stop(); return; }
    const s = this.show();
    if (s.states !== this.source) { this.off?.(); this.source = s.states; this.off = s.states?.subscribe(() => this.soon()) ?? null; }
    if (s.kind === 'simulated') this.closeOwn();
    else if (s.house !== null && !this.asked) {
      this.asked = true;
      const turn = this.turn;                                                   // an answer from before a reset is another home's
      void (this.o.settings ?? readEnergySettings)().then((v) => { if (this.turn === turn) { this.settings = v; this.update(); } });
    }
    this.tick ??= setInterval(() => this.update(), 60_000);                     // ages, the hour, the day's new prices
    this.draw(s);
  }
  /** Many states at once are one picture. */
  private soon(): void { this.frame ??= setTimeout(() => { this.frame = null; if (this.on()) this.draw(this.show()); }, 30); }

  private draw(s: EnergyShow): void {
    const live = s.kind !== 'simulated';
    const found = live ? this.settings ?? null : null;
    const sources = found && has(found) || (s.raw?.energy && typeof s.raw.energy === 'object') ? withHouseConsumers(sourcesInHouse(found, s.raw), s.raw) : null;
    if (s.kind === 'live') this.follow(s, sources);
    const p = sources && has(sources) ? this.make(s, sources) : null;
    const key = JSON.stringify(p);
    if (key === this.last && s.viewer === this.viewer) return;
    this.last = key; this.viewer = s.viewer; this.picture = p;
    s.viewer?.setEnergy?.(p);
    this.drawn();
  }

  private make(s: EnergyShow, sources: EnergySources): EnergyPicture {
    const own = this.own?.snapshot() ?? {}, shown: StateMap = s.states?.snapshot() ?? {}, states: Record<string, EnergyState | undefined> = {};
    for (const id of energyEntities(sources)) {
      const a = Object.hasOwn(shown, id) ? shown[id] : undefined, b = own[id];
      // a replay has its own states, and only the unit from the live one
      states[id] = s.kind === 'history' ? a && { ...a, attributes: { ...b?.attributes, ...a.attributes } } : a ?? b;
    }
    const up = s.kind !== 'live' || (s.states?.status === 'live' && (!this.own || this.own.status !== 'stale' && this.own.status !== 'disconnected' || !Object.keys(own).length));
    // a replay holds changes only: how long a value has stood says nothing
    const p = energyPicture(sources, states, { now: s.now, live: up, ...(s.kind === 'live' ? {} : { staleMs: Infinity }) });
    const grid = sources.grid.find((g) => g.price !== undefined || g.fixedPrice !== undefined);
    if (grid?.price) {
      const x = states[grid.price], unit = x?.attributes?.unit_of_measurement, n = x && /^\s*[-+]?[\d.]+(e[-+]?\d+)?\s*$/i.test(x.state) ? Number(x.state) : NaN, value = Number.isFinite(n) ? n : null;
      const price = pricePicture({ value, unit: typeof unit === 'string' && unit ? unit : null, stale: !up }, this.points(s, typeof unit === 'string' ? unit : null, value), s.now, s.timeZone);
      if (price) p.price = price;
    }
    return p;
  }

  private points(s: EnergyShow, unit: string | null, value: number | null): PricePoint[] {
    if (s.kind === 'simulated') return s.prices ?? [];
    if (s.kind === 'history') return [];                                        // the hours ahead of then are gone by
    return joinPrices([...this.answers].flatMap(([key, a]) => { const r = parseRead(key); return r ? [pricesFrom(r.service, a, unit)] : []; }), s.now, value);
  }

  /** The stream of this layer's own: the sensors the house's stream does not have, and the prices of the house's sensor. */
  private follow(s: EnergyShow, sources: EnergySources | null): void {
    if (s.house === null) return;
    const main = s.states?.snapshot() ?? {}, ids = sources ? energyEntities(sources).filter((id) => !Object.hasOwn(main, id) || this.mine.has(id)) : [];
    const price = s.raw?.energy?.grid?.price, reads = typeof price === 'string' && this.noPrices !== price ? priceReads(price, s.now, s.timeZone) : [];
    if (!ids.length && !reads.length) { this.closeOwn(); return; }
    if (s.states?.status !== 'live') return;                                    // not before the house's own states are there
    if (!this.own) {
      const own = this.own = this.o.live?.() ?? createHaLive({ always: [] });
      own.subscribe(() => {
        // the saved house does not name this price (yet): the sensors go on without it
        if (this.own === own && own.connection === 'disconnected' && own.reason === 'invalid' && !this.noPrices && typeof price === 'string') { this.noPrices = price; queueMicrotask(() => this.update()); }
        this.soon();
      });
      own.onData((r) => this.answer(r));
    }
    this.mine = new Set(ids);
    const wanted = new Set(reads.map(readKey));
    for (const k of this.answers.keys()) if (!wanted.has(k)) this.answers.delete(k);
    this.own.setScope(s.house, ids.length ? ids : [price as string], reads);
  }
  private mine = new Set<string>();
  private answer(r: ReadResult): void { if (r.response !== undefined) { this.answers.set(r.key, r.response); this.soon(); } }

  private closeOwn(): void { this.own?.close(); this.own = null; this.mine.clear(); this.answers.clear(); }
  /** Another house or another Home Assistant: what was read is not theirs. */
  reset(): void { this.turn++; this.closeOwn(); this.settings = undefined; this.asked = false; this.noPrices = ''; }
  stop(): void {
    this.closeOwn();
    this.off?.(); this.off = null; this.source = null;
    if (this.tick) clearInterval(this.tick);
    if (this.frame) clearTimeout(this.frame as number);
    this.tick = this.frame = null;
    this.picture = null; this.last = ''; this.viewer = null;
  }
  /** The energy sensors a replay must read besides the house's own. */
  get entities(): string[] { return [...this.mine]; }
}

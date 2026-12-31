// The electricity price now and ahead (#963): the answers of the services that give a day's prices, put together, and what
// they say about the coming hours: which are cheap or dear for today, and the cheapest hours in a row. Pure.
// Times are instants (ms), so a day of 23 or 25 hours and midnight need nothing of their own; only "today" asks for a zone.
//
// The answers (home-assistant/core, read 2026-12-29):
//   nordpool.get_prices_for_date  {SE3: [{start, end, price}, ...]}, per MWh ("All prices are returned in [Currency]/MWh",
//                                 the integration's own documentation), for the market's day
//   tibber.get_prices             {prices: {home: [{start_time, price}, ...]}}, in the unit of its price sensor

export interface PricePoint { start: number; end: number; price: number }
/** 0: among today's cheapest quarter; 3: among its dearest. */
export type PriceBand = 0 | 1 | 2 | 3;
export type PriceLevel = 'cheap' | 'normal' | 'dear';
export interface PriceCell { start: number; /** The hour's mean; null: not known. */ price: number | null; band: PriceBand | null }
/** What the viewer is told. `cells`: the hours from this one on, 24 at most, as far as they are known. */
export interface PricePicture {
  now: number | null; unit: string | null; stale?: boolean;
  level?: PriceLevel; cells?: PriceCell[];
  /** The cheapest hours in a row from now on, and their mean. */
  cheapest?: { start: number; end: number; price: number };
  timeZone?: string;
}

export const PRICE_SERVICES = ['nordpool.get_prices_for_date', 'tibber.get_prices'] as const;
const HOUR = 3_600_000;
const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** An answer's prices in the price sensor's own unit, by area or home. A unit that is not one of energy: nothing. */
export function pricesFrom(service: string, answer: unknown, unit: string | null): Record<string, PricePoint[]> {
  const per = /\/\s*([kM])Wh$/.exec(unit ?? '')?.[1], nordpool = service === PRICE_SERVICES[0];
  if (!per || !isObj(answer) || (!nordpool && service !== PRICE_SERVICES[1])) return {};
  if (!nordpool && per !== 'k') return {};                                    // Tibber's are per kWh
  const by = nordpool ? answer : isObj(answer.prices) ? answer.prices : {}, k = nordpool && per === 'k' ? 1 / 1000 : 1;
  const out: Record<string, PricePoint[]> = {};
  for (const [name, list] of Object.entries(by)) {
    const rows = (Array.isArray(list) ? list : []).filter(isObj).map((r) => ({ start: Date.parse(r.start ?? r.start_time), end: Date.parse(r.end), price: r.price }))
      .filter((r) => Number.isFinite(r.start) && typeof r.price === 'number' && Number.isFinite(r.price)).sort((a, b) => a.start - b.start);
    const points = rows.flatMap((r, i) => {
      const step = i + 1 < rows.length ? rows[i + 1]!.start - r.start : i ? r.start - rows[i - 1]!.start : HOUR;
      const end = Number.isFinite(r.end) ? r.end : r.start + Math.min(step, HOUR);
      return end > r.start ? [{ start: r.start, end, price: Number((r.price * k).toPrecision(12)) }] : [];
    });
    if (points.length) out[name] = points;
  }
  return out;
}

const at = (points: readonly PricePoint[], now: number) => points.find((p) => p.start <= now && now < p.end);

/** Several days' answers as one list. With more than one area or home, the one whose price now is the sensor's; when that
 *  does not single one out, nothing: another area's prices would be wrong. */
export function joinPrices(days: readonly Record<string, PricePoint[]>[], now: number, value: number | null): PricePoint[] {
  const all = new Map<string, Map<number, PricePoint>>();
  for (const d of days) for (const [name, points] of Object.entries(d)) {
    const m = all.get(name) ?? all.set(name, new Map()).get(name)!;
    for (const p of points) m.set(p.start, p);
  }
  let lists = [...all.values()].map((m) => [...m.values()].sort((a, b) => a.start - b.start));
  if (lists.length > 1) lists = lists.filter((l) => { const p = at(l, now); return p && value !== null && Math.abs(p.price - value) <= Math.max(1e-6, Math.abs(value) * 0.005); });
  return lists.length === 1 ? lists[0]! : [];
}

export const dayIn = (ms: number, timeZone?: string): string => {
  const p = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', ...(timeZone ? { timeZone } : {}) }).formatToParts(ms), g = (t: string) => p.find((x) => x.type === t)!.value;
  return `${g('year')}-${g('month')}-${g('day')}`;
};
const minutesIn = (ms: number, timeZone: string) => {
  const p = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).formatToParts(ms), g = (t: string) => Number(p.find((x) => x.type === t)!.value);
  return g('hour') * 60 + g('minute');
};

/** The day-ahead market's clock: the day's prices belong to its day, and the next day's are out about 12:45 to 13:00 there. */
const MARKET = 'Europe/Oslo', OUT = 13 * 60 + 15;
/** What to ask for now: today, and tomorrow once its prices are out. One day at a time, as the services take it. */
export function priceReads(entity: string, now: number, timeZone?: string): { service: string; entity: string; day: string }[] {
  const out = minutesIn(now, MARKET) >= OUT;
  return PRICE_SERVICES.flatMap((service) => {
    const today = dayIn(now, service === PRICE_SERVICES[0] ? MARKET : timeZone);
    const next = new Date(Date.parse(`${today}T00:00:00Z`) + 24 * HOUR).toISOString().slice(0, 10);
    return (out ? [today, next] : [today]).map((day) => ({ service, entity, day }));
  });
}

/** The mean over a time, weighted by how long each price holds; null when any of it is not known. */
function mean(points: readonly PricePoint[], start: number, end: number): number | null {
  let sum = 0, known = 0;
  for (const p of points) { const d = Math.min(p.end, end) - Math.max(p.start, start); if (d > 0) { sum += d * p.price; known += d; } }
  return known >= end - start - 1 ? sum / known : null;
}
const quantile = (sorted: readonly number[], q: number) => { const x = (sorted.length - 1) * q, i = Math.floor(x); return sorted[i]! + (sorted[Math.min(i + 1, sorted.length - 1)]! - sorted[i]!) * (x - i); };

/** The coming hours. null when today's prices are not known, or do not differ (a fixed price): there is nothing to show. */
export function priceStrip(points: readonly PricePoint[], now: number, o: { timeZone?: string; hours?: number; run?: number } = {}): Required<Pick<PricePicture, 'level' | 'cells'>> & Pick<PricePicture, 'cheapest'> | null {
  const current = at(points, now), day = dayIn(now, o.timeZone), ours = points.filter((p) => dayIn(p.start, o.timeZone) === day);
  // the market's day begins at another time than a home's in another zone: just after its midnight only an hour or so of the
  // home's day is among the prices, too little to call anything dear or cheap by. Then all that is known is compared
  const today = ours.length && ours.at(-1)!.end - ours[0]!.start < 4 * HOUR ? points : ours;
  if (!current || !today.length) return null;
  const hoursFrom = (start: number, end: number) => Array.from({ length: Math.ceil((end - start) / HOUR - 1e-9) }, (_, i) => start + i * HOUR);
  const known = hoursFrom(today[0]!.start, today.at(-1)!.end).map((s) => mean(today, s, Math.min(s + HOUR, today.at(-1)!.end))).filter((x): x is number => x !== null).sort((a, b) => a - b);
  if (known.length < 4 || known.at(-1)! - known[0]! < 1e-9) return null;
  const [q1, q2, q3] = [0.25, 0.5, 0.75].map((q) => quantile(known, q)) as [number, number, number];
  // cheap goes first: a day with one low price and a few peaks is cheap outside the peaks
  const band = (p: number): PriceBand => (p <= q1 ? 0 : p >= q3 ? 3 : p <= q2 ? 1 : 2);
  const first = today[0]!.start + Math.floor((now - today[0]!.start) / HOUR) * HOUR, hours = o.hours ?? 24, last = Math.min(first + hours * HOUR, points.at(-1)!.end);
  const cells = hoursFrom(first, last).map((start): PriceCell => { const price = mean(points, start, start + HOUR); return { start, price, band: price === null ? null : band(price) }; });
  while (cells.length && cells.at(-1)!.price === null) cells.pop();
  const long = (o.run ?? 3) * HOUR;
  let cheapest: PricePicture['cheapest'];
  for (const p of points) {
    if (p.start < current.start || p.start + long > last) continue;
    const price = mean(points, p.start, p.start + long);
    if (price !== null && (!cheapest || price < cheapest.price - 1e-9)) cheapest = { start: p.start, end: p.start + long, price };
  }
  const b = band(current.price);
  return { level: b === 0 ? 'cheap' : b === 3 ? 'dear' : 'normal', cells, ...(cheapest ? { cheapest } : {}) };
}

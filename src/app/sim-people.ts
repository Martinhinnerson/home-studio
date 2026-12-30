// Live, simulated (#967): somebody made up walks slowly round inside a room, so that the people layer can be seen without
// Home Assistant. In a house with a radar it is the radar's own sensors that say so, with made-up numbers; a house without
// one gets a made-up radar in its largest room, in the preview's build only, where nobody walks until it is asked for.
// A person followed by Bluetooth is put in a room by hand. Nothing here is written anywhere.
// This is the section in the panel and what the sensors say; the way that is walked is sim-walker.ts.
import { isSimId } from '../core/sim-ids.ts';
import { toRadar } from '../core/radar.ts';
import type { PlaceRoom, TwinPeople } from '../core/whereabouts.ts';
import type { Twin } from '../viewer/contract.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';
import type { SimulatedStates } from './render-sim.ts';
import { Walker } from './sim-walker.ts';

const STEP_MS = 1000;
const people = (twin: Twin | null | undefined): TwinPeople => (twin?.people ?? {}) as TwinPeople;

/** The house has a radar or a followed person of its own, not only the made-up one. */
export function hasRealPeople(twin: Twin | null | undefined): boolean {
  const p = people(twin);
  return !!p.who?.length || !!p.radars?.some((r) => r.zones?.length || r.targets?.some((k) => !k.some(isSimId)));
}

export class SimPeople {
  readonly walkers: Walker[];
  readonly el: HTMLElement | null;
  private readonly rooms: PlaceRoom[];
  private readonly who: NonNullable<TwinPeople['who']>;
  private timer: ReturnType<typeof setInterval> | undefined;
  /** `shown`: is the people layer on? Nothing ticks while it is not. */
  constructor(private readonly sim: SimulatedStates, twin: Twin, private readonly shown: () => boolean, before?: SimPeople | null) {
    const p = people(twin), names = Array.isArray(twin.rooms) ? twin.rooms as { key: string; floor: string; label?: string }[] : [];
    this.walkers = (p.radars ?? []).filter((r) => r.targets?.length).map((r) => new Walker(r, names.find((n) => n.key === r.room && n.floor === r.floor)?.label || r.room));
    for (const w of this.walkers) { const b = before?.walkers.find((x) => x.id === w.id); if (b && w.way) w.walks = b.walks; }
    this.rooms = p.rooms ?? [];
    this.who = p.who ?? [];
    for (const r of p.radars ?? []) for (const z of r.zones ?? []) if (z.entity) this.sim.set(z.entity, z.entity.startsWith('sensor.') ? 0 : 'off');
    this.who.forEach((w) => { if (!this.sim.state(w.where)) this.sim.set(w.where, this.rooms[0]?.name ?? 'unknown'); if (w.entity) this.sim.set(w.entity, 'home', { friendly_name: nice(w.entity) }); });
    this.say();
    this.el = this.walkers.length || this.who.length ? this.section() : null;
  }

  private section(): HTMLElement {
    const list = h('div', { class: 'render-list' });
    for (const w of this.walkers) {
      const b = h('input', { type: 'checkbox', 'data-sim': `walks:${w.id}` }) as HTMLInputElement;
      b.checked = w.walks;
      b.disabled = !w.way;
      b.onchange = () => { w.walks = b.checked; this.say(); this.start(); };
      list.append(h('label', { class: 'r' }, b, ' ', t('Somebody walks in {room}', { room: w.label })));
    }
    for (const w of this.who) {
      const pick = h('select', { 'data-sim': `where:${w.where}` }, h('option', { value: 'unknown' }, t('Not known')), ...this.rooms.map((r) => h('option', { value: r.name }, r.name))) as HTMLSelectElement;
      pick.value = String(this.sim.state(w.where)?.state ?? 'unknown');
      pick.onchange = () => { this.sim.set(w.where, pick.value); };
      list.append(h('label', { class: 'r' }, `${nice(w.entity ?? w.where)}: `, pick));
    }
    return h('section', { class: 'render-sec render-people' }, h('h5', {}, t('People|layer')), list);
  }

  /** What the made-up sensors say now. */
  private say(): void {
    const mm = { unit_of_measurement: 'mm', device_class: 'distance' };
    for (const w of this.walkers) {
      const at = w.at, [x, y] = at ? toRadar(w.radar.at, w.radar.facing, at) : [0, 0], cm = (v: number) => Math.round(v * 100) * 10 + 0;
      w.radar.targets!.forEach(([ex, ey], i) => { this.sim.set(ex, i ? 0 : cm(x), mm); this.sim.set(ey, i ? 0 : cm(y), mm); });
      for (const z of w.radar.zones ?? []) {
        if (!z.entity) continue;
        const [x1, y1, x2, y2] = z.rect, inside = !!at && x >= Math.min(x1, x2) && x <= Math.max(x1, x2) && y >= Math.min(y1, y2) && y <= Math.max(y1, y2);
        this.sim.set(z.entity, z.entity.startsWith('sensor.') ? Number(inside) : inside ? 'on' : 'off');
      }
    }
  }

  get ticking(): boolean { return this.timer !== undefined; }
  /** Walk on, while somebody walks and the layer is shown; otherwise nothing ticks. */
  start(): void {
    if (!this.shown() || !this.walkers.some((w) => w.walks)) return this.stop();
    this.timer ??= setInterval(() => { for (const w of this.walkers) w.step(STEP_MS / 1000); this.say(); }, STEP_MS);
  }
  stop(): void { clearInterval(this.timer); this.timer = undefined; }
}

const nice = (entity: string) => entity.slice(entity.indexOf('.') + 1).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

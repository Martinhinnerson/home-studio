// Live's colour, warmth, effect and scenes (#965): what the box a tap opens has besides on, off and brightness. It only
// offers and asks: everything goes through LiveSession.perform (control on, dry run, the one path to Home Assistant), and
// control.ts decides. Nothing goes out while something is dragged, only when it is let go.

import { hueToRgb, type Rgb } from '../core/light-colour.ts';
import { slug } from '../core/element-ids.ts';
import { CONTROL_SERVICES } from '../ha/client.ts';
import { lightOffers, type LightOffers } from '../ha/light-control.ts';
import type { RoomScene } from '../ha/scenes.ts';
import { actionAllowed, type Action, type ActionResult, type ActionSpec, type EntityState } from '../viewer/contract.ts';
import { mayFlash } from '../viewer/lamp-light.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';

/** A hue (0 to 360) and a saturation (0 to 1) as the three whole numbers Home Assistant takes. */
export const rgbOf = (hue: number, sat: number): Rgb => hueToRgb(hue, Math.min(1, Math.max(0, sat))).map((v) => Math.round(v * 255)) as Rgb;
/** The hue and saturation of a colour. */
export function hueSat([r, g, b]: readonly number[]): { hue: number; sat: number } {
  const max = Math.max(r!, g!, b!), d = max - Math.min(r!, g!, b!);
  if (!(d > 0)) return { hue: 0, sat: 0 };
  const x = max === r ? (g! - b!) / d : max === g ? 2 + (b! - r!) / d : 4 + (r! - g!) / d;
  return { hue: (x * 60 + 360) % 360, sat: d / max };
}

/** The scenes whose first run was confirmed in this page, by instance. */
const asked = new Set<string>();

export interface LampExtrasHost {
  house: string;
  /** the instance's address now */
  instance(): string;
  scenes(house: string): Promise<RoomScene[]>;
  /** what this Home Assistant connection can send (an older integration knows neither) */
  can(): Promise<{ colour: boolean; scenes: boolean }>;
  perform(a: Action): Promise<ActionResult>;
  dry(): boolean;
  redraw(): void;
}

export class LampExtras {
  can = { colour: false, scenes: false };
  scenes: RoomScene[] | null = null;
  private failed = false;
  private closed = false;
  private box: { sig: string; el: HTMLElement; update(s: EntityState | undefined): void } | null = null;
  private asking: string | null = null;           // the scene whose question is shown
  private held = false;
  private missed = false;
  private cap: ReturnType<typeof setTimeout> | null = null;
  private readonly letGo = () => { if (this.held) setTimeout(() => this.free(), 0); };   // after the control's own 'change'

  constructor(private o: LampExtrasHost, private pop: HTMLElement) {
    void o.can().then((c) => { if (!this.closed) { this.can = c; o.redraw(); } }, () => { /* neither, then */ });
    // a box drawn anew under a finger would drop what it holds: states that come meanwhile wait until it is let go
    pop.addEventListener('pointerdown', (e) => {
      const el = e.target as Element, select = !!el.closest('select');
      if (!select && !el.closest('input[type=range], .lamp-ring')) return;
      this.held = true;
      if (select) this.cap = setTimeout(() => this.free(), 10_000);        // a list left open is not known
    });
    pop.addEventListener('change', this.letGo);
    pop.addEventListener('focusout', this.letGo);
    window.addEventListener('pointerup', this.up);
    window.addEventListener('pointercancel', this.letGo);
  }
  private readonly up = (e: Event) => { if (!(e.target instanceof Element && e.target.closest('select'))) this.letGo(); };
  private free(): void {
    if (this.cap) clearTimeout(this.cap);
    this.cap = null; this.held = false;
    if (this.missed && !this.closed) { this.missed = false; this.o.redraw(); }
  }
  /** Must the box stay as it is just now? It is drawn when it is let go. */
  holds(): boolean { if (this.held) this.missed = true; return this.held; }

  close(): void {
    this.closed = true;
    if (this.cap) clearTimeout(this.cap);
    window.removeEventListener('pointerup', this.up);
    window.removeEventListener('pointercancel', this.letGo);
  }

  /** What may be sent, of what control allows: no colour to an older integration, and the scenes that are known. */
  allowed(all: readonly ActionSpec[]): ActionSpec[] {
    if (!all.length) return [];
    const out = this.can.colour ? [...all] : all.map((s) => (s.data ? { ...s, data: s.data.filter((k) => k === 'brightness') } : s));
    if (this.can.scenes && this.scenes?.length) out.push(...Object.keys(CONTROL_SERVICES.scene!).map((service) => ({ domain: 'scene', service, entities: this.scenes!.map((s) => s.entity) })));
    return out;
  }

  /** The scenes of the element a tap chose are read again each time: areas and scenes change in Home Assistant. */
  opened(element: string | null): void {
    this.asking = null;
    if (!element?.startsWith('floor:')) return;
    this.o.scenes(this.o.house).then((s) => { this.scenes = s; this.failed = false; }, () => { this.failed = true; }).then(() => { if (!this.closed) this.o.redraw(); });
  }

  nameOf(entity: string): string | undefined { return this.scenes?.find((s) => s.entity === entity)?.name; }

  // ------------------------------------------------------------------------------------------ a lamp
  lamp(id: string, s: EntityState | undefined, allowed: readonly ActionSpec[]): Node[] {
    if (!this.can.colour || !actionAllowed(allowed, { domain: 'light', service: 'turn_on', data: { entity_id: id, rgb_color: [0, 0, 0] } })) return [];
    if (!s || s.state === 'unavailable' || s.state === 'unknown') return [];
    const o = lightOffers(s.attributes);
    if (!o.colour && !o.kelvin && !o.effects.length) return [];
    const sig = JSON.stringify([id, o]);
    if (this.box?.sig !== sig) this.box = { sig, ...this.lampBox(id, o) };
    this.box.update(s);
    return [this.box.el];
  }

  private lampBox(id: string, o: LightOffers): { el: HTMLElement; update(s: EntityState | undefined): void } {
    const send = (data: Record<string, unknown>) => void this.o.perform({ domain: 'light', service: 'turn_on', data: { entity_id: id, ...data } });
    const el = h('div', { class: 'lamp-look', 'data-live': 'lamp-look' }), updates: ((a: Record<string, unknown>) => void)[] = [];
    if (o.colour) {
      let hue = 0, sat = 1, before = { hue, sat }, moved = false;
      const dot = h('span', { class: 'lamp-ring-dot' }), shown = h('span', { class: 'lamp-ring-now' });
      const ring = h('div', { class: 'lamp-ring', role: 'slider', tabindex: '0', 'data-live': 'hue', 'aria-label': t('Colour'), 'aria-valuemin': '0', 'aria-valuemax': '359' }, dot, shown);
      const strength = h('input', { type: 'range', min: '0', max: '100', step: '1', 'data-live': 'saturation', 'aria-label': t('Colour strength') }) as HTMLInputElement;
      const draw = () => {
        const c = `rgb(${rgbOf(hue, sat).join(' ')})`;
        dot.style.transform = `rotate(${hue}deg)`;
        shown.style.background = c;
        ring.setAttribute('aria-valuenow', String(Math.round(hue) % 360));
        strength.style.setProperty('--c', `rgb(${rgbOf(hue, 1).join(' ')})`);
        if (Number(strength.value) !== Math.round(sat * 100)) strength.value = String(Math.round(sat * 100));
      };
      const at = (e: PointerEvent) => {
        const b = ring.getBoundingClientRect();
        hue = (Math.atan2(e.clientX - b.x - b.width / 2, b.y + b.height / 2 - e.clientY) * 180 / Math.PI + 360) % 360;
        if (sat < 0.05) sat = 1;                         // from white, a hue alone would show nothing
        draw();
      };
      const go = () => send({ rgb_color: rgbOf(hue, sat) });
      let drag: number | null = null;
      ring.onpointerdown = (e: PointerEvent) => { if (e.button || drag !== null) return; drag = e.pointerId; before = { hue, sat }; ring.setPointerCapture(e.pointerId); at(e); };
      ring.onpointermove = (e: PointerEvent) => { if (e.pointerId === drag) at(e); };
      ring.onpointerup = (e: PointerEvent) => { if (e.pointerId === drag) { drag = null; at(e); go(); } };
      ring.onpointercancel = (e: PointerEvent) => { if (e.pointerId === drag) { drag = null; ({ hue, sat } = before); draw(); } };
      ring.onkeydown = (e: KeyboardEvent) => {
        const by = ({ ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, PageUp: 30, PageDown: -30 } as Record<string, number>)[e.key];
        if (!by) return;
        e.preventDefault(); e.stopPropagation();
        if (sat < 0.05) sat = 1;
        hue = (hue + by + 360) % 360; moved = true; draw();
      };
      ring.onkeyup = () => { if (moved) { moved = false; go(); } };       // a key held down is a drag: once, when let go
      ring.onblur = () => { moved = false; };
      strength.oninput = () => { sat = Number(strength.value) / 100; draw(); };
      strength.onchange = () => { sat = Number(strength.value) / 100; draw(); go(); };
      el.append(h('div', { class: 'row lamp-colour' }, ring, h('label', {}, h('span', {}, t('Colour strength')), strength)));
      updates.push((a) => {
        if (moved || drag !== null) return;
        const hs = a.hs_color, rgb = a.rgb_color;
        if (Array.isArray(hs) && hs.length === 2) { hue = Number(hs[0]) || 0; sat = (Number(hs[1]) || 0) / 100; }
        else if (Array.isArray(rgb) && rgb.length === 3) ({ hue, sat } = hueSat(rgb.map(Number)));
        draw();
      });
    }
    if (o.kelvin) {
      const [lo, hi] = o.kelvin, value = h('span', { class: 'muted' });
      const r = h('input', { type: 'range', class: 'lamp-warmth', min: String(lo), max: String(hi), step: '50', 'data-live': 'kelvin', 'aria-label': t('Warm to cold') }) as HTMLInputElement;
      const say = () => { value.textContent = `${r.value} K`; r.setAttribute('aria-valuetext', `${r.value} K`); };
      r.oninput = say;
      r.onchange = () => { say(); send({ color_temp_kelvin: Number(r.value) }); };
      el.append(h('label', { class: 'row' }, h('span', {}, t('Warm to cold')), r, value));
      updates.push((a) => { r.value = String(a.color_mode === 'color_temp' && Number(a.color_temp_kelvin) || Math.round((lo + hi) / 2)); say(); });
    }
    if (o.effects.length) {
      const list = h('select', { 'data-live': 'effect', 'aria-label': t('Effect') }, ...o.effects.map((e) => new Option(e, e))) as HTMLSelectElement;
      const start = h('button', { type: 'button', 'data-live': 'effect-start' }, t('Start|effect')) as HTMLButtonElement;
      const warn = h('div', { class: 'lamp-warn', 'data-live': 'effect-warning', role: 'alert', hidden: '' });
      const quiet = () => { warn.hidden = true; warn.replaceChildren(); };
      let chosen = false;
      list.onchange = () => { chosen = true; quiet(); };
      start.onclick = () => {
        const effect = list.value;
        if (!mayFlash(effect) || this.o.dry()) { quiet(); chosen = false; return send({ effect }); }
        const yes = h('button', { type: 'button', 'data-live': 'effect-anyway' }, t('Start anyway')), no = h('button', { type: 'button', 'data-live': 'effect-cancel' }, t('Cancel'));
        yes.onclick = () => { quiet(); chosen = false; send({ effect }); };
        no.onclick = () => { quiet(); start.focus(); };
        warn.replaceChildren(h('p', {}, t('“{effect}” may flash. Flashing light can cause seizures in some people. Here it is drawn as a slow pulse; the real lamp flashes.', { effect })), h('div', { class: 'row' }, no, yes));
        warn.hidden = false;
        no.focus();
      };
      el.append(h('div', { class: 'row' }, h('span', {}, t('Effect')), list, start), warn);
      updates.push((a) => { if (!chosen && warn.hidden && typeof a.effect === 'string' && o.effects.includes(a.effect)) list.value = a.effect; });
    }
    const off = h('p', { class: 'muted' }, t('A colour, a white or an effect turns the lamp on.'));
    el.append(off);
    return { el, update: (s) => { off.hidden = s?.state === 'on'; for (const f of updates) f(s?.attributes ?? {}); } };
  }

  // ------------------------------------------------------------------------------------------ a room
  /** The scenes of a room a tap chose; [] for anything else. `outcome`: what the last run of one came to. */
  room(element: string | null, allowed: readonly ActionSpec[], observing: () => Node[], outcome: (entity: string) => Node | null): Node[] {
    if (!element?.startsWith('floor:') || !this.can.scenes) return [];
    const line = (text: string) => [h('p', { class: 'muted', 'data-live': 'scenes-none' }, text)];
    if (this.failed) return line(t('The scenes could not be read from Home Assistant.'));
    if (!this.scenes) return line(t('Reading the scenes…'));
    const mine = this.scenes.filter((s) => s.rooms.some((r) => `floor:${r.floor}:${slug(r.key)}` === element));
    if (!mine.length) return line(t('No scenes here. A scene shows when it is in the Home Assistant area this room is linked to.'));
    const out: Node[] = [h('h5', {}, t('Scenes'))];
    if (!allowed.length) return [...out, h('p', { 'data-live': 'scenes' }, mine.map((s) => s.name).join(', ')), ...observing()];
    out.push(h('p', { class: 'muted' }, t('A scene runs what is set in Home Assistant. That can also be locks, garage doors or alarms: Home Studio cannot see what is in it.')));
    for (const s of mine) {
      const act: Action = { domain: 'scene', service: 'turn_on', data: { entity_id: s.entity } };
      const key = `${this.o.instance()}\n${s.entity}`, run = h('button', { type: 'button', 'data-live': 'scene', 'data-scene': s.entity, title: s.entity }, s.name) as HTMLButtonElement;
      run.disabled = !actionAllowed(allowed, act);
      run.onclick = () => {
        if (asked.has(key) || this.o.dry()) { this.asking = null; void this.o.perform(act); return; }
        this.asking = s.entity; this.o.redraw();
        this.pop.querySelector<HTMLElement>('[data-live=scene-cancel]')?.focus();
      };
      const last = outcome(s.entity);
      out.push(h('div', { class: 'row' }, run, ...(last ? [last] : [])));
      if (this.asking !== s.entity) continue;
      const yes = h('button', { type: 'button', 'data-live': 'scene-run' }, t('Run|scene')), no = h('button', { type: 'button', 'data-live': 'scene-cancel' }, t('Cancel'));
      yes.onclick = () => { asked.add(key); this.asking = null; void this.o.perform(act); };
      no.onclick = () => { this.asking = null; this.o.redraw(); };
      out.push(h('div', { class: 'lamp-warn', role: 'alert', 'data-live': 'scene-ask' },
        h('p', {}, t('Run the scene “{name}” in Home Assistant? It does everything that is set in it, also with locks, garage doors or alarms. You are asked once for each scene.', { name: s.name })), h('div', { class: 'row' }, no, yes)));
    }
    return out;
  }

  /** What the enable dialog says about these. */
  dialogText(): Node[] {
    return [...(this.can.colour ? [h('p', {}, t('The box of a lamp can also change its colour, its warmth and its effect.'))] : []),
      ...(this.can.scenes ? [h('p', { 'data-live': 'scenes-text' }, t('The box of a room can run the scenes in its Home Assistant area. A scene can hold anything, also locks, garage doors and alarms. You are asked before each one runs the first time.'))] : [])];
  }
}

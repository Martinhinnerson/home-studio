// Asking a robot for something from Live (#958): what the box of a robot and of a room has, and the question before a
// machine starts. It only offers and asks. Everything goes through `send` (LiveSession: control on, robots on, dry run,
// the one path to Home Assistant; in the simulation the made-up robots), and control.ts decides again.
//
// Each start is asked about, every time: nothing remembers a yes. Pause and Stop go at once. The question goes away,
// with nothing sent, when the machine, the house, the rooms or the session change while it is shown.

import { slug } from '../core/element-ids.ts';
import { normalise } from '../core/capabilities.ts';
import { cleanRefusal, MAX_CLEAN_AREAS, robotAsks, robotCan, robotMoves, robotStops, type PlanRobot, type PlanRoom, type RobotAsk, type RobotFacts, type RobotPlan } from '../ha/robot-control.ts';
import type { EntityState } from '../viewer/contract.ts';
import { actionDetail } from '../viewer/dry-run.ts';
import type { RobotResult } from './ha-actions.ts';
import { h } from './panel.ts';
import { msg, t, tn } from './i18n.ts';

/** Where the box is: whose robots, their states, and what may be sent now. */
export interface RobotsHost {
  stage: HTMLElement;
  simulated: boolean;
  /** the robots and rooms of the house as it is open now */
  plan(): RobotPlan;
  state(entity: string): EntityState | undefined;
  /** what a question was asked under: another value and it is void */
  epoch(): string;
  /** 'off': control is not on. 'robots-off': it is, without robots. 'old': this integration cannot. 'stale': only Pause and Stop. */
  may(): 'yes' | 'off' | 'robots-off' | 'old' | 'stale' | 'history';
  /** may this robot, and these areas, be asked for by what the server says of the saved house? */
  bound(entity: string, area?: string): boolean;
  facts(): Promise<RobotFacts>;
  allow(): Promise<boolean>;
  /** why nothing can be pressed, with the way to switch control on */
  observing(why: string): Node[];
  dry(): boolean;
  send(a: RobotAsk): Promise<RobotResult>;
  redraw(): void;
}

msg('Standing still'); msg('Not known');
const DOES: Record<string, string> = { cleaning: 'Cleaning', mowing: 'Mowing', returning: 'On its way home', docked: 'In its dock', paused: 'Paused', idle: 'Standing still', error: 'Needs help', unknown: 'Not known' };
const kindOf = (entity: string) => (entity.startsWith('lawn_mower.') ? 'mower' as const : 'vacuum' as const);

/** Rooms that share one Home Assistant area are cleaned together: one choice. */
interface Choice { area: string; names: string; rooms: PlanRoom[] }

export class RobotControls {
  private facts: RobotFacts | null = null;
  private failed = false;
  private reading = false;
  private picked = new Set<string>();
  private chosen: string | null = null;            // which vacuum, when there are several
  private target: string | null = null;
  private results = new Map<string, (RobotResult & { what: string }) | 'pending'>();
  private question: { dialog: HTMLDialogElement; sign: string; entity: string; areas: string[] } | null = null;
  /** Said once in the box: the question went away by itself. */
  private notice: string | null = null;
  private closed = false;

  constructor(private o: RobotsHost) {}

  close(): void { this.closed = true; this.question?.dialog.remove(); this.question = null; }

  /** A tap opened the box of this thing: what is known of rooms is read again, and nothing is picked but this room. */
  opened(entity: string | null, element: string | null): void {
    this.notice = null; this.chosen = null; this.more = null;
    for (const [id, x] of this.results) if (x !== 'pending') this.results.delete(id);
    this.target = entity ?? element;
    const plan = this.o.plan(), room = this.roomOf(element, plan);
    this.picked = new Set(room?.area ? [room.area] : []);
    this.facts = null; this.failed = false;
    if (!plan.robots.some((r) => (room ? kindOf(r.entity) === 'vacuum' : r.entity === entity))) return;
    this.reading = true;
    const mine = this.target;
    this.o.facts().then((f) => { if (mine === this.target) this.facts = f; }, () => { if (mine === this.target) this.failed = true; })
      .then(() => { if (mine !== this.target || this.closed) return; this.reading = false; this.o.redraw(); });
  }

  private roomOf(element: string | null, plan: RobotPlan): PlanRoom | undefined {
    return element?.startsWith('floor:') ? plan.rooms.find((r) => `floor:${r.floor}:${slug(r.key)}` === element) : undefined;
  }
  isRobot(entity: string | null): boolean { return !!entity && this.o.plan().robots.some((r) => r.entity === entity); }
  name(r: PlanRobot): string { return String(this.o.state(r.entity)?.attributes?.friendly_name ?? r.name ?? t(kindOf(r.entity) === 'mower' ? 'Robot mower' : 'Robot vacuum')); }

  /** Something changed: a question that no longer fits what it was asked about goes, and nothing is sent. */
  check(): void {
    const q = this.question;
    if (!q || (q.dialog.isConnected && q.sign === this.sign(q.entity, q.areas))) return;
    this.question = null;
    q.dialog.remove();
    this.notice = t('Something changed while you were asked, so nothing was sent.');
    if (!this.closed) this.o.redraw();
  }
  private sign(entity: string, areas: string[]): string {
    const s = this.o.state(entity), p = this.o.plan();
    return JSON.stringify([this.o.epoch(), this.o.may(), this.o.dry(), s?.state, s?.attributes?.supported_features, p.robots.find((r) => r.entity === entity) ?? null, p.rooms.filter((r) => r.area && areas.includes(r.area)), areas.map((a) => this.o.bound(entity, a)), this.o.bound(entity)]);
  }

  // ------------------------------------------------------------------------------------------ the boxes
  /** What the box of a robot has; [] for anything else. */
  robot(entity: string | null): Node[] {
    const r = this.o.plan().robots.find((x) => x.entity === entity);
    if (!r) return [];
    const s = this.o.state(r.entity), kind = kindOf(r.entity);
    const out: Node[] = [h('p', { class: 'state', 'data-robot': 'does' }, t(DOES[normalise(kind, s).visual] ?? 'Not known'))];
    const no = this.blocked(r);
    if (no) return [...out, ...no];
    const can = (service: string) => robotCan(service, r.entity, s), docked = s?.state === 'docked', busy = this.results.get(r.entity) === 'pending';
    const reach = !!s && s.state !== 'unavailable', starts = this.o.may() === 'yes';
    const row = h('div', { class: 'row robot-row' });
    const put = (service: string, label: string) => {
      const b = this.press(r, service, label);
      b.disabled = busy;
      row.append(b);
    };
    const start = kind === 'mower' ? 'start_mowing' : 'start', home = kind === 'mower' ? 'dock' : 'return_to_base', works = robotMoves(s, Date.now()) && s!.state !== 'returning';
    row.append(...this.stops(r));
    if (starts && reach && can(start) && !works) put(start, s.state === 'paused' ? t('Continue|robot') : kind === 'mower' ? t('Mow') : t('Clean everything'));
    if (starts && reach && can(home) && !docked && s.state !== 'returning') put(home, t('Go home'));
    out.push(row);
    if (!starts) out.push(this.muted('stale', t('Nothing has been heard from Home Assistant lately, so no machine is started. Pause and Stop still go out.')));
    else if (!reach) out.push(this.muted('unreachable', t('Home Assistant cannot reach the machine now, so it is not started. Pause and Stop go out, but may not arrive: look at the machine.')));
    if (kind === 'vacuum' && starts && reach) out.push(...this.rooms(r, null));
    return [...out, ...this.after(r)];
  }

  private press(r: PlanRobot, service: string, label: string): HTMLButtonElement {
    const b = h('button', { type: 'button', 'data-robot': service }, label) as HTMLButtonElement;
    b.onclick = () => this.ask(r, { domain: r.entity.split('.')[0]!, service, data: { entity_id: r.entity } }, []);
    return b;
  }
  /** Pause and Stop: there whatever is known, also while a request is out, unless the machine cannot, or says now that it
   *  stands in its dock. */
  private stops(r: PlanRobot): HTMLButtonElement[] {
    const s = this.o.state(r.entity), can = (service: string) => robotCan(service, r.entity, s) !== false;
    if (s?.state === 'docked' && this.o.may() === 'yes') return [];
    return [...(can('pause') ? [this.press(r, 'pause', t('Pause|button'))] : []), ...(kindOf(r.entity) === 'vacuum' && can('stop') ? [this.press(r, 'stop', t('Stop'))] : [])];
  }

  /** What the box of a room has for the vacuums of the house; [] for anything but a room, or a house without one. */
  room(element: string | null): Node[] {
    const plan = this.o.plan(), room = this.roomOf(element, plan), vacuums = plan.robots.filter((r) => kindOf(r.entity) === 'vacuum');
    if (!room || !vacuums.length || this.o.may() === 'history') return [];
    // the one that was chosen, one that can be sent here, one on this floor, the first
    const r = vacuums.find((v) => v.entity === this.chosen) ?? vacuums.find((v) => room.area && !this.why(v, [room.area]) && v.floor === room.floor) ?? vacuums.find((v) => room.area && !this.why(v, [room.area]))
      ?? vacuums.find((v) => v.floor === room.floor) ?? vacuums[0]!;
    const out: Node[] = [h('h5', {}, t('Robot vacuum'))];
    const no = this.blocked(r);
    if (no) return [...out, ...no];
    if (vacuums.length > 1) {
      const list = h('select', { 'data-robot': 'which', 'aria-label': t('Which vacuum') }, ...vacuums.map((v) => new Option(this.name(v), v.entity, false, v === r))) as HTMLSelectElement;
      list.onchange = () => { this.chosen = list.value; this.o.redraw(); };
      out.push(h('label', { class: 'row' }, h('span', {}, t('Which vacuum')), list));
    } else out.push(h('p', { class: 'muted', 'data-robot': 'does' }, `${this.name(r)}: ${t(DOES[normalise('vacuum', this.o.state(r.entity)).visual] ?? 'Not known')}`));
    const stops = this.stops(r);                                       // one tap from where it was started
    if (stops.length) out.push(h('div', { class: 'row robot-row' }, ...stops));
    if (this.o.may() !== 'yes') out.push(this.muted('stale', t('Nothing has been heard from Home Assistant lately, so no machine is started. Pause and Stop still go out.')));
    else out.push(...this.rooms(r, room));
    return [...out, ...this.after(r)];
  }

  private muted(id: string, text: string): HTMLElement { return h('p', { class: 'muted', 'data-robot': id }, text); }

  /** Nothing can be pressed: why, and the way on. null: it can. */
  private blocked(r: PlanRobot): Node[] | null {
    switch (this.o.may()) {
      case 'history': return [this.muted('blocked', t('Recorded history: nothing can be pressed.'))];
      case 'off': return this.o.observing(t('Control is off, so no robot is asked for anything.'));
      case 'old': return [this.muted('blocked', t('This version of the Home Studio integration cannot start robots. Start them in Home Assistant, or update the integration.'))];
      case 'robots-off': {
        const on = h('button', { type: 'button', 'data-robot': 'allow' }, t('Switch on robots')) as HTMLButtonElement;
        on.onclick = () => { on.disabled = true; void this.o.allow().then(() => this.o.redraw()); };
        return [this.muted('robots-off', t('Robots are not switched on. With them on you can send vacuums and mowers from here, and you are asked each time before a machine starts. It lasts as long as control is on.')), h('div', { class: 'row' }, on)];
      }
      default: return this.o.bound(r.entity) ? null : [this.muted('blocked', t('This robot is not in the saved house file, so it cannot be asked from here. Save the house first.'))];
    }
  }

  /** Why this vacuum is not sent to these areas, in words; null: it can be. */
  private why(r: PlanRobot, areas: string[]): string | null {
    const s = this.o.state(r.entity);
    if (!s || s.state === 'unavailable') return t('Home Assistant cannot reach {name} now, so it is not started.', { name: this.name(r) });
    if (this.facts && !this.facts.cleanArea) return t('This Home Assistant cannot send a vacuum to chosen rooms. That came with version 2026.3.');
    if (!robotCan('clean_area', r.entity, s)) return t('{name} cannot be sent to chosen rooms from Home Assistant.', { name: this.name(r) });
    if (this.failed) return t('Which rooms the vacuum can be sent to could not be read from Home Assistant.');
    if (!this.facts) return t('Reading what the vacuum can do…');
    if (!areas.every((a) => this.o.bound(r.entity, a))) return t('This room is not in the saved house file with its area. Save the house first.');
    if (cleanRefusal(r.entity, areas, this.facts)) return t('{name} does not know this room yet. Match its rooms to areas once: in Home Assistant, in the settings of the vacuum entity.', { name: this.name(r) });
    return null;
  }

  /** The rooms a vacuum can be sent to. `here`: the room whose box this is. */
  private rooms(r: PlanRobot, here: PlanRoom | null): Node[] {
    if (here && !here.area) return [this.muted('why', t('{room} has no Home Assistant area, so the vacuum cannot be told to go there. Choose one in the room\'s settings in the editor.', { room: here.name }))];
    const why = this.why(r, here?.area ? [here.area] : []);
    if (why) return [this.muted('why', why)];
    const all = this.choices(r);
    if (!all.length) return [this.muted('why', t('{name} cannot be sent to any room of this house: match its rooms to the areas in Home Assistant, in the settings of the vacuum entity.', { name: this.name(r) }))];
    const picked = all.filter((c) => this.picked.has(c.area));
    const go = h('button', { type: 'button', 'data-robot': 'clean' }) as HTMLButtonElement;
    const label = () => {
      const now = all.filter((c) => this.picked.has(c.area));
      go.textContent = now.length === 1 && here && now[0]!.area === here.area ? t('Clean this room') : now.length ? tn(now.length, 'Clean {n} room', 'Clean {n} rooms') : t('Clean the chosen rooms');
      go.disabled = !now.length || now.length > MAX_CLEAN_AREAS || this.results.get(r.entity) === 'pending';
    };
    go.onclick = () => {
      const now = all.filter((c) => this.picked.has(c.area));
      if (now.length) this.ask(r, { domain: 'vacuum', service: 'clean_area', data: { entity_id: r.entity, cleaning_area_id: now.map((c) => c.area) } }, now);
    };
    label();
    const others = here ? all.filter((c) => c.area !== here.area) : all;
    const list = h('div', { class: 'robot-rooms' }, ...others.map((c) => {
      const b = h('input', { type: 'checkbox', 'data-area': c.area }) as HTMLInputElement;
      b.checked = this.picked.has(c.area);
      b.onchange = () => { if (b.checked) this.picked.add(c.area); else this.picked.delete(c.area); label(); };
      return h('label', {}, b, ' ', c.names);
    }));
    const more = h('details', { 'data-robot': 'more' }, h('summary', {}, here ? t('More rooms') : t('Choose rooms')), list) as HTMLDetailsElement;
    more.open = this.more ?? picked.some((c) => c.area !== here?.area);
    more.ontoggle = () => { this.more = more.open; };
    return [...(others.length ? [more] : []), h('div', { class: 'row' }, go)];
  }
  private more: boolean | null = null;

  private choices(r: PlanRobot): Choice[] {
    const by = new Map<string, PlanRoom[]>();
    for (const q of this.o.plan().rooms) if (q.area && !this.why(r, [q.area])) by.set(q.area, [...(by.get(q.area) ?? []), q]);
    return [...by].map(([area, rooms]) => ({ area, rooms, names: rooms.map((q) => q.name).join(' + ') }));
  }

  /** What the last request came to. */
  private after(r: PlanRobot): Node[] {
    const x = this.results.get(r.entity), out: Node[] = [];
    if (x) out.push(h('p', { class: `render-outcome o-${x === 'pending' ? x : x.outcome}`, role: 'status', 'data-robot': 'outcome', 'data-outcome': x === 'pending' ? x : x.outcome }, x === 'pending' ? t('sending…') : this.said(x)));
    if (this.notice) out.push(h('p', { class: 'render-live-notice', role: 'status', 'data-robot': 'notice' }, this.notice));
    return out;
  }
  private said(x: RobotResult & { what: string }): string {
    if (x.outcome === 'dry-run') return t('Dry run, nothing sent. It would have been: {what}', { what: x.what });
    if (x.outcome === 'done') return this.o.simulated ? t('Simulated: the made-up robot does it, nothing was sent.') : t('Home Assistant has passed it on. What the machine does shows here when it says so.');
    if (x.outcome === 'timeout') return t('Home Assistant did not answer in time. The machine may have started: look at it before you try again. Nothing is sent again by itself.');
    if (x.code === 'error') return t('Home Assistant answered with an error. The machine may not have done it, or only a part: look at it before you try again. Nothing is sent again by itself.');
    if (x.code === 'refused') return t('The Home Studio integration refused it, so nothing was sent. A robot or a room that is only in the draft counts once the house is published.');
    return this.o.simulated ? t('There is no free ground for it to drive on.') : t('Not sent: something about the machine, the house or the connection has changed. Look, and try again.');
  }

  // ------------------------------------------------------------------------------------------ asking and sending
  private ask(r: PlanRobot, a: RobotAsk, where: Choice[]): void {
    this.notice = null;
    if (!robotAsks(a.service, this.o.state(r.entity), Date.now())) { void this.go(r, a); return; }
    this.o.stage.querySelector('dialog.render-dialog')?.remove();
    const name = this.name(r), s = this.o.state(r.entity), areas = where.map((c) => c.area);
    const what = a.service === 'clean_area' ? t('{name} drives to these rooms and cleans them:', { name })
      : a.service === 'dock' || a.service === 'return_to_base' ? t('{name} drives home to its dock.', { name })
      : s?.state === 'paused' ? t('{name} goes on with what it was doing.', { name })
      : a.service === 'start_mowing' ? t('{name} starts to mow the whole of its lawn.', { name }) : t('{name} starts to clean everything it can reach.', { name });
    const place = r.floor === 'site' || kindOf(r.entity) === 'mower' ? t('Outdoors') : r.where ?? '';
    const yes = h('button', { type: 'submit', class: 'primary', 'data-robot': 'yes' }, a.service === 'clean_area' ? t('Start cleaning') : a.service === 'start_mowing' ? t('Start mowing') : a.service === 'start' ? t('Start|machine') : t('Go home')) as HTMLButtonElement;
    const no = h('button', { type: 'button', 'data-robot': 'no' }, t('Cancel')) as HTMLButtonElement;
    const form = h('form', { method: 'dialog' }, h('h3', {}, t('Start {name}?', { name })), h('p', { 'data-robot': 'what' }, what),
      ...(where.length ? [h('ul', { 'data-robot': 'where' }, ...where.map((c) => h('li', {}, c.names)))] : place ? [h('p', { class: 'muted', 'data-robot': 'where' }, place)] : []),
      h('p', {}, h('strong', {}, this.o.simulated ? t('Simulated: only the made-up robot moves. Nothing is sent.') : this.o.dry() ? t('Dry run: nothing is sent, and no machine moves.') : t('A machine will start moving, also if nobody is at home.'))),
      h('div', { class: 'row' }, no, yes));
    const dialog = h('dialog', { class: 'render-dialog', 'data-robot': 'ask', 'aria-label': t('Start {name}?', { name }) }, form) as HTMLDialogElement;
    const q = this.question = { dialog, sign: this.sign(r.entity, areas), entity: r.entity, areas };
    const done = () => { if (this.question === q) this.question = null; dialog.remove(); };
    no.onclick = () => dialog.close();
    dialog.onclose = done;                                             // Cancel, Escape: nothing is sent
    form.onsubmit = (e) => {
      e.preventDefault();
      this.check();                                                    // exactly what was asked about, or nothing
      if (this.question !== q) return;
      done();
      void this.go(r, { ...a, confirmed: true });
    };
    this.o.stage.append(dialog);
    dialog.showModal();
    no.focus();
  }

  private async go(r: PlanRobot, a: RobotAsk): Promise<void> {
    this.results.set(r.entity, 'pending');
    const what = `${a.domain}.${a.service} ${a.data.entity_id}${a.data.cleaning_area_id ? `, ${actionDetail(a.data as unknown as Record<string, unknown>)}` : ''}`;
    this.o.redraw();
    const x = await this.o.send(a);
    if (this.closed) return;
    this.results.set(r.entity, { ...x, what });
    this.o.redraw();
  }
}

/** A box is drawn anew when a state comes: the keyboard stays on the same control of a robot's. */
export function refocus(box: HTMLElement, before: Element | null): void {
  const key = before?.getAttribute('data-area') ? 'data-area' : 'data-robot', v = before?.getAttribute(key);
  if (v && !box.contains(document.activeElement) && !document.querySelector('dialog[open]')) box.querySelector<HTMLElement>(`[${key}="${CSS.escape(v)}"]`)?.focus({ preventScroll: true });
}

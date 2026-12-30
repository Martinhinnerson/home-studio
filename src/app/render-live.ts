import type { ReadRequest } from '../core/response-services.ts';
import type { Places } from '../ha/places.ts';
import { ENTRY_COVERS } from '../core/capabilities.ts';
// Render · Live (#81) and its device controls (#82's UI). The draft in the shared viewer with Home
// Assistant's real states from the dev server's live stream (ha-live.ts): lamps, doors and windows,
// occupancy, temperatures, power, sun and weather. The page never sees the token: the stream and the
// control endpoints are the dev server's. Observe-only by default: a tap selects and opens the inspect
// popover. Control is a separate, explicit opt-in for this page's session (type the instance address);
// it turns off on leaving Live or Render, a house switch, a disconnect, another instance, playback or a
// reload, and nothing is ever queued or replayed (ha-actions.ts, src/ha/control.ts). Which state is shown
// is decided in live-state.ts; playback replays HA's recorded history read-only (viewer/history-source.ts).
// Inside Home Assistant's panel (#658) there is no dev server: the panel's watch, hass.callService (admins only), its
// history, logbook and config do the same (panelBackend, ha-panel-live.ts), with the same rules.

import { DRY_RUN_KEY, dryRunState, type DryRunState } from '../viewer/dry-run.ts';
import { readStored } from '../viewer/stored.ts';
import type { Action, ActionAdapter, ActionResult, CameraPictures, EntityState, HouseViewer, StateEvent } from '../viewer/contract.ts';
import { actionAllowed } from '../viewer/contract.ts';
import { CONTROL_SERVICES } from '../ha/client.ts';
import { isSimId } from '../core/sim-ids.ts';
import { simName } from './sim-things.ts';
import { createHaLive, type HaLive } from './ha-live.ts';
import { createHaActions, type HaActions } from './ha-actions.ts';
import { initialState, mayControl, mayEnable, reduce, type LiveEvent, type LiveState, type Link } from './live-state.ts';
import type { StatusView } from './render-state.ts';
import { HistoryStateSource, playbackActions } from '../viewer/history-source.ts';
import { Playback, type History } from '../core/playback.ts';
import { slug } from '../core/element-ids.ts';
import { h } from './panel.ts';
import { lang, t } from './i18n.ts';
import { WhyBox, type WhyRead } from './why-ui.ts';
import { inPanel, onPush, request } from '../ha/panel-channel.ts';
import { LampExtras } from './render-live-lamp.ts';
import { refocus, RobotControls } from './render-live-robot.ts';
import { robotStops, type RobotAsk, type RobotFacts, type RobotPlan } from '../ha/robot-control.ts';
import type { RobotResult } from './ha-actions.ts';
import type { RoomScene } from '../ha/scenes.ts';
import { actionDetail } from '../viewer/dry-run.ts';
import { createPanelActions, createPanelLive, panelAdmin, panelRobotFacts, panelFeatures, panelHistory, panelInstance, panelPlaces, panelScenes } from './ha-panel-live.ts';
import { devServerPictures } from './camera-pictures.ts';
import { hassPictures } from '../viewer/camera-picture.ts';

/** The house name the dev server knows the open draft by (its example or house folder), else the file name. */
export function houseKey(label: string | undefined, name: string | undefined): string {
  if (label?.startsWith('example: ')) return label.slice('example: '.length);
  return name || 'draft';
}

export interface LiveLamp { entity: string; label: string }
export type Outcome = ActionResult | 'pending';

const HISTORY_HOURS = 24;
const HISTORY_CHUNK = 24;                      // the server's limit of entities per read

export interface LiveHost {
  /** entities a replay should have too (the home's energy sensors, #960) */
  also?(): string[];
  /** something the status element shows changed */
  changed(): void;
  /** the states the viewer should show changed (live or playback) */
  sourceChanged(): void;
  /** the dev server is now connected to another instance */
  instanceChanged(url: string): void;
  /** the sun at an instant, at the house's place (history carries none of its attributes) */
  sunAt(ms: number): EntityState;
  /** the stage overlays go into (popover, dialog) */
  stage: HTMLElement;
  /** the lamps the draft binds (from its twin), for the enable dialog */
  lamps(): LiveLamp[];
  /** the entities of the draft's TVs, speakers and other devices (#836): what may also be switched */
  others?(): string[];
  /** the window coverings' cover entities (#479): what may also be moved */
  covers(): string[];
  /** the vacuums and mowers of the house as it is open, and its rooms (#958) */
  robots?(): RobotPlan;
  /** the solar panels against a clear sky at an instant (#962); '' when there is nothing to say */
  solarAt?(states: Readonly<Record<string, EntityState | undefined>>, ms: number): string;
  /** control turned on or off: the host passes `adapter` to the viewer (or null) */
  controlChanged(on: boolean): void;
}

/** Where Live's states, control, history and instance come from: the dev server's endpoints, or Home Assistant's
 *  panel (#658). */
export interface LiveBackend {
  states: HaLive;
  actions: HaActions;
  /** the instance's address, name and time zone now (null: not known) */
  instance(): Promise<{ url: string; name: string | null; timeZone: string | null } | null>;
  /** {entity: [{state, at}]} of a few entities over a period; throws a message when it cannot be read */
  history(ids: string[], start: string, end: string): Promise<History>;
  /** the same with the places of device trackers (#950) */
  places(ids: string[], start: string, end: string): Promise<Places>;
  /** stills of a house's cameras, one at a time and only when asked (#969) */
  pictures(house: string): CameraPictures;
  /** reads "Why did this change?" for a house; null: not for this user (inside Home Assistant: administrators) */
  why(house: string): Promise<WhyRead | null>;
  /** can it send on and off to switches, fans, players and helpers (#836)? */
  switching(): Promise<boolean>;
  /** may it send a lamp's colour, warmth and effect, and run scenes (#965)? */
  extras(): Promise<{ colour: boolean; scenes: boolean }>;
  /** the scenes in the areas of the house's rooms (#965) */
  scenes(house: string): Promise<RoomScene[]>;
  /** may it ask robots for something at all (#958)? */
  robots(): Promise<boolean>;
  /** can vacuums be sent to rooms, and to which areas */
  robotFacts(): Promise<RobotFacts>;
}

/** The dev server's /api/ha/live, /control, /history and /instance. */
export function devServerBackend(): LiveBackend {
  return {
    states: createHaLive(), actions: createHaActions(), switching: async () => true, extras: async () => ({ colour: true, scenes: true }), pictures: (house) => devServerPictures(house),
    robots: async () => true,
    async robotFacts() {
      const r = await fetch('/api/ha/robots', { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      return await r.json();
    },
    why: async (house) => async (entity, at, signal) => {
      const r = await fetch(`/api/ha/why?${new URLSearchParams({ house, entity, at: new Date(at).toISOString() })}`, { cache: 'no-store', signal });
      const d: any = await r.json();
      if (!r.ok) throw new Error(String(d.error ?? r.status));
      return d;
    },
    async scenes(house) {
      const r = await fetch(`/api/ha/scenes?${new URLSearchParams({ house })}`, { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      return (await r.json()).scenes;
    },
    async instance() {
      try {
        const r = await fetch('/api/ha/instance', { cache: 'no-store' });
        const d: any = r.ok ? await r.json() : null;
        return typeof d?.url === 'string' ? { url: d.url, name: typeof d.name === 'string' && d.name ? d.name : null, timeZone: typeof d.timeZone === 'string' && d.timeZone ? d.timeZone : null } : null;
      } catch { return null; }
    },
    async history(ids, start, end) {
      const r = await fetch(`/api/ha/history?${new URLSearchParams({ entities: ids.join(','), start, end })}`, { cache: 'no-store' });
      const d: any = await r.json();
      if (!r.ok) throw new Error(String(d.error ?? r.status));
      return d.history;
    },
    async places(ids, start, end) {
      const r = await fetch(`/api/ha/history?${new URLSearchParams({ entities: ids.join(','), start, end, places: '1' })}`, { cache: 'no-store' });
      const d: any = await r.json();
      if (!r.ok) throw new Error(String(d.error ?? r.status));
      return d.history;
    },
  };
}

/** Home Assistant's panel (#658): its watch of the house's states, hass.callService for control (admins only), its
 *  history and config. `raw`: the house as it is open, whose bindings say what may be controlled. */
export function panelBackend(raw: () => unknown): LiveBackend {
  const has = panelFeatures(request), states = createPanelLive({ request, onPush, reads: () => has('reads') });
  return {
    states, actions: createPanelActions({ request, states, raw, instance: location.origin }),
    why: async () => (await panelAdmin(request) ? async (entity, at) => (await import('./ha-panel-why.ts')).panelWhy(request, raw(), entity, at) : null),
    pictures: () => hassPictures(() => ({ states: states.snapshot() })),
    // the panel's own check of services (ha-home-studio) says when it takes these; an older one refuses them
    switching: () => has('switching'),
    extras: async () => ({ colour: await has('lamp-colour'), scenes: await has('scenes') }),
    scenes: () => panelScenes(request, raw()),
    robots: () => has('robots'),
    robotFacts: () => panelRobotFacts(request),
    instance: () => panelInstance(request, location.origin),
    history: (ids, start, end) => panelHistory(request, ids, start, end),
    places: (ids, start, end) => panelPlaces(request, ids, start, end),
  };
}

const outcomeText = (o: Outcome) => o === 'pending' ? t('sending…') : o === 'dry-run' ? t('dry run, nothing sent') : t(o);
const ago = (iso: string | undefined) => {
  if (!iso) return '';
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? iso : t.toLocaleTimeString(lang === 'sv' ? 'sv' : []);
};
const nice = (id: string) => simName(id) ?? id.replace(/^[a-z_]+\./, '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** One Live session: the stream for one house, the control adapter and their UI. close() ends both. */
export class LiveSession {
  readonly states: HaLive;
  readonly actions: HaActions;
  /** What the viewer gets while control is on: allowed only while the stream is live; shows each outcome. */
  readonly adapter: ActionAdapter;
  /** Observing, Controls enabled or Historical, the connection and its freshness (live-state.ts). */
  state: LiveState;
  /** the playback being shown, or null */
  history: HistoryStateSource | null = null;
  private timeZone = 'UTC';
  private instanceName: string | null = null;
  private loadingHistory = false;
  /** may switches, fans, players and helpers be sent (false until Home Assistant's panel says so) */
  private switching = false;
  private tick: ReturnType<typeof setInterval>;
  /** the outcomes shown, oldest first (tests read them) */
  readonly log: { entity: string; service: string; outcome: Outcome; detail?: string }[] = [];
  private extra: LampExtras;
  private robots: RobotControls;
  /** does this integration take them? null: not known yet */
  private robotsKnown: boolean | null = null;
  /** the side panel's content (status, control, outcome) */
  readonly panel: HTMLElement;
  closed = false;
  private pop: HTMLElement;
  private why: WhyBox;
  private whyRead: WhyRead | null = null;
  private popEntity: string | null = null;
  private popElement: string | null = null;
  private lastAt: string | null = null;
  private offs: (() => void)[] = [];
  private viewerOffs: (() => void)[] = [];
  private notice: string | null = null;
  private viewer: HouseViewer | null = null;
  private dryBox = h('input', { type: 'checkbox', 'data-live': 'dry-run' }) as HTMLInputElement;

  private backend: LiveBackend;

  /** What the robots on screen may be asked (#952); empty while their layer is off. */
  private reads: ReadRequest[] = [];

  constructor(readonly house: string, private entities: string[], instance: string, private host: LiveHost, backend?: LiveBackend, reads: ReadRequest[] = []) {
    this.reads = reads;
    this.state = reduce(initialState, { type: 'enter-live', instance });
    this.backend = backend ?? devServerBackend();
    this.states = this.backend.states;
    this.states.history = (ids, start, end) => this.backend.places(ids, start.toISOString(), end.toISOString());   // where the robots have been (#950)
    this.actions = this.backend.actions;
    const self = this;
    this.adapter = {
      get allowed() {
        const all = mayControl(self.state) && self.states.status === 'live' ? self.actions.allowed : [];
        return self.extra.allowed(self.switching ? all : all.filter((a) => a.domain === 'light' || a.domain === 'cover'));
      },
      perform: (a) => this.history ? playbackActions(null, this.history).perform(a) : this.perform(a),
    };
    this.panel = h('div', { class: 'render-live', 'data-live': 'panel' });
    this.pop = h('div', { class: 'render-inspect', 'data-live': 'inspect', role: 'dialog', 'aria-label': t('Inspect entity'), hidden: '' });
    host.stage.append(this.pop);
    this.extra = new LampExtras({
      house, instance: () => this.instance, scenes: (h_) => this.backend.scenes(h_), can: () => this.backend.extras(),
      perform: (a) => this.adapter.perform(a), dry: () => this.dry.on, redraw: () => { this.draw(); this.drawPop(); },
    }, this.pop);
    this.robots = new RobotControls({
      stage: host.stage, simulated: false, plan: () => this.plan, state: (id) => this.viewStates.snapshot()[id],
      epoch: () => `${this.state.epoch} ${this.actions.enabled}`, dry: () => this.dry.on,
      may: () => this.history ? 'history' : this.robotsKnown === false ? 'old' : !this.controlOn ? 'off' : !this.actions.robots.on ? 'robots-off' : this.states.status === 'stale' ? 'stale' : 'yes',
      bound: (id, area) => this.actions.robots.entities.includes(id) && (area === undefined || this.actions.robots.areas.includes(area)),
      facts: async () => { await this.actions.refresh(this.house); return this.backend.robotFacts(); },
      allow: () => this.actions.allowRobots(true), observing: (why) => this.observing(why),
      send: (a) => this.askRobot(a), redraw: () => { this.draw(); this.drawPop(); },
    });
    this.why = new WhyBox({                                    // "Why did this change?" (#284)
      read: (entity, at, signal) => this.whyRead!(entity, at, signal), moment: () => this.history?.position ?? Date.now(),
      known: (id) => id in this.viewStates.snapshot(), select: (id) => { this.inspect(id, null); this.why.focus(); },
      reachable: (ms) => { const e = this.history?.engine; return e ? ms >= e.start && ms <= e.end : ms > Date.now() - HISTORY_HOURS * 3600_000; },
      goTo: (ms) => void (async () => { if (!this.history) await this.openHistory(); this.history?.seek(ms); })(),
    });
    this.tick = setInterval(() => { this.robots.check(); this.drawSolar(); this.host.changed(); }, 1000);
    this.offs.push(this.states.subscribe((e) => this.onStates(e)));
    this.offs.push(this.actions.onChange(() => { if (!this.actions.enabled) this.dispatch({ type: 'disabled' }); this.sync(); }));
    this.dryBox.onchange = () => { this.viewer?.setDryRun?.(this.dryBox.checked); this.draw(); this.drawPop(); };
    this.states.setScope(house, entities, reads);
    void this.actions.refresh(house);
    void this.backend.why(house).then((read) => { this.whyRead = read; this.drawPop(); });
    void this.backend.robots().then((yes) => { this.robotsKnown = yes; this.draw(); this.drawPop(); });
    void this.backend.switching().then((yes) => { this.switching = yes; this.drawPop(); });
    this.draw();
  }

  /** The instance's address. */
  get instance(): string { return this.state.instance ?? ''; }
  /** The instance's time zone, once it is known. */
  get zone(): string { return this.timeZone; }
  /** What the viewer shows: the playback, else the live stream. */
  get viewStates(): HaLive | HistoryStateSource { return this.history ?? this.states; }

  /** A still for a camera's open box (#969): current states only, never in a playback. */
  async still(entity: string, signal: AbortSignal): Promise<Blob | null> {
    if (this.closed || this.history || this.states.status !== 'live') return null;
    return this.backend.pictures(this.house).still(entity, signal);
  }

  /** Moves the state machine; anything it takes away (control, the enable dialog) goes at once. */
  private dispatch(e: LiveEvent): void {
    const before = this.state;
    this.state = reduce(before, e);
    if (this.state.epoch !== before.epoch) this.host.stage.querySelector('dialog.render-dialog')?.remove();
    if (before.mode === 'controls' && this.state.mode !== 'controls' && this.actions.enabled) void this.actions.disable();
  }

  /** Tells the viewer, the panel, the popover and the status element what holds now. */
  private sync(): void {
    if (this.closed) return;
    this.host.controlChanged(this.controlOn);
    this.draw(); this.drawPop();
  }

  /** Control off and anything being enabled is void (the draft's house was replaced). */
  interrupt(why: string): void {
    if (this.controlOn) this.notice = why;
    this.dispatch({ type: 'interrupt' });
    this.sync();
  }

  /** After connecting or reconnecting: which instance is it, and does the server still know our session? */
  private async verify(): Promise<void> {
    await this.actions.refresh(this.house);
    const d = await this.backend.instance();
    if (this.closed || !d) return;
    this.instanceName = d.name;
    if (d.timeZone) this.timeZone = d.timeZone;
    if (d.url !== this.instance) {
      if (this.controlOn) this.notice = t('Control turned off: this is another Home Assistant instance.');
      this.history?.dispose(); this.history = null;
      if (this.state.mode === 'historical') { this.dispatch({ type: 'back-live' }); this.host.sourceChanged(); }
      this.dispatch({ type: 'instance', instance: d.url });
      this.host.instanceChanged(d.url);
    }
    this.sync();
  }

  /** The draft's bindings changed (an edit while Live is shown): follow the new set. */
  rescope(entities = this.entities, reads = this.reads): void {
    this.entities = entities; this.reads = reads;
    if (!this.closed) this.states.setScope(this.house, entities, reads);
  }

  /** A newly mounted viewer: listen to its taps. */
  attach(v: HouseViewer): void {
    for (const off of this.viewerOffs) off();
    this.viewer = v;
    this.viewerOffs = [
      v.on('dryrun', () => { this.draw(); this.drawPop(); }),
      // a tap the viewer itself stopped: shown like the ones stopped in perform()
      v.on('action', (e) => {
        if (e.result !== 'dry-run' || e.action.service === 'more-info') return;
        this.log.push({ entity: e.action.data.entity_id, service: e.action.service, outcome: 'dry-run', detail: actionDetail(e.action.data) });
        this.draw(); this.drawPop();
      }),
      // a problem's mark says what is wrong in the view itself (#395), a camera opens its own box (#969): no second box over it
      v.on('select', (e) => { if (e.problem || e.camera) this.closeInspect(); else if (e.entityId || e.elementId) this.inspect(e.entityId, e.elementId); }),
      v.on('request', (r) => { if (r.type === 'more-info') this.inspect(r.entityId, null); else if (r.type === 'element') this.inspect(null, r.elementId); }),
    ];
  }

  get controlOn(): boolean { return this.state.mode === 'controls' && this.actions.enabled; }

  /** Dry run (#407): the viewer's; without a viewer, what the address or this browser asks for. */
  get dry(): DryRunState {
    const v = this.viewer?.getDryRun?.();
    if (v) return v;
    let stored: string | null = null;
    try { stored = readStored(DRY_RUN_KEY); } catch { /* storage unavailable */ }
    return dryRunState(undefined, location.search, stored);
  }

  /** Ends control (if on) and the stream. Nothing is left queued: perform() answers from the server or not at all. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    const wasOn = this.actions.enabled;
    clearInterval(this.tick);
    this.state = reduce(this.state, { type: 'leave' });
    this.history?.dispose(); this.history = null;
    void this.actions.disable();
    for (const off of [...this.offs, ...this.viewerOffs]) off();
    this.offs = []; this.viewerOffs = [];
    this.states.close();
    if (wasOn) this.host.controlChanged(false);
    this.pop.remove(); this.why.clear(); this.extra.close(); this.robots.close();
    this.host.stage.querySelector('dialog.render-dialog')?.remove();
  }

  async disableControl(why?: string): Promise<void> {
    if (!this.actions.enabled) return;
    this.notice = why ?? null;
    await this.actions.disable();
    this.draw();
  }

  // --- states --------------------------------------------------------------------------------------
  private onStates(e: StateEvent): void {
    if (this.closed) return;
    const c = this.states.connection;
    if (Object.keys(e.changed).length) {
      this.lastAt = new Date().toISOString();
      this.dispatch({ type: 'data', at: Date.now() });
    }
    const link: Link = c === 'connected' || c === 'resynced' ? 'live' : c === 'disconnected' ? 'reconnecting' : c;
    const was = this.state.link;
    // a lost connection ends control: nothing waits for the reconnect
    if ((link === 'reconnecting' || link === 'auth-failed') && this.controlOn) {
      this.notice = link === 'auth-failed' ? t('Control turned off: Home Assistant refused the token.') : t('Control turned off: the connection was lost.');
    }
    this.dispatch({ type: 'link', link });
    if (link === 'live' && was !== 'live') void this.verify();
    if (this.popEntity && !this.history && (this.popEntity in e.changed || e.removed.includes(this.popEntity))) this.drawPop();
    else if (this.popElement && !this.popEntity && !this.pop.hidden && !this.history && this.plan.robots.some((r) => r.entity in e.changed)) this.drawPop();
    this.draw();
  }

  // --- playback ------------------------------------------------------------------------------------------
  /** Replay the last day of the followed entities. Control goes off as soon as it is asked for. */
  async openHistory(): Promise<void> {
    if (this.closed || this.loadingHistory || this.history) return;
    this.loadingHistory = true;
    this.notice = null;
    this.dispatch({ type: 'interrupt' });
    this.sync();
    const epoch = this.state.epoch;
    const ids = [...new Set([...Object.keys(this.states.snapshot()), ...this.host.also?.() ?? []])].sort();
    const end = Date.now(), start = end - HISTORY_HOURS * 3600_000;
    const history: Record<string, History[string]> = {};
    let failed = 0, why = '';
    for (let i = 0; i < ids.length; i += HISTORY_CHUNK) {
      try {
        Object.assign(history, await this.backend.history(ids.slice(i, i + HISTORY_CHUNK), new Date(start).toISOString(), new Date(end).toISOString()));
      } catch (e) { failed++; why = (e as Error).message; }
      if (this.closed) return;
    }
    this.loadingHistory = false;
    // the connection or instance changed while reading: what came back is not shown
    if (epoch !== this.state.epoch) { this.notice = t('History was not loaded: the connection changed. Try again.'); this.sync(); return; }
    if (!Object.keys(history).length) { this.notice = t('No history to show: {error}', { error: why || t('nothing is followed') }); this.sync(); return; }
    if (failed) this.notice = t('Part of the history could not be read; those entities show as unknown.');
    const source = new HistoryStateSource(new Playback(history, { start, end }), {
      live: this.states, timeZone: this.timeZone, derive: (at) => ({ 'sun.sun': this.host.sunAt(at) }),
    });
    source.seek(end);
    this.history = source;
    this.offs.push(source.subscribe(() => { this.drawPop(); this.drawSolar(); this.host.changed(); }));
    this.dispatch({ type: 'history' });
    this.host.sourceChanged();
    this.sync();
  }

  /** Back to the live states, observing. */
  backToLive(): void {
    if (!this.history) return;
    this.history.dispose();
    this.history = null;
    this.dispatch({ type: 'back-live' });
    this.host.sourceChanged();
    this.sync();
  }

  /** What the status element shows. */
  view(): StatusView {
    const word = this.statusWord, h_ = this.history;
    let url = this.instance;
    try { url = new URL(this.instance).host; } catch { /* shown as it is */ }
    const bad = word !== 'live' && word !== 'connecting';
    return {
      state: this.state,
      name: this.instanceName ?? url,
      badge: this.controlOn ? `${this.dry.on ? t('Dry run, nothing is sent') : t('Control on')} · ${this.actions.instance ?? this.instance}` : null,
      flag: bad ? { status: word, text: this.statusText()[word] ?? word } : null,
      history: h_ ? {
        position: h_.position!, start: h_.engine.start, end: h_.engine.end, label: h_.label,
        seek: (ms) => h_.seek(ms), step: (dir) => void h_.step(dir), back: () => this.backToLive(),
      } : null,
      disable: () => void this.disableControl(),
    };
  }

  /** connecting, live, stale, disconnected or auth-failed, for the status line and tests */
  get statusWord(): string {
    const c = this.states.connection;
    return c === 'connected' || c === 'resynced' ? 'live' : c;
  }

  private statusText(): Record<string, string> {
    const reason = this.states.reason;
    return {
      connecting: t('Connecting…'),
      live: this.states.connection === 'resynced' ? t('Home Assistant · resynced after a reconnect') : t('Home Assistant'),
      stale: t('Stale: no update from Home Assistant lately') + (this.lastAt ? t(' (last {time})', { time: ago(this.lastAt) }) : ''),
      disconnected: reason === 'not-configured' ? t('Disconnected: no connection set up: showing the last known states, reconnecting…')
        : reason === 'old-panel' ? t('Disconnected: this Home Studio integration cannot show live states. Update it in Home Assistant.')
        : t('Disconnected: showing the last known states, reconnecting…'),
      'auth-failed': t('Home Assistant refused the token: check Settings ▸ Home Assistant…'),
    };
  }

  private solar = h('p', { class: 'muted render-live-count', 'data-live': 'solar', hidden: '' });
  /** Only from states that are of the moment shown. */
  private drawSolar(): void {
    const text = this.history || this.statusWord === 'live' ? this.host.solarAt?.(this.viewStates.snapshot(), this.history?.position ?? Date.now()) ?? '' : '';
    if (text !== this.solar.textContent) this.solar.textContent = text;
    this.solar.hidden = !text;
  }

  private draw(): void {
    if (this.closed) return;
    this.robots.check();
    this.drawSolar();
    const word = this.statusWord, text = this.statusText();
    const status = h('p', { class: `render-live-status s-${word}`, 'data-live': 'status', 'data-status': word },
      h('span', { class: 'dot', 'aria-hidden': 'true' }), h('span', {}, text[word] ?? word), h('br'), h('small', { class: 'muted' }, this.instance));
    const n = Object.keys(this.states.snapshot()).length, miss = this.states.missing;
    const counts = h('p', { class: 'muted render-live-count', 'data-live': 'count' },
      t('{n} entities followed', { n }) + (miss.length ? t(' · {count} unknown to Home Assistant: {list}', { count: miss.length, list: miss.slice(0, 4).join(', ') + (miss.length > 4 ? '…' : '') }) : ''));
    const dry = this.dry;
    const observe = h('p', { class: 'muted' }, this.history
      ? t('Playback of recorded history: nothing can be pressed.')
      : this.controlOn
      ? dry.on ? t('Dry run: taps show what would be sent. Nothing reaches Home Assistant.') : this.host.covers().length ? t('Taps on a bound light switch it, on a window covering move it. Other taps open the inspector.') : t('Taps on a bound light switch it. Other taps open the inspector.')
      : t('Observing only: taps select and inspect, nothing is sent to Home Assistant.'));
    const ctl = h('section', { class: 'render-sec' }, h('h5', {}, t('Control')), observe);
    if (this.history) {
      const back = h('button', { type: 'button', 'data-live': 'back-live' }, t('Back to live'));
      back.onclick = () => this.backToLive();
      ctl.append(back);
    } else if (this.controlOn) {
      const off = h('button', { type: 'button', 'data-live': 'disable' }, t('Turn control off'));
      off.onclick = () => void this.disableControl();
      ctl.append(h('p', { class: 'render-control-on' }, t('Control on · {n}', { n: this.actions.instance ?? this.instance })), off);
      if (this.plan.robots.length && this.robotsKnown !== false) ctl.append(this.robotSwitch());
    } else {
      const on = h('button', { type: 'button', 'data-live': 'enable' }, t('Enable control…')) as HTMLButtonElement;
      if (!mayEnable(this.state) || this.loadingHistory) { on.disabled = true; on.title = t('Control needs a live connection'); }
      on.onclick = () => void this.openDialog();
      ctl.append(on);
    }
    if (!this.history) {
      const replay = h('button', { type: 'button', 'data-live': 'history', title: t('Show what was recorded. Control turns off and nothing can be pressed.') },
        this.loadingHistory ? t('Loading history…') : t('Replay the last 24 hours')) as HTMLButtonElement;
      replay.disabled = word !== 'live' || this.loadingHistory;
      replay.onclick = () => void this.openHistory();
      ctl.append(replay);
    }
    this.dryBox.checked = dry.on;
    this.dryBox.disabled = dry.pinned;
    ctl.append(h('label', { class: 'r', title: dry.pinned ? t('Dry run is fixed on by the page address') : t('Try the controls without sending anything to Home Assistant') }, this.dryBox, ' ' + t('Dry run')));
    if (this.notice) ctl.append(h('p', { class: 'render-live-notice', 'data-live': 'notice' }, this.notice));
    const last = this.log.at(-1);
    if (last) ctl.append(h('p', { class: `render-outcome o-${last.outcome}`, 'data-live': 'outcome', 'data-outcome': last.outcome },
      `${this.extra.nameOf(last.entity) ?? nice(last.entity)} ${last.service}${last.detail ? ` (${last.detail})` : ''}: ${outcomeText(last.outcome)}`));
    const focused = document.activeElement === this.dryBox;
    this.panel.replaceChildren(h('section', { class: 'render-sec' }, h('h5', {}, t('Home Assistant')), status, counts, this.solar), ctl);
    if (focused) this.dryBox.focus();

    this.host.changed();
  }

  // --- actions ---------------------------------------------------------------------------------------
  private async perform(a: Action): Promise<ActionResult> {
    const entry = { entity: a.data.entity_id, service: a.service, outcome: 'pending' as Outcome, detail: actionDetail(a.data) };
    if (this.closed || !mayControl(this.state) || !this.actions.enabled || this.states.status !== 'live') return 'denied';
    if (this.dry.on) {                                       // also for the inspector's buttons, which do not go through the viewer
      entry.outcome = 'dry-run';
      this.log.push(entry);
      this.draw(); this.drawPop();
      return 'dry-run';
    }
    this.log.push(entry);
    this.draw(); this.drawPop();
    const r = await this.actions.perform(a);
    entry.outcome = r;
    this.draw(); this.drawPop();
    return r;
  }

  // --- robots (#958) --------------------------------------------------------------------------------------
  private get plan(): RobotPlan { return this.host.robots?.() ?? { robots: [], rooms: [] }; }

  /** A tap on a room's floor: its box opens when there is something in it, a vacuum to send (#958) or a scene (#1002). Another
   *  tap while the scenes are read has the say. */
  async roomTapped(element: string): Promise<void> {
    if (this.plan.robots.some((r) => r.entity.startsWith('vacuum.'))) { this.inspect(null, element); return; }
    this.closeInspect();
    const tap = ++this.taps;
    if (await this.extra.inRoom(element) && tap === this.taps && !this.history) this.inspect(null, element);
  }
  private taps = 0;

  /** The switch for robots while control is on: off at first, and gone with it. */
  private robotSwitch(): HTMLElement {
    const b = h('input', { type: 'checkbox', 'data-live': 'robots' }) as HTMLInputElement;
    b.checked = this.actions.robots.on;
    b.onchange = () => { b.disabled = true; void this.actions.allowRobots(b.checked).then(() => this.sync()); };
    return h('label', { class: 'r', title: t('You are asked each time before a machine starts.') }, b, ' ' + t('Robots too'));
  }

  /** The one way from this page to a robot. Not through `adapter`: a tap in the picture cannot get here. */
  private async askRobot(a: RobotAsk): Promise<RobotResult> {
    const stop = robotStops(a.service), up = this.states.status === 'live' || (stop && this.states.status === 'stale');
    if (this.closed || this.history || !this.controlOn || !up) return { outcome: 'denied', code: 'offline' };
    if (!this.actions.robots.on) return { outcome: 'denied', code: 'off' };
    const entry = { entity: a.data.entity_id, service: a.service, outcome: 'pending' as Outcome, detail: actionDetail(a.data as unknown as Record<string, unknown>) };
    this.log.push(entry);
    if (this.dry.on) { entry.outcome = 'dry-run'; return { outcome: 'dry-run' }; }
    const r = await this.actions.robot(a);
    entry.outcome = r.outcome;
    return r;
  }

  // --- the inspect popover ------------------------------------------------------------------------------
  inspect(entity: string | null, element: string | null): void {
    if (this.closed) return;
    this.taps++;
    this.popEntity = entity; this.popElement = element;
    this.extra.opened(element);
    this.robots.opened(entity, element);
    this.drawPop();
  }

  closeInspect(): boolean {
    if (this.pop.hidden) return false;
    this.pop.hidden = true; this.popEntity = this.popElement = null; this.why.clear();
    return true;
  }

  private drawPop(): void {
    if (this.closed || (!this.popEntity && !this.popElement) || this.extra.holds()) return;
    const inRoom = this.popEntity ? [] : this.robots.room(this.popElement);
    const id = this.popEntity, s: EntityState | undefined = id ? this.viewStates.snapshot()[id] : undefined;
    const close = h('button', { type: 'button', class: 'x', title: t('Close'), 'aria-label': t('Close'), 'data-live': 'inspect-close' }, '✕');
    close.onclick = () => this.closeInspect();
    const title = (s?.attributes?.friendly_name as string | undefined) ?? (id ? nice(id) : (inRoom.length && this.plan.rooms.find((r) => `floor:${r.floor}:${slug(r.key)}` === this.popElement)?.name) || (this.popElement ?? ''));
    const kids: Node[] = [h('header', {}, h('strong', {}, title), close)];
    if (id && isSimId(id)) kids.push(h('p', { class: 'muted', 'data-live': 'inspect-unlinked' }, t('Not linked to Home Assistant, so it cannot be switched here. Link it to an entity in the editor.')));
    else if (id) {
      kids.push(h('code', { 'data-live': 'inspect-entity' }, id));
      if (s) {
        kids.push(h('p', { class: 'state' }, t('State '), h('b', { 'data-live': 'inspect-state' }, String(s.state)),
          h('small', { class: 'muted' }, t(' · changed {time}', { time: ago(s.last_changed) }))));
        kids.push(...this.robots.robot(id));
        if (this.whyRead) kids.push(this.why.for(id));
        const rows = Object.entries(s.attributes ?? {}).filter(([k]) => k !== 'friendly_name' && k !== 'effect_list' && !(id.startsWith('camera.') && k === 'entity_picture'));   // (it carries the camera's token)
        if (rows.length) {
          kids.push(h('table', { 'data-live': 'inspect-attrs' }, ...rows.map(([k, v]) =>
            h('tr', {}, h('th', {}, k), h('td', {}, typeof v === 'object' ? JSON.stringify(v) : String(v))))));
        }
      } else kids.push(h('p', { class: 'muted' }, t('Home Assistant does not report this entity.')), ...this.robots.robot(id));
      kids.push(...this.controls(id, s));
    } else if (inRoom.length) kids.push(...inRoom);
    else kids.push(h('p', { class: 'muted' }, t('{popElement}: nothing bound to Home Assistant.', { popElement: String(this.popElement) })));
    if (!this.history) kids.push(...this.extra.room(this.popElement, this.controlOn ? this.adapter.allowed : [], () => this.observing(t('Control is off, so no scene is run.')), (e) => this.outcomeOf(e)));
    const focused = document.activeElement as HTMLElement | null, scrolled = this.pop.scrollTop;
    this.pop.replaceChildren(...kids);
    this.pop.hidden = false;
    if (focused && focused !== document.activeElement && this.pop.contains(focused)) { focused.focus({ preventScroll: true }); this.pop.scrollTop = scrolled; }
    else if (focused && focused !== document.activeElement) refocus(this.pop, focused);
  }

  /** What the last command to an entity came to, for its box. */
  private outcomeOf(id: string): HTMLElement | null {
    const last = [...this.log].reverse().find((x) => x.entity === id);
    return last ? h('span', { class: `render-outcome o-${last.outcome}`, 'data-live': 'inspect-outcome' }, outcomeText(last.outcome) + (last.outcome === 'dry-run' && last.detail ? ` (${last.detail})` : '')) : null;
  }

  private controls(id: string, s: EntityState | undefined): Node[] {
    if (this.history) return [h('p', { class: 'muted', 'data-live': 'inspect-observe' }, t('Recorded history: nothing can be pressed.'))];
    const allowed = this.adapter.allowed;
    const domain = id.slice(0, id.indexOf('.'));
    if (this.host.covers().includes(id)) return this.coverControls(id, s);
    const service = (name: string) => ({ domain, service: name, data: { entity_id: id } });
    if (domain === 'scene' || !CONTROL_SERVICES[domain]?.turn_on) return [];       // a scene goes by its room (#965)
    if (domain !== 'light' && !this.switching) return [h('p', { class: 'muted', 'data-live': 'inspect-observe' },
      t('This version of the Home Studio integration can only switch lights and move window coverings. Switch this in Home Assistant, or update the integration.'))];
    if (!this.controlOn) return this.observing(t('Control is off, so a tap switches nothing.'));
    const off = !s || ['off', 'standby', 'unavailable'].includes(String(s.state));
    const toggle = service(domain === 'light' ? 'toggle' : off ? 'turn_on' : 'turn_off');
    if (!actionAllowed(allowed, toggle)) return [h('p', { class: 'muted' }, t('Not controllable: bind it as a lamp or a device in the saved house file, with a live connection.'))];
    const out: Node[] = [];
    const b = h('button', { type: 'button', 'data-live': 'inspect-toggle' }, off ? t('Turn on') : t('Turn off'));
    b.onclick = () => void this.adapter.perform(toggle);
    out.push(h('div', { class: 'row' }, b, this.outcomeOf(id) ?? ''));
    if (domain === 'light' && actionAllowed(allowed, service('turn_on'))) {
      const r = h('input', { type: 'range', min: '0', max: '255', step: '1', 'data-live': 'brightness', 'aria-label': t('Brightness') }) as HTMLInputElement;
      r.value = String(Number(s?.attributes?.brightness ?? (s?.state === 'on' ? 255 : 0)));
      const pct = h('span', { class: 'muted' }, `${Math.round(Number(r.value) / 2.55)} %`);
      r.oninput = () => { pct.textContent = `${Math.round(Number(r.value) / 2.55)} %`; };
      r.onchange = () => void this.adapter.perform({ domain: 'light', service: 'turn_on', data: { entity_id: id, brightness: Number(r.value) } });
      out.push(h('label', { class: 'row' }, h('span', {}, t('Brightness')), r, pct));
      out.push(...this.extra.lamp(id, s, allowed));
    }
    return out;
  }

  /** Why nothing happens, and the way to switch control on: the same confirmation as in the panel (#836). */
  private observing(why: string): Node[] {
    const on = h('button', { type: 'button', 'data-live': 'inspect-enable' }, t('Enable control…')) as HTMLButtonElement;
    if (!mayEnable(this.state) || this.loadingHistory) { on.disabled = true; on.title = t('Control needs a live connection'); }
    on.onclick = () => void this.openDialog();
    return [h('p', { class: 'muted', 'data-live': 'inspect-observe' }, why), h('div', { class: 'row' }, on)];
  }

  private coverControls(id: string, s: EntityState | undefined): Node[] {
    if (ENTRY_COVERS.includes(String(s?.attributes?.device_class ?? ''))) return [h('p', { class: 'muted' }, t('Garage doors and gates are not moved from here.'))];
    if (!this.controlOn) return this.observing(t('Control is off, so a tap moves nothing.'));
    const act = (service: string) => ({ domain: 'cover', service, data: { entity_id: id } });
    if (!actionAllowed(this.adapter.allowed, act('open_cover'))) return [h('p', { class: 'muted' }, t('Not controllable: bind it to a window in the saved house file, with a live connection.'))];
    const last = [...this.log].reverse().find((x) => x.entity === id);
    const button = (service: string, label: string) => {
      const b = h('button', { type: 'button', 'data-live': `inspect-${service}` }, label) as HTMLButtonElement;
      b.disabled = !s || s.state === 'unavailable';
      b.onclick = () => void this.adapter.perform(act(service));
      return b;
    };
    return [h('div', { class: 'row' }, button('open_cover', t('Open|cover')), button('stop_cover', t('Stop|cover')), button('close_cover', t('Close|cover')),
      last ? h('span', { class: `render-outcome o-${last.outcome}`, 'data-live': 'inspect-outcome' }, outcomeText(last.outcome)) : '')];
  }

  // --- the enable dialog ---------------------------------------------------------------------------------
  async openDialog(): Promise<void> {
    if (this.closed || !mayEnable(this.state)) return;
    const epoch = this.state.epoch;
    this.host.stage.querySelector('dialog.render-dialog')?.remove();
    const info = await this.actions.info(this.house);
    if (this.closed || epoch !== this.state.epoch) return;
    const instance = info.instance ?? this.instance;
    const lamps = this.host.lamps(), covers = this.host.covers(), snap = this.states.snapshot();
    // TVs, switches and fans the saved file binds too (#836)
    const others = [...new Set(this.host.others?.() ?? [])].filter((id) => !id.startsWith('cover.') && !id.startsWith('light.') && !id.startsWith('scene.') && CONTROL_SERVICES[id.slice(0, id.indexOf('.'))]?.turn_on && this.switching);
    const input = h('input', { type: 'text', 'data-live': 'confirm', autocomplete: 'off', spellcheck: 'false', placeholder: instance, 'aria-label': t('Instance address') }) as HTMLInputElement;
    const robots = this.plan.robots.length && this.robotsKnown ? h('input', { type: 'checkbox', 'data-live': 'confirm-robots' }) as HTMLInputElement : null;      // off: its own choice, each time
    const err = h('p', { class: 'render-dialog-err', 'data-live': 'confirm-error', role: 'alert' });
    const ok = h('button', { type: 'submit', class: 'primary', 'data-live': 'confirm-enable' }, t('Enable control')) as HTMLButtonElement;
    const cancel = h('button', { type: 'button', 'data-live': 'confirm-cancel' }, t('Cancel'));
    const form = h('form', { method: 'dialog' },
      h('h3', {}, others.length ? t('Control lights and other devices in Home Assistant?') : covers.length ? t('Control lights and window coverings in Home Assistant?') : t('Control lights in Home Assistant?')),
      h('p', {}, t('Instance: '), h('code', { 'data-live': 'instance' }, instance)),
      h('p', {}, t('For this page only, a tap on a bound light switches it in that instance. It turns off when you leave Live, switch to Simulated, replay history, switch house, reload or lose the connection.')),
      ...this.extra.dialogText(),
      h('h5', {}, t('Bound lamps ({length})', { length: lamps.length })),
      h('ul', { class: 'render-dialog-lamps' }, ...lamps.map((l) => h('li', {}, h('code', {}, l.entity), ` ${snap[l.entity]?.state ?? t('unknown to Home Assistant')}`))),
      ...(covers.length ? [h('h5', {}, t('Bound window coverings ({length})', { length: covers.length })),
        h('ul', { class: 'render-dialog-lamps' }, ...covers.map((id) => h('li', {}, h('code', {}, id), ` ${snap[id]?.state ?? t('unknown to Home Assistant')}`))),
        h('p', {}, t('A tap on a window covering opens, closes or stops it. Garage doors and gates are never moved.')),
        ...(others.length ? [] : [h('p', { class: 'muted' }, t('Only lamps and window coverings bound in the saved house file can be controlled.'))])]
        : others.length ? [] : [h('p', { class: 'muted' }, t('Only lamps bound in the saved house file can be switched.'))]),
      ...(others.length ? [h('h5', {}, t('Bound devices that can be turned on and off ({length})', { length: others.length })),
        h('ul', { class: 'render-dialog-lamps', 'data-live': 'others' }, ...others.map((id) => h('li', {}, h('code', {}, id), ` ${snap[id]?.state ?? t('unknown to Home Assistant')}`))),
        h('p', {}, t('A tap on a bound switch switches it. TVs, players, fans and helpers have a button in the box a tap opens.')),
        h('p', { class: 'muted' }, t('Only what the saved house file binds can be controlled.'))] : []),
      ...([...lamps.map((l) => l.entity), ...others].some((id) => id.startsWith('switch.')) ? [h('p', { 'data-live': 'switches' }, h('strong', {}, t('Switches are included, and a switch can run a heater or a pump. Check the list before you confirm.')))] : []),
      ...(robots ? [h('label', { class: 'robots' }, robots, h('span', {}, h('strong', {}, t('Robots too')), h('br'), t('Vacuums and mowers of this house can then be started from here. You are asked each time before a machine starts.')))] : []),
      h('label', {}, t('Type the instance address to confirm'), input), err,
      h('div', { class: 'row' }, cancel, ok));
    const dlg = h('dialog', { class: 'render-dialog', 'data-live': 'dialog', 'aria-label': t('Enable control') }, form) as HTMLDialogElement;
    if (!info.available) {
      ok.disabled = true;
      err.textContent = info.why ?? '';
    }
    cancel.onclick = () => dlg.close();
    dlg.onclose = () => dlg.remove();
    form.onsubmit = async (e) => {
      e.preventDefault();
      ok.disabled = true;
      err.textContent = '';
      const r = await this.actions.enable(this.house, input.value.trim());
      if (this.closed) { void this.actions.disable(); return; }
      ok.disabled = false;
      if (!r.ok) { err.textContent = t('Not enabled: {error}', { error: r.error }); input.select(); return; }
      this.notice = null;
      this.dispatch({ type: 'enabled', instance: r.instance, epoch });
      // answered after something ended this state (lost connection, playback, another instance): give it back
      if (this.state.mode !== 'controls') { void this.actions.disable(); this.notice = t('Control was not turned on: the connection changed. Try again.'); }
      else if (robots?.checked) await this.actions.allowRobots(true);
      dlg.close();
      dlg.remove();
      this.sync();
    };
    this.host.stage.append(dlg);
    dlg.showModal();
    input.focus();
  }
}

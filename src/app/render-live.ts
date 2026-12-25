import { ENTRY_COVERS } from '../core/capabilities.ts';
// Render · Live (#81) and its device controls (#82's UI). The draft in the shared viewer with Home
// Assistant's real states from the dev server's live stream (ha-live.ts): lamps, doors and windows,
// occupancy, temperatures, power, sun and weather. The page never sees the token: the stream and the
// control endpoints are the dev server's. Observe-only by default: a tap selects and opens the inspect
// popover. Control is a separate, explicit opt-in for this page's session (type the instance address);
// it turns off on leaving Live or Render, a house switch, a disconnect or a reload, and nothing is ever
// queued or replayed (ha-actions.ts, src/ha/control.ts).

import { DRY_RUN_KEY, dryRunState, type DryRunState } from '../viewer/dry-run.ts';
import type { Action, ActionAdapter, ActionResult, EntityState, HouseViewer, StateEvent } from '../viewer/contract.ts';
import { actionAllowed } from '../viewer/contract.ts';
import { createHaLive, type HaLive } from './ha-live.ts';
import { createHaActions, type HaActions } from './ha-actions.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';

/** What /api/ha/status says about Live: available with the instance address, or why not. */
export type HaAvailability = { ok: true; url: string } | { ok: false; why: string };

export async function haAvailability(doFetch: typeof fetch = fetch): Promise<HaAvailability> {
  try {
    const r = await doFetch('/api/ha/status', { cache: 'no-store' });
    if (!r.ok) return { ok: false, why: t('Live shows your real home. This version of the page has no connection to Home Assistant.') };
    const d: any = await r.json();
    if (!d?.configured || typeof d.url !== 'string') return { ok: false, why: t('Live needs a Home Assistant connection: set it up under File ▸ Home Assistant…') };
    return { ok: true, url: d.url };
  } catch {
    return { ok: false, why: t('Live shows your real home. This version of the page has no connection to Home Assistant.') };
  }
}

/** The house name the dev server knows the open draft by (its example or house folder), else the file name. */
export function houseKey(label: string | undefined, name: string | undefined): string {
  if (label?.startsWith('example: ')) return label.slice('example: '.length);
  return name || 'draft';
}

export interface LiveLamp { entity: string; label: string }
export type Outcome = ActionResult | 'pending';

export interface LiveHost {
  /** the stage overlays go into (badge, stale flag, popover, dialog) */
  stage: HTMLElement;
  /** the lamps the draft binds (from its twin), for the enable dialog */
  lamps(): LiveLamp[];
  /** the window coverings' cover entities (#479): what may also be moved */
  covers(): string[];
  /** control turned on or off: the host passes `adapter` to the viewer (or null) */
  controlChanged(on: boolean): void;
}

const outcomeText = (o: Outcome) => o === 'pending' ? t('sending…') : o === 'dry-run' ? t('dry run, nothing sent') : t(o);
const ago = (iso: string | undefined) => {
  if (!iso) return '';
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? iso : t.toLocaleTimeString();
};
const nice = (id: string) => id.replace(/^[a-z_]+\./, '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** One Live session: the stream for one house, the control adapter and their UI. close() ends both. */
export class LiveSession {
  readonly states: HaLive;
  readonly actions: HaActions;
  /** What the viewer gets while control is on: allowed only while the stream is live; shows each outcome. */
  readonly adapter: ActionAdapter;
  /** the outcomes shown, oldest first (tests read them) */
  readonly log: { entity: string; service: string; outcome: Outcome }[] = [];
  /** the side panel's content (status, control, outcome) */
  readonly panel: HTMLElement;
  closed = false;
  private badge: HTMLElement;
  private flag: HTMLElement;
  private pop: HTMLElement;
  private popEntity: string | null = null;
  private popElement: string | null = null;
  private lastAt: string | null = null;
  private offs: (() => void)[] = [];
  private viewerOffs: (() => void)[] = [];
  private notice: string | null = null;
  private viewer: HouseViewer | null = null;
  private dryBox = h('input', { type: 'checkbox', 'data-live': 'dry-run' }) as HTMLInputElement;

  constructor(readonly house: string, entities: string[], readonly instance: string, private host: LiveHost) {
    this.states = createHaLive();
    this.actions = createHaActions();
    const self = this;
    this.adapter = {
      get allowed() { return self.states.status === 'live' ? self.actions.allowed : []; },
      perform: (a) => this.perform(a),
    };
    this.panel = h('div', { class: 'render-live', 'data-live': 'panel' });
    this.badge = h('div', { class: 'render-control-badge', 'data-live': 'badge', role: 'status', hidden: '' });
    this.flag = h('div', { class: 'render-live-flag', 'data-live': 'flag', role: 'status', hidden: '' });
    this.pop = h('div', { class: 'render-inspect', 'data-live': 'inspect', role: 'dialog', 'aria-label': t('Inspect entity'), hidden: '' });
    host.stage.append(this.badge, this.flag, this.pop);
    this.offs.push(this.states.subscribe((e) => this.onStates(e)));
    this.offs.push(this.actions.onChange(() => { this.host.controlChanged(this.actions.enabled); this.draw(); this.drawPop(); }));
    this.dryBox.onchange = () => { this.viewer?.setDryRun?.(this.dryBox.checked); this.draw(); this.drawPop(); };
    this.states.setScope(house, entities);
    void this.actions.refresh(house);
    this.draw();
  }

  /** The draft's bindings changed (an edit while Live is shown): follow the new set. */
  rescope(entities: string[]): void { if (!this.closed) this.states.setScope(this.house, entities); }

  /** A newly mounted viewer: listen to its taps. */
  attach(v: HouseViewer): void {
    for (const off of this.viewerOffs) off();
    this.viewer = v;
    this.viewerOffs = [
      v.on('dryrun', () => { this.draw(); this.drawPop(); }),
      // a tap the viewer itself stopped: shown like the ones stopped in perform()
      v.on('action', (e) => {
        if (e.result !== 'dry-run' || e.action.service === 'more-info') return;
        this.log.push({ entity: e.action.data.entity_id, service: e.action.service, outcome: 'dry-run' });
        this.draw(); this.drawPop();
      }),
      v.on('select', (e) => { if (e.entityId || e.elementId) this.inspect(e.entityId, e.elementId); }),
      v.on('request', (r) => { if (r.type === 'more-info') this.inspect(r.entityId, null); else if (r.type === 'element') this.inspect(null, r.elementId); }),
    ];
  }

  get controlOn(): boolean { return this.actions.enabled; }

  /** Dry run (#407): the viewer's; without a viewer, what the address or this browser asks for. */
  get dry(): DryRunState {
    const v = this.viewer?.getDryRun?.();
    if (v) return v;
    let stored: string | null = null;
    try { stored = localStorage.getItem(DRY_RUN_KEY); } catch { /* storage unavailable */ }
    return dryRunState(undefined, location.search, stored);
  }

  /** Ends control (if on) and the stream. Nothing is left queued: perform() answers from the server or not at all. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    const wasOn = this.actions.enabled;
    void this.actions.disable();
    for (const off of [...this.offs, ...this.viewerOffs]) off();
    this.offs = []; this.viewerOffs = [];
    this.states.close();
    if (wasOn) this.host.controlChanged(false);
    this.badge.remove(); this.flag.remove(); this.pop.remove();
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
    if (Object.keys(e.changed).length) this.lastAt = new Date().toISOString();
    // a lost connection ends control: nothing waits for the reconnect
    if ((c === 'disconnected' || c === 'auth-failed') && this.actions.enabled) {
      void this.disableControl(c === 'auth-failed' ? t('Control turned off: Home Assistant refused the token.') : t('Control turned off: the connection was lost.'));
    }
    if (this.popEntity && (this.popEntity in e.changed || e.removed.includes(this.popEntity))) this.drawPop();
    this.draw();
  }

  /** connecting, live, stale, disconnected or auth-failed, for the status line and tests */
  get statusWord(): string {
    const c = this.states.connection;
    return c === 'connected' || c === 'resynced' ? 'live' : c;
  }

  private draw(): void {
    if (this.closed) return;
    const word = this.statusWord, reason = this.states.reason;
    const text: Record<string, string> = {
      connecting: t('Connecting…'),
      live: this.states.connection === 'resynced' ? t('Live · resynced after a reconnect') : t('Live'),
      stale: t('Stale: no update from Home Assistant lately') + (this.lastAt ? t(' (last {time})', { time: ago(this.lastAt) }) : ''),
      disconnected: reason === 'not-configured' ? t('Disconnected: no connection set up: showing the last known states, reconnecting…') : t('Disconnected: showing the last known states, reconnecting…'),
      'auth-failed': t('Home Assistant refused the token: check File ▸ Home Assistant…'),
    };
    const status = h('p', { class: `render-live-status s-${word}`, 'data-live': 'status', 'data-status': word },
      h('span', { class: 'dot', 'aria-hidden': 'true' }), h('span', {}, text[word] ?? word), h('br'), h('small', { class: 'muted' }, this.instance));
    const n = Object.keys(this.states.snapshot()).length, miss = this.states.missing;
    const counts = h('p', { class: 'muted render-live-count', 'data-live': 'count' },
      t('{n} entities followed', { n }) + (miss.length ? t(' · {count} unknown to Home Assistant: {list}', { count: miss.length, list: miss.slice(0, 4).join(', ') + (miss.length > 4 ? '…' : '') }) : ''));
    const dry = this.dry;
    const observe = h('p', { class: 'muted' }, this.actions.enabled
      ? dry.on ? t('Dry run: taps show what would be sent. Nothing reaches Home Assistant.') : this.host.covers().length ? t('Taps on a bound light switch it, on a window covering move it. Other taps open the inspector.') : t('Taps on a bound light switch it. Other taps open the inspector.')
      : t('Observing only: taps select and inspect, nothing is sent to Home Assistant.'));
    const ctl = h('section', { class: 'render-sec' }, h('h5', {}, t('Control')), observe);
    if (this.actions.enabled) {
      const off = h('button', { type: 'button', 'data-live': 'disable' }, t('Turn control off'));
      off.onclick = () => void this.disableControl();
      ctl.append(h('p', { class: 'render-control-on' }, t('Control on · {n}', { n: this.actions.instance ?? this.instance })), off);
    } else {
      const on = h('button', { type: 'button', 'data-live': 'enable' }, t('Enable control…')) as HTMLButtonElement;
      if (word !== 'live') { on.disabled = true; on.title = t('Control needs a live connection'); }
      on.onclick = () => void this.openDialog();
      ctl.append(on);
    }
    this.dryBox.checked = dry.on;
    this.dryBox.disabled = dry.pinned;
    ctl.append(h('label', { class: 'r', title: dry.pinned ? t('Dry run is fixed on by the page address') : t('Try the controls without sending anything to Home Assistant') }, this.dryBox, ' ' + t('Dry run')));
    if (this.notice) ctl.append(h('p', { class: 'render-live-notice', 'data-live': 'notice' }, this.notice));
    const last = this.log.at(-1);
    if (last) ctl.append(h('p', { class: `render-outcome o-${last.outcome}`, 'data-live': 'outcome', 'data-outcome': last.outcome },
      `${nice(last.entity)} ${last.service}: ${outcomeText(last.outcome)}`));
    const focused = document.activeElement === this.dryBox;
    this.panel.replaceChildren(h('section', { class: 'render-sec' }, h('h5', {}, t('Home Assistant')), status, counts), ctl);
    if (focused) this.dryBox.focus();

    // on the view: the control badge and the stale flag
    this.badge.hidden = !this.actions.enabled;
    if (this.actions.enabled) {
      const off = h('button', { type: 'button', 'data-live': 'badge-disable' }, t('Disable'));
      off.onclick = () => void this.disableControl();
      this.badge.replaceChildren(h('span', {}, `${dry.on ? t('Dry run, nothing is sent') : t('Control on')} · ${this.actions.instance ?? this.instance}`), off);
    }
    const bad = word !== 'live' && word !== 'connecting';
    this.flag.hidden = !bad;
    this.flag.dataset.status = word;
    this.flag.textContent = bad ? text[word] : '';
  }

  // --- actions ---------------------------------------------------------------------------------------
  private async perform(a: Action): Promise<ActionResult> {
    const entry = { entity: a.data.entity_id, service: a.service, outcome: 'pending' as Outcome };
    if (this.closed || !this.actions.enabled || this.states.status !== 'live') return 'denied';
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

  // --- the inspect popover ------------------------------------------------------------------------------
  inspect(entity: string | null, element: string | null): void {
    if (this.closed) return;
    this.popEntity = entity; this.popElement = element;
    this.drawPop();
  }

  closeInspect(): boolean {
    if (this.pop.hidden) return false;
    this.pop.hidden = true; this.popEntity = this.popElement = null;
    return true;
  }

  private drawPop(): void {
    if (this.closed || (!this.popEntity && !this.popElement)) return;
    const id = this.popEntity, s: EntityState | undefined = id ? this.states.snapshot()[id] : undefined;
    const close = h('button', { type: 'button', class: 'x', title: t('Close'), 'aria-label': t('Close'), 'data-live': 'inspect-close' }, '✕');
    close.onclick = () => this.closeInspect();
    const title = (s?.attributes?.friendly_name as string | undefined) ?? (id ? nice(id) : this.popElement ?? '');
    const kids: Node[] = [h('header', {}, h('strong', {}, title), close)];
    if (id) {
      kids.push(h('code', { 'data-live': 'inspect-entity' }, id));
      if (s) {
        kids.push(h('p', { class: 'state' }, t('State '), h('b', { 'data-live': 'inspect-state' }, String(s.state)),
          h('small', { class: 'muted' }, t(' · changed {time}', { time: ago(s.last_changed) }))));
        const rows = Object.entries(s.attributes ?? {}).filter(([k]) => k !== 'friendly_name');
        if (rows.length) {
          kids.push(h('table', { 'data-live': 'inspect-attrs' }, ...rows.map(([k, v]) =>
            h('tr', {}, h('th', {}, k), h('td', {}, typeof v === 'object' ? JSON.stringify(v) : String(v))))));
        }
      } else kids.push(h('p', { class: 'muted' }, t('Home Assistant does not report this entity.')));
      kids.push(...this.controls(id, s));
    } else kids.push(h('p', { class: 'muted' }, t('{popElement}: nothing bound to Home Assistant.', { popElement: String(this.popElement) })));
    this.pop.replaceChildren(...kids);
    this.pop.hidden = false;
  }

  private controls(id: string, s: EntityState | undefined): Node[] {
    const allowed = this.adapter.allowed;
    const toggle = { domain: 'light', service: 'toggle', data: { entity_id: id } };
    if (this.host.covers().includes(id)) return this.coverControls(id, s);
    if (!id.startsWith('light.')) return [];
    if (!this.actions.enabled) return [h('p', { class: 'muted', 'data-live': 'inspect-observe' }, t('Observing only. Enable control to switch it.'))];
    if (!actionAllowed(allowed, toggle)) return [h('p', { class: 'muted' }, t('Not controllable: bind it as a lamp in the saved house file, with a live connection.'))];
    const out: Node[] = [];
    const last = [...this.log].reverse().find((x) => x.entity === id);
    const b = h('button', { type: 'button', 'data-live': 'inspect-toggle' }, s?.state === 'on' ? t('Turn off') : t('Turn on'));
    b.onclick = () => void this.adapter.perform(toggle);
    out.push(h('div', { class: 'row' }, b, last ? h('span', { class: `render-outcome o-${last.outcome}`, 'data-live': 'inspect-outcome' }, outcomeText(last.outcome)) : ''));
    if (actionAllowed(allowed, { domain: 'light', service: 'turn_on', data: { entity_id: id } })) {
      const r = h('input', { type: 'range', min: '0', max: '255', step: '1', 'data-live': 'brightness', 'aria-label': t('Brightness') }) as HTMLInputElement;
      r.value = String(Number(s?.attributes?.brightness ?? (s?.state === 'on' ? 255 : 0)));
      const pct = h('span', { class: 'muted' }, `${Math.round(Number(r.value) / 2.55)} %`);
      r.oninput = () => { pct.textContent = `${Math.round(Number(r.value) / 2.55)} %`; };
      r.onchange = () => void this.adapter.perform({ domain: 'light', service: 'turn_on', data: { entity_id: id, brightness: Number(r.value) } });
      out.push(h('label', { class: 'row' }, h('span', {}, t('Brightness')), r, pct));
    }
    return out;
  }

  private coverControls(id: string, s: EntityState | undefined): Node[] {
    if (!this.actions.enabled) return [h('p', { class: 'muted', 'data-live': 'inspect-observe' }, t('Observing only. Enable control to move it.'))];
    const act = (service: string) => ({ domain: 'cover', service, data: { entity_id: id } });
    if (ENTRY_COVERS.includes(String(s?.attributes?.device_class ?? ''))) return [h('p', { class: 'muted' }, t('Garage doors and gates are not moved from here.'))];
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
    if (this.closed || this.actions.enabled) return;
    this.host.stage.querySelector('dialog.render-dialog')?.remove();
    let info: any = {};
    try { info = await (await fetch(`/api/ha/control?${new URLSearchParams({ house: this.house })}`, { cache: 'no-store' })).json(); } catch { /* shown below */ }
    if (this.closed) return;
    const instance = typeof info.instance === 'string' ? info.instance : this.instance;
    const lamps = this.host.lamps(), covers = this.host.covers(), snap = this.states.snapshot();
    const input = h('input', { type: 'text', 'data-live': 'confirm', autocomplete: 'off', spellcheck: 'false', placeholder: instance, 'aria-label': t('Instance address') }) as HTMLInputElement;
    const err = h('p', { class: 'render-dialog-err', 'data-live': 'confirm-error', role: 'alert' });
    const ok = h('button', { type: 'submit', class: 'primary', 'data-live': 'confirm-enable' }, t('Enable control')) as HTMLButtonElement;
    const cancel = h('button', { type: 'button', 'data-live': 'confirm-cancel' }, t('Cancel'));
    const form = h('form', { method: 'dialog' },
      h('h3', {}, covers.length ? t('Control lights and window coverings in Home Assistant?') : t('Control lights in Home Assistant?')),
      h('p', {}, t('Instance: '), h('code', { 'data-live': 'instance' }, instance)),
      h('p', {}, t('For this page only, a tap on a bound light switches it in that instance. It turns off when you leave Live or Render, switch house, reload or lose the connection.')),
      h('h5', {}, t('Bound lamps ({length})', { length: lamps.length })),
      h('ul', { class: 'render-dialog-lamps' }, ...lamps.map((l) => h('li', {}, h('code', {}, l.entity), ` ${snap[l.entity]?.state ?? t('unknown to Home Assistant')}`))),
      ...(covers.length ? [h('h5', {}, t('Bound window coverings ({length})', { length: covers.length })),
        h('ul', { class: 'render-dialog-lamps' }, ...covers.map((id) => h('li', {}, h('code', {}, id), ` ${snap[id]?.state ?? t('unknown to Home Assistant')}`))),
        h('p', {}, t('A tap on a window covering opens, closes or stops it. Garage doors and gates are never moved.')),
        h('p', { class: 'muted' }, t('Only lamps and window coverings bound in the saved house file can be controlled.'))]
        : [h('p', { class: 'muted' }, t('Only lamps bound in the saved house file can be switched.'))]),
      h('label', {}, t('Type the instance address to confirm'), input), err,
      h('div', { class: 'row' }, cancel, ok));
    const dlg = h('dialog', { class: 'render-dialog', 'data-live': 'dialog', 'aria-label': t('Enable control') }, form) as HTMLDialogElement;
    if (!info.available) {
      ok.disabled = true;
      err.textContent = info.instance === undefined ? t('The dev server did not answer.') : t('The dev server has no house "{house}" open with bound lights, so nothing here can be controlled.', { house: this.house });
    }
    cancel.onclick = () => dlg.close();
    dlg.onclose = () => dlg.remove();
    form.onsubmit = async (e) => {
      e.preventDefault();
      ok.disabled = true;
      err.textContent = '';
      const r = await this.actions.enable(this.house, input.value.trim());
      if (this.closed) return;
      ok.disabled = false;
      if (!r.ok) { err.textContent = t('Not enabled: {error}', { error: r.error }); input.select(); return; }
      this.notice = null;
      dlg.close();
      dlg.remove();
      this.draw();
    };
    this.host.stage.append(dlg);
    dlg.showModal();
    input.focus();
  }
}

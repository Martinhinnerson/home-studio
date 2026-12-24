// "Place devices" (#420): Home Assistant's devices that are not on the plan yet, room by room. Choose one, click
// where it goes on the plan or in 3D (or pick a room or door and press Place), and the next one follows. A section of
// the right panel, opened from the Devices tool's options. The queue is built here from the server's snapshot
// (core/placement-guide.ts); placing is ordinary edit commands, one batch and so one undo step. Skipped devices are
// kept by the server for its own houses, else only until the page is reloaded. Nothing is written to Home Assistant.
import type { Editor } from './editor.ts';
import type { EditCommand } from './commands.ts';
import { buildGuide, type Guide, type GuideEntry, type GuideKind } from '../core/placement-guide.ts';
import { PlaceError, placeCommands } from '../core/ops/place-guide.ts';
import { roomAt } from '../ha/match.ts';
import type { HaSnapshotV1 } from '../ha/snapshot.ts';
import { isRoofLevel } from '../core/roof-level.ts';
import { haStatus, onHaEntities } from './ha-data.ts';
import { openHaSettings } from './ha-settings.ts';
import { roomShape } from './tool-logic.ts';
import { currentToolNote } from './tool-ui.ts';
import { h } from './panel.ts';
import { msg, t } from './i18n.ts';

type P = [number, number];
/** A place to choose without pointing: a room's middle, or a door for a contact. */
interface Target { floor: string; room: string; at: P; label: string }

const KINDS: Record<GuideKind, string> = {
  lamp: msg('Lamp'), screen: msg('screen'), speaker: msg('speaker'), camera: msg('camera'), heat: msg('heat'), running: msg('Appliance'),
  mower: msg('mower'), water: msg('Water tap'), lift: msg('Garage door'), meter: msg('Device'), motion: msg('Motion sensor'),
  leak: msg('Leak sensor'), power: msg('Power sensor'), contact: msg('Door contact'), 'room-climate': msg('Room temperature sensor'),
};

const views = new WeakMap<Editor, PlaceGuideView>();
export function placeGuideView(ed: Editor): PlaceGuideView {
  let v = views.get(ed);
  if (!v) { v = new PlaceGuideView(ed); views.set(ed, v); }
  return v;
}

export class PlaceGuideView {
  /** Set by the Devices tool: apply a batch as one undo step, or null when refused. */
  commit: (cmds: EditCommand[]) => unknown = () => null;
  setFloor: (i: number) => void = () => {};
  private open = false;
  private toolOn = false;
  private armedId: string | null = null;
  private available = false;
  private snapshot: HaSnapshotV1 | null = null;
  private problem: 'loading' | 'not-configured' | 'auth' | 'connect' | null = null;
  private skipped = new Set<string>();
  private house = '';
  private load = 0;
  private opener: HTMLButtonElement | null = null;
  private targetChoice = '';
  private section: HTMLElement | null = null;
  private body!: HTMLElement;
  private status!: HTMLElement;

  constructor(private ed: Editor) {
    ed.on?.((what) => {
      if (what !== 'doc') return;
      if (this.houseKey() !== this.house) this.newHouse();
      if (this.visible) this.render();
    });
    onHaEntities(() => { if (this.open && this.problem !== 'loading') void this.fetch(); else this.snapshot = null; });
    void fetch('api/features').then((r) => r.ok ? r.json() : null).then((f) => {
      this.available = f?.ha === true;
      if (this.opener) this.opener.hidden = !this.available;
    }).catch(() => {});
  }

  private get visible(): boolean { return this.open && this.toolOn; }
  /** A device is waiting for its place: the next click on the drawing puts it there. */
  get armed(): boolean { return this.visible && !!this.armedId; }

  /** The Devices tool's option: shows and hides the list. Hidden without a server that reads Home Assistant. */
  button(): HTMLButtonElement {
    const b = h('button', { type: 'button', class: 'place-guide-open', 'aria-expanded': String(this.open), title: t('Home Assistant devices that are not on the plan yet') }, t('Place devices…')) as HTMLButtonElement;
    b.hidden = !this.available;
    b.onclick = () => (this.open ? this.close() : this.show());
    return this.opener = b;
  }

  setTool(on: boolean): void {
    this.toolOn = on;
    if (on && this.open) this.show();
    else if (this.section) this.hide();
  }

  private show(): void {
    this.open = true;
    this.opener?.setAttribute('aria-expanded', 'true');
    this.mount();
    if (this.houseKey() !== this.house) this.newHouse();
    else if (!this.snapshot && this.problem !== 'loading') void this.fetch();
    this.render();
  }

  private close(): void {
    this.open = false;
    this.armedId = null;
    this.opener?.setAttribute('aria-expanded', 'false');
    this.hide();
    if (this.opener?.isConnected) this.opener.focus();
  }

  private mount(): void {
    const panel = document.getElementById('panel-body');
    if (!panel) return;
    if (!this.section) {
      this.status = h('p', { class: 'guide-status', role: 'status' });
      this.body = h('div', {});
      const x = h('button', { type: 'button', class: 'guide-close' }, t('Close'));
      x.onclick = () => this.close();
      this.section = h('section', { id: 'place-guide', 'aria-labelledby': 'place-guide-title' },
        h('div', { class: 'guide-head' }, h('h3', { id: 'place-guide-title' }, t('Place devices')), x), this.status, this.body);
      // a panel tab asks for the panel back
      for (const tab of document.querySelectorAll('#panel-tabs button')) tab.addEventListener('click', () => { if (this.open) this.close(); });
    }
    panel.append(this.section);
    document.getElementById('panel')?.classList.add('guiding');
    panel.scrollTo({ top: 0 });
  }

  private hide(): void {
    this.section?.remove();
    document.getElementById('panel')?.classList.remove('guiding');
  }

  // --- the data: the snapshot from the server, the skip list per house -------------------------------
  private houseKey(): string { return `${this.ed.session}:${this.ed.source?.example ?? ''}`; }

  private newHouse(): void {
    this.house = this.houseKey();
    this.armedId = null;
    this.skipped = new Set();
    this.say('');
    if (this.open) void this.fetch(); else this.snapshot = null;
  }

  private async fetch(refresh = false): Promise<void> {
    const load = ++this.load, house = this.ed.source?.example;
    this.problem = 'loading';
    this.render();
    let snapshot: HaSnapshotV1 | null = null, problem: PlaceGuideView['problem'] = null;
    try {
      const status = await haStatus();
      if (!status?.configured) problem = 'not-configured';
      else {
        const r = await fetch(`api/ha/snapshot${refresh ? '?refresh=1' : ''}`, { cache: 'no-store' });
        if (r.ok) snapshot = await r.json();
        else {
          const code = (await r.json().catch(() => null))?.code;
          problem = code === 'auth' || code === 'not-configured' ? code : 'connect';
        }
      }
    } catch { problem = 'connect'; }
    let skipped: string[] | null = null;
    if (house) {
      try {
        const r = await fetch(`api/place-guide/state?house=${encodeURIComponent(house)}`, { cache: 'no-store' });
        if (r.ok) skipped = (await r.json()).skipped;
      } catch { /* said below */ }
      if (!skipped && load === this.load) this.say(t('The skipped devices could not be read.'), true);
    }
    if (load !== this.load) return;         // another house or another refresh came first
    this.snapshot = snapshot;
    this.problem = problem;
    if (skipped) this.skipped = new Set(skipped);
    this.render();
  }

  private async setSkip(entry: GuideEntry, skip: boolean): Promise<void> {
    const house = this.ed.source?.example, key = this.house;
    if (house) {
      try {
        const r = await fetch(`api/place-guide/skip?house=${encodeURIComponent(house)}`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: [entry.id], skip }),
        });
        if (!r.ok) throw new Error(String(r.status));
      } catch { return this.say(t('Could not save that. Is the editor\'s server running?'), true); }
      if (key !== this.house) return;
    }
    const next = skip && this.armedId === entry.id ? this.after(entry.id) : null;
    if (skip) this.skipped.add(entry.id); else this.skipped.delete(entry.id);
    if (skip && this.armedId === entry.id) this.armedId = null;
    const done = skip ? t('Skipped {name}.', { name: entry.name }) : t('{name} is back in the list.', { name: entry.name });
    if (next) this.arm(next, done); else { this.say(done); this.render(); }
    // the pressed button is gone: keep the keyboard in the list
    if (!this.section?.contains(document.activeElement)) this.body.querySelector<HTMLElement>(skip ? '[data-k="skip"], [data-entry]' : `[data-entry="${CSS.escape(entry.id)}"]`)?.focus();
  }

  private guide(): Guide | null {
    return this.snapshot && this.ed.doc ? buildGuide(this.ed.raw, this.snapshot, { skipped: this.skipped }) : null;
  }

  /** The waiting devices under their room (else their area) headings, in queue order. */
  private groups(g: Guide): [string, GuideEntry[]][] {
    const out = new Map<string, GuideEntry[]>();
    for (const e of g.queue) {
      const name = e.suggest?.roomName ?? e.area?.name ?? t('No area');
      out.set(name, [...(out.get(name) ?? []), e]);
    }
    const none = t('No area');
    return [...out].sort(([a], [b]) => Number(a === none) - Number(b === none));
  }

  /** The device after this one in the list (the first when it was last). */
  private after(id: string): GuideEntry | null {
    const g = this.guide();
    if (!g) return null;
    const list = this.groups(g).flatMap(([, es]) => es);
    const i = list.findIndex((e) => e.id === id);
    return list[i + 1] ?? list.find((e) => e.id !== id) ?? null;
  }

  private entry(id: string | null): GuideEntry | undefined {
    const g = id ? this.guide() : null;
    return g?.queue.find((e) => e.id === id) ?? g?.skipped.find((e) => e.id === id);
  }

  // --- choosing and placing ----------------------------------------------------------------------
  private arm(entry: GuideEntry, before = ''): void {
    this.armedId = entry.id;
    this.targetChoice = '';
    const i = entry.suggest ? (this.ed.raw.floors ?? []).findIndex((f: any) => String(f.id) === entry.suggest!.floor) : -1;
    if (i >= 0 && i !== this.ed.floorIndex) this.setFloor(i);
    const ask = entry.kind === 'contact' ? t('Click the door {name} is on.', { name: entry.name }) : t('Click where {name} goes.', { name: entry.name });
    this.say(before ? `${before} ${ask}` : ask);
    this.render();
    // the card is at the top: show it, and let Enter place the device in the offered room
    document.getElementById('panel-body')?.scrollTo({ top: 0 });
    this.body.querySelector<HTMLElement>('[data-k="place"], [data-k="skip"]')?.focus();
  }

  stop(): void {
    this.armedId = null;
    this.say('');
    this.render();
  }

  /** Put the chosen device at a point of a floor (default: the floor shown), then go on to the next one. */
  place(at: P, floor = this.ed.floorId): void {
    const entry = this.entry(this.armedId);
    if (!entry) return this.stop();
    let commands: EditCommand[], room: string | null;
    try {
      const p = placeCommands(this.ed.raw, entry, { at, floor });
      commands = p.commands as unknown as EditCommand[];
      room = p.room;
    } catch (e) { return this.say(refusal(e), true); }
    const next = this.after(entry.id);
    const changes = this.commit(commands) as Record<string, any>[] | null;
    if (!changes) return this.say(currentToolNote()?.text ?? (this.ed.refusal || t('the change was refused')), true);
    const id = changes[0]?.id;
    if (id) this.ed.select(this.ed.selectionFrom(commands[0]!.op === 'sensor.add' ? { src: id } : { uid: id }));
    const name = room && this.ed.raw.floors?.flatMap((f: any) => f.rooms ?? []).find((r: any) => String(r.key) === room)?.name;
    const done = name ? t('Placed {name} in {room}.', { name: entry.name, room: name }) : t('Placed {name}.', { name: entry.name });
    if (next) this.arm(next, done);
    else { this.armedId = null; this.say(`${done} ${t('All devices are placed or skipped.')}`); this.render(); }
  }

  /** The rooms (for a contact: the doors without one) a device can be put in without pointing. */
  private targets(entry: GuideEntry): Target[] {
    const out: Target[] = [];
    for (const f of this.ed.raw?.floors ?? []) {
      if (isRoofLevel(f)) continue;
      const floor = String(f.id), level = String(f.name ?? f.id);
      if (entry.kind === 'contact') {
        let n = 0;
        for (const w of f.walls ?? []) for (const o of w?.openings ?? []) {
          if (String(o?.type ?? 'window') !== 'door' || !Array.isArray(w.from) || !Array.isArray(w.to)) continue;
          n++;
          if (o.door?.entity ?? o.entity) continue;
          const dx = w.to[0] - w.from[0], dy = w.to[1] - w.from[1], len = Math.hypot(dx, dy) || 1;
          const mid = +(o.offset ?? 0) + +(o.width ?? 0.9) / 2;
          const at: P = [w.from[0] + dx / len * mid, w.from[1] + dy / len * mid];
          const sides = [1, -1].map((s) => roomAt(f, [at[0] - dy / len * 0.3 * s, at[1] + dx / len * 0.3 * s])).filter(Boolean);
          const beside = sides.map((r: any) => String(r.name ?? r.key)).join(' / ');
          out.push({ floor, room: String(sides[0]?.key ?? ''), at, label: `${level}: ${o.door?.name ?? t('Door {n}', { n })}${beside ? ` (${beside})` : ''}` });
        }
      } else for (const r of f.rooms ?? []) {
        const at = freeSpot(f, r);
        if (at) out.push({ floor, room: String(r.key), at, label: `${level}: ${r.name ?? r.key}` });
      }
    }
    return out;
  }

  // --- drawing the list ----------------------------------------------------------------------------
  private say(text: string, bad = false): void {
    if (!this.status) return;
    this.status.textContent = text;
    this.status.classList.toggle('bad', bad);
  }

  private render(): void {
    if (!this.section || !this.visible) return;
    const focused = this.section.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    const key = focused?.dataset.entry ? `[data-entry="${CSS.escape(focused.dataset.entry)}"]` : focused?.dataset.k ? `[data-k="${focused.dataset.k}"]` : null;
    const kept = this.body.querySelector('details')?.open ?? false;
    this.body.replaceChildren(...this.content());
    const details = this.body.querySelector('details');
    if (details) details.open = kept;
    if (key) this.body.querySelector<HTMLElement>(key)?.focus({ preventScroll: true });
  }

  private content(): (Node | string)[] {
    const button = (label: string, key: string, onclick: () => void) => {
      const b = h('button', { type: 'button', 'data-k': key }, label);
      b.onclick = onclick;
      return b;
    };
    if (this.problem === 'loading') return [h('p', { class: 'sub' }, t('Reading Home Assistant…'))];
    if (this.problem === 'not-configured') return [
      h('p', {}, t('Connect Home Assistant to see which of its devices are not on the plan yet.')),
      button(t('Home Assistant settings…'), 'settings', () => void openHaSettings()),
    ];
    if (this.problem) return [
      h('p', { class: 'err' }, this.problem === 'auth' ? t('Home Assistant refused the access token. Check it in the settings.') : t('Could not reach Home Assistant.')),
      button(t('Try again'), 'refresh', () => void this.fetch(true)),
      button(t('Home Assistant settings…'), 'settings', () => void openHaSettings()),
    ];
    const g = this.guide();
    if (!g) return [h('p', { class: 'sub' }, t('Open a house first.'))];
    const out: (Node | string)[] = [];
    const progress = t('{n} of {total} placed', { n: g.placed.length, total: g.total });
    out.push(h('p', { class: 'guide-progress' }, progress), h('progress', { max: String(g.total || 1), value: String(g.placed.length), 'aria-label': progress }));
    if (this.snapshot!.stale) out.push(h('p', { class: 'sub' }, t('Home Assistant is not answering: the list is as last read.')));
    const cap = this.snapshot!.capabilities?.devices?.status;
    if (cap && cap !== 'available') out.push(h('p', { class: 'sub' }, t('Home Assistant did not give its device list, so each entity is listed on its own.')));

    const armed = this.entry(this.armedId);
    if (!armed) this.armedId = null;
    if (armed) out.push(this.card(armed, button));
    else if (g.queue.length) out.push(h('p', { class: 'sub' }, t('Choose a device, then click where it goes on the plan or in 3D.')));
    else out.push(h('p', {}, g.total ? t('All devices are placed or skipped.') : t('Home Assistant has no devices to place.')));

    const item = (e: GuideEntry) => {
      const b = h('button', { type: 'button', 'data-entry': e.id, 'aria-pressed': String(e.id === this.armedId) },
        h('span', { class: 'guide-name' }, e.name), h('span', { class: 'sub' }, t(KINDS[e.kind]) + (e.unavailable ? ` · ${t('unavailable')}` : '')));
      b.onclick = () => this.arm(e);
      return b;
    };
    for (const [name, entries] of this.groups(g)) {
      out.push(h('h4', {}, name), h('ul', { class: 'guide-list', 'aria-label': name }, ...entries.map((e) => h('li', {}, item(e)))));
    }
    if (g.skipped.length) {
      const rows = g.skipped.map((e) => {
        const back = button(t('Bring back'), 'back', () => void this.setSkip(e, false));
        back.setAttribute('aria-label', t('Bring back {name}', { name: e.name }));
        return h('li', { class: 'guide-skipped' }, h('span', {}, e.name), back);
      });
      out.push(h('details', {}, h('summary', { 'data-k': 'skipped' }, t('Skipped ({n})', { n: g.skipped.length })), h('ul', { class: 'guide-list' }, ...rows)));
      if (!this.ed.source?.example) out.push(h('p', { class: 'sub' }, t('Skipped devices are remembered until the page is reloaded.')));
    }
    out.push(h('div', { class: 'actions' }, button(t('Read Home Assistant again'), 'refresh', () => void this.fetch(true))));
    return out;
  }

  private card(entry: GuideEntry, button: (label: string, key: string, onclick: () => void) => HTMLElement): HTMLElement {
    const targets = this.targets(entry);
    const suggested = targets.findIndex((x) => x.floor === entry.suggest?.floor && x.room === entry.suggest?.room);
    const fallback = Math.max(0, suggested >= 0 ? suggested : targets.findIndex((x) => x.floor === this.ed.floorId));
    const select = h('select', { 'data-k': 'target' }) as HTMLSelectElement;
    for (const [i, x] of targets.entries()) select.add(new Option(x.label, String(i)));
    const chosen = targets.findIndex((x) => x.label === this.targetChoice);
    select.value = String(chosen >= 0 ? chosen : fallback);
    select.onchange = () => { this.targetChoice = targets[+select.value]!.label; };
    const where = entry.kind === 'contact' ? t('Or choose the door') : t('Or choose the room');
    return h('div', { class: 'guide-card', role: 'group', 'aria-label': entry.name },
      h('strong', {}, entry.name), h('div', { class: 'sub' }, [t(KINDS[entry.kind]), entry.manufacturer, entry.model, entry.entity].filter(Boolean).join(' · ')),
      ...(targets.length ? [h('label', {}, where, select), button(t('Place there'), 'place', () => {
        const x = targets[+select.value]!;
        const i = (this.ed.raw.floors ?? []).findIndex((f: any) => String(f.id) === x.floor);
        if (i >= 0 && i !== this.ed.floorIndex) this.setFloor(i);
        this.place(x.at, x.floor);
      })] : [h('div', { class: 'sub' }, entry.kind === 'contact' ? t('No door without a contact.') : t('No rooms yet: click on the drawing.'))]),
      button(t('Skip'), 'skip', () => void this.setSkip(entry, true)),
      button(t('Stop placing'), 'stop', () => this.stop()));
  }
}

/** Why a device cannot go there, in the editor's words. */
function refusal(e: unknown): string {
  if (!(e instanceof PlaceError)) return (e as Error).message;
  switch (e.reason) {
    case 'floor': return t('This goes on a floor, not in the garden.');
    case 'no-room': return t('There is no room there. Click inside a room.');
    case 'no-door': return t('There is no door there. Click on the door the contact is on.');
    case 'window': return t('That is not a door. A window\'s contact is written in the house file by hand for now.');
    case 'has-contact': return t('That door already has a contact.');
    case 'has-temperature': return t('That room already has a temperature sensor.');
    case 'has-humidity': return t('That room already has a humidity sensor.');
  }
}

/** A point inside the room, its middle when nothing stands there. */
function freeSpot(floor: any, room: any): P | null {
  const shape = roomShape(room);
  if (!shape) return null;
  let candidates: P[];
  if ('rects' in shape) {
    const [r] = [...shape.rects].sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]));
    candidates = [[(r![0] + r![2]) / 2, (r![1] + r![3]) / 2]];
  } else {
    const ps = shape.points, mid: P = [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length];
    candidates = [mid, ...ps.map((p, i): P => { const q = ps[(i + 2) % ps.length]!; return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; })];
  }
  const taken: P[] = ['lamps', 'devices', 'motion', 'leaks', 'power'].flatMap((list) => (floor[list] ?? []).flatMap((x: any) => x?.points ?? (x?.at ? [x.at] : [])));
  const inside = candidates.filter((p) => roomAt(floor, p) === room);
  for (const c of inside) for (const [dx, dy] of [[0, 0], [0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4], [0.4, 0.4], [-0.4, -0.4], [0.8, 0], [-0.8, 0]]) {
    const p: P = [c[0] + dx!, c[1] + dy!];
    if (roomAt(floor, p) === room && !taken.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.25)) return p;
  }
  return inside[0] ?? null;
}

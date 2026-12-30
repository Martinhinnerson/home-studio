// Search (#427, #752): Ctrl/⌘+K or the field "Search or run a command" in the top bar. A typed phrase ("lamps in the kitchen") shows
// how it was read, asks when it is ambiguous, and lists the matches; choosing one selects it and brings it into view.
// Rule-based matching (core/spatial-filter.ts, English and Swedish words): no AI, nothing is sent anywhere. The same
// box is the command palette (#217): matching commands are listed first (command-box.ts), ">" shows commands only.
// Below them, things of the house by kind (#331, house-search.ts): what the phrase finds and what its words name.
import { saidIn } from '../core/display-units.ts';
import { commandSection, type CommandSource } from './command-box.ts';
import { addCollection, newId, savedFind } from './collection-data.ts';
import { collectionsOf } from '../core/collections.ts';
import { houseElements, parseQuery, runFilter, type Element, type Filter, type Match, type Parsed, type Question } from '../core/spatial-filter.ts';
import { questionKey, settle, type Ask } from './find-query.ts';
import { roomsToIsolate } from './room-isolation.ts';
import { isolateRoom } from './room-view.ts';
import { elementName, floorName, haStates, hiddenRef, placeOf, roomName, setHooks, showEntry, showMany, usesStates, type FindHooks } from './find-select.ts';
import { haEntities } from './ha-data.ts';
import { haveSwedish, swedishComing } from './lang/pack.ts';
import { buildIndex, grouped, GROUPS, search, type Found, type GroupKey, type Index } from './house-search.ts';
import { docHouse } from './tool-roof.ts';
import type { Kind } from './command-places.ts';
import type { Editor } from './editor.ts';
import type { House } from '../core/spec.ts';
import { h } from './panel.ts';
import { leaveHouseSettings } from './house-settings-ways.ts';
import { t, tn } from './i18n.ts';
import { safeBox } from './safe-area.ts';

const HANDFUL = 5;  // rows of a group before "Show all"
const MANY = 100;   // rows of a group at most; "Select all" still takes every match

const KINDS: Record<string, string> = {
  window: t('Windows'), door: t('Doors'), opening: t('Openings'), lamp: t('Lamps'), sensor: t('Sensors'), room: t('Rooms'), device: t('Devices'),
  furniture: t('Furniture'), outdoor: t('Outdoor things'), temperature: t('Temperature sensors'), humidity: t('Humidity sensors'),
  motion: t('Motion sensors'), leak: t('Leak sensors'), smoke: t('Smoke alarms'),
};
const DIRS: Record<string, string> = { N: t('north'), NE: t('northeast'), E: t('east'), SE: t('southeast'), S: t('south'), SW: t('southwest'), W: t('west'), NW: t('northwest') };
const STATE: Record<string, string> = { open: t('open|state'), closed: t('closed|state'), on: t('on|state'), off: t('off|state'), unavailable: t('unavailable|state'), available: t('available|state') };
const ASKS: Record<Ask, string> = {
  floor: t('Which floor?'), room: t('Which room?'), near: t('Near what?'), thing: t('Near which one?'), direction: t('Which direction?'),
  rooms: t('“With” and “without” ask about rooms'), what: t('This part cannot be settled. Say it another way.'),
};

/** The filter in the app's words, one chip per part. */
export function understood(ed: Editor, f: Filter, els: Element[]): string[] {
  const named = (id: string) => { const e = els.find((x) => x.id === id); return !e ? id : e.kind === 'room' ? e.name : elementName(ed, e); };
  const parts = (x: Filter): string[] => [
    ...(x.kind ? [x.kind.map((k) => KINDS[k] ?? k.replace(/_/g, ' ')).join(', ')] : []),
    ...(x.room ? [t('Room: {name}', { name: x.room.map((r) => roomName(els, r)).join(', ') })] : []),
    ...(x.floor ? [t('Floor: {name}', { name: x.floor.map((r) => floorName(ed, r)).join(', ') })] : []),
    ...(x.facing ? [t('Facing {dir}', { dir: DIRS[x.facing.dir]! })] : []),
    ...(x.state ? [t('State: {state}', { state: x.state.map((s) => STATE[s]!).join(', ') })] : []),
    ...(x.place ? [x.place === 'outside' ? t('Outside') : x.place === 'inside' ? t('Inside') : t('On the façade')] : []),
    ...(x.name ? [t('Named {name}', { name: x.name.join(', ') })] : []),
    ...(x.near ? [saidIn(t('Within {distance} m of {what}', { distance: x.near.distance ?? 2, what: x.near.target === 'entrance' ? t('the entrance') : named(x.near.target) }), [[x.near.distance ?? 2, x.near.distance ?? 2]])] : []),
    ...(x.with ? [t('Rooms with: {what}', { what: parts(x.with).join(', ') })] : []),
    ...(x.without ? [t('Rooms without: {what}', { what: parts(x.without).join(', ') })] : []),
  ];
  return parts(f);
}

class FindBox {
  private box: HTMLElement | null = null;
  private opener: HTMLElement | null = null;
  private input!: HTMLInputElement;
  private out!: HTMLElement;
  private answers = new Map<string, string>();
  private skipUnknown = false;
  private naming = false;
  private found: Element[] = [];
  private text = '';
  private status!: HTMLElement;
  private full = new Set<GroupKey>();        // groups shown in full
  private matched = false;                   // the phrase itself found something
  private kept = new WeakMap<House, { els: Element[]; index?: Index; swedish?: boolean }>();     // per version of the house
  private haAsked = false;
  private haNames = new Map<string, string>();
  commands: CommandSource | null = null;
  private kind: Kind | null = null;          // the kind of commands opened from the empty box
  private field = document.getElementById('find-button');

  constructor(private ed: Editor) {
    ed.on((what) => { if (what === 'doc' && this.box) this.run(); });
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); this.open(); }
    }, true);
    if (this.field) this.field.onclick = () => (this.box ? this.close() : this.open());
    window.addEventListener('resize', () => this.place());
  }

  /** `text`: what to look for; without it the box has what was typed last. */
  open(text?: string): void {
    if (document.querySelector('dialog[open]:not(#house-settings), #help')) return;
    leaveHouseSettings();                                  // what it finds is reached from the drawing (#868)
    if (document.body.classList.contains('rendering')) this.commands?.leaveRender();      // what it lists is the editor's
    if (text !== undefined) { this.text = text; if (this.box) { this.input.value = text; this.run(); } }
    const from = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (this.box) {      // back into it from elsewhere (#735): closing returns there
      if (!this.box.contains(from)) this.opener = from;
      this.input.focus();
      return this.input.select();
    }
    this.opener = from;
    this.kind = null;
    this.input = h('input', { type: 'search', id: 'find-input', autocomplete: 'off', spellcheck: 'false',
      placeholder: t('Lamps in the kitchen, or a command'), 'aria-label': t('Search or run a command'), 'aria-controls': 'find-out' }) as HTMLInputElement;
    this.input.value = this.text;
    this.input.oninput = () => { this.text = this.input.value; this.kind = null; this.answers.clear(); this.full.clear(); this.skipUnknown = this.naming = false; this.run(); };
    const close = h('button', { type: 'button', id: 'find-close' }, t('Close'));
    close.onclick = () => this.close();
    this.out = h('div', { id: 'find-out' });
    this.status = h('p', { class: 'sr-only', role: 'status' });
    this.box = h('div', { id: 'find', role: 'dialog', 'aria-label': t('Search or run a command') }, h('div', { class: 'find-head' }, this.input, close), this.status, this.out);
    // the editor's one-letter keys stay quiet while the box has the focus
    this.box.addEventListener('keydown', (e) => this.key(e));
    document.body.append(this.box);
    this.field?.setAttribute('aria-expanded', 'true');
    this.place();
    this.run();
    this.input.select();
    this.commands?.opened(() => { if (this.box && document.activeElement === this.input) this.run(); });
  }

  /** Under the field it belongs to, inside the window. */
  private place(): void {
    if (!this.box) return;
    const f = this.field?.getBoundingClientRect(), w = this.box.offsetWidth, safe = safeBox();
    const middle = f?.width ? f.left + f.width / 2 : (safe.left + safe.right) / 2;
    this.box.style.left = `${Math.round(Math.max(safe.left + 8, Math.min(safe.right - w - 8, middle - w / 2)))}px`;
    this.box.style.top = `${Math.round((f?.width ? f.bottom : 46) + 8)}px`;
  }

  /** A kind of commands, or null: back to all kinds. The keyboard goes to its first row. */
  private openKind(kind: Kind | null): void {
    const was = this.kind;
    this.kind = kind;
    this.run();
    this.out.scrollTop = 0;
    const to = kind ? this.out.querySelector<HTMLElement>('.cmd-row') : this.out.querySelector<HTMLElement>(`.cmd-kind[data-kind="${was}"]`);
    (to ?? this.input).focus({ preventScroll: !!kind });
  }

  /** `toRun`: a command is about to run, so the focus must be somewhere it can stay. */
  close(toRun = false): void {
    if (!this.box) return;
    // a focus that is somewhere else on the page stays where it is
    const had = this.box.contains(document.activeElement) || document.activeElement === document.body, was = this.opener;
    const o = was && !was.isConnected && was.id ? document.getElementById(was.id) : was;      // the panel was drawn again
    this.box.remove();
    this.box = null;
    this.field?.setAttribute('aria-expanded', 'false');
    if (!had) return;
    // a field or something gone by now is no place to leave the keyboard when a command runs
    const stays = !!o?.isConnected && o !== document.body && o.getClientRects().length > 0 && !(toRun && o.matches('input, select, textarea'));
    // nowhere to go back to: the drawing, not the top of the page (#735)
    (stays ? o : this.ed.vp.renderer.domElement).focus({ preventScroll: true });
  }

  /** Escape with the focus outside the box (#735): closes it. False: not open, or the key is a dialog's or a filled search field's. */
  escape(e: KeyboardEvent): boolean {
    const at = e.target as HTMLElement;
    if (!this.box || e.defaultPrevented || at.closest?.('dialog, [role=dialog], [role=alertdialog]')) return false;
    if (at instanceof HTMLInputElement && at.type === 'search' && at.value) return false;
    e.preventDefault();
    this.close();
    return true;
  }

  private key(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey) return;
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); return this.close(); }
    const rows = [...this.out.querySelectorAll<HTMLButtonElement>('.cmd-back, .cmd-row, .cmd-kind, .find-row, .find-more')];
    const at = document.activeElement as HTMLElement | null;
    const pin = at?.classList.contains('cmd-pin') ? at : null;
    const i = rows.indexOf((pin ? pin.previousElementSibling : at) as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = i < 0 ? (e.key === 'ArrowDown' ? 0 : -1) : i + (e.key === 'ArrowDown' ? 1 : -1);
      (next < 0 ? this.input : rows[Math.min(next, rows.length - 1)])?.focus();
    } else if ((e.key === 'Home' || e.key === 'End') && i >= 0) {
      e.preventDefault();
      rows[e.key === 'Home' ? 0 : rows.length - 1]!.focus();
    } else if (e.key === 'ArrowRight' && at?.classList.contains('cmd-kind')) { e.preventDefault(); at.click(); }
    else if (this.kind && ((e.key === 'ArrowLeft' && i >= 0 && !pin) || (e.key === 'Backspace' && !this.input.value))) { e.preventDefault(); this.openKind(null); }
    else if (e.key === 'ArrowRight' && at?.classList.contains('cmd-row')) { e.preventDefault(); (at.nextElementSibling as HTMLElement).focus(); }
    else if (e.key === 'ArrowLeft' && pin) { e.preventDefault(); (pin.previousElementSibling as HTMLElement).focus(); }
    else if (e.key === 'Enter' && e.target === this.input) {
      e.preventDefault();
      this.out.querySelector<HTMLButtonElement>('[data-enter]')?.click();
    }
  }

  private button(label: string, fn: () => void, attrs: Record<string, string> = {}): HTMLButtonElement {
    const b = h('button', { type: 'button', ...attrs }, label) as HTMLButtonElement;
    b.onclick = fn;
    return b;
  }

  /** Choosing a thing takes up the Select tool: not while something is being drawn or dragged (#751). */
  private held(): boolean {
    if (!this.commands?.busy()) return false;
    this.ed.toast(t('Finish or cancel what you are drawing first'));
    return true;
  }

  private note(text: string, cls = 'find-note'): void { this.out.append(h('p', { class: cls }, text)); }

  private run(): void {
    if (!this.box) return;
    this.out.replaceChildren();
    this.found = [];
    this.matched = false;
    const total = this.fill();
    // what Enter takes: a command named by what was typed, else what the phrase found, else the first command, else the first thing
    const first = (q: string) => this.out.querySelector<HTMLElement>(q);
    const enter = first('.cmd-row[data-strong]:not([aria-disabled])') ?? (this.matched ? first('.find-row') : null) ?? first('.cmd-row') ?? first('.find-row');
    if (enter && this.text.trim()) enter.dataset.enter = '';
    const said = [...this.out.querySelectorAll('.find-none, .find-question > p')].map((x) => x.textContent);
    this.status.textContent = this.text.trim() ? [...said, ...(total ? [tn(total, '{n} result', '{n} results')] : [])].join(' ') : '';
  }

  /** The list for what is typed; how many results it has. */
  private fill(): number {
    const text = this.text.trim(), only = text.startsWith('>');
    const commands = this.commands ? commandSection(this.commands, only ? text.slice(1).trim() : text, only, {
      close: () => this.close(true),
      redraw: () => this.run(),
      kind: this.kind,
      open: (kind) => this.openKind(kind),
    }) : null;
    if (commands) this.out.append(...commands.nodes);
    const actions = commands?.count ?? 0;
    if (only) { if (!actions) this.note(t('No matches.'), 'find-note find-none'); return actions; }
    if (!this.ed.doc) return actions;
    const house = docHouse(this.ed);
    if (!house) { this.note(t('The house file has an error. Fix it or undo first.')); return actions; }
    if (!text) { if (!this.kind) this.note(t('Type to find a thing in the house (“lamps in the kitchen”) or anything the editor can do. Start with > for commands only.')); return actions; }
    const kept = this.kept.get(house) ?? { els: houseElements(house, this.ed.raw) };
    this.kept.set(house, kept);
    const els = kept.els;
    this.askHa();
    // things are found by their Swedish names too, once those are here (#910)
    const waits = swedishComing(this, () => { if (this.box && document.activeElement === this.input) this.run(); });
    if (kept.swedish !== haveSwedish()) { kept.index = undefined; kept.swedish = haveSwedish(); }
    const index = kept.index ??= buildIndex(house, this.ed.raw, els, this.haNames);
    // #345: "isolate kitchen", or a room's name: show only that room
    const rooms = roomsToIsolate(text, house.floors.flatMap((f) => f.rooms.map((r) => ({ src: r.src, name: String(r.name || r.key), floor: f.name }))));
    if (rooms.rooms.length) this.out.append(h('div', { class: 'find-actions' }, ...rooms.rooms.slice(0, 12).map((r) => this.button(
      house.floors.length > 1 ? t('Isolate room {name} · {floor}', { name: r.name, floor: r.floor }) : t('Isolate room {name}', { name: r.name }),
      () => { if (this.held()) return; const room = this.ed.selectionFrom({ src: r.src }); this.close(); if (room) isolateRoom(this.ed, room); }, { 'data-isolate': r.src }))));
    if (rooms.asked) { if (!rooms.rooms.length) this.note(t('No matches.'), 'find-note find-none'); return actions + rooms.rooms.length; }

    const words = search(index, text);
    const parsed: Parsed = parseQuery(text, house, this.ed.raw, els);
    const { filter, open } = settle(parsed, this.answers, els, house.floors.map((f) => f.id));
    const chips = understood(this.ed, filter, els);
    const unread = parsed.unknown.length > 0 && !this.skipUnknown;
    const asks = open.some((x) => x.q.options.length);
    const understoodIt = (chips.length > 0 || asks) && !unread;
    // a name the phrase rules do not read ("blue", a material, an entity): the words alone
    if (words.length && (!understoodIt || (open.length && !chips.length))) return actions + this.list(words);
    if (chips.length) this.out.append(h('div', { class: 'find-chips' }, h('span', {}, t('Understood as:')), ...chips.map((c) => h('span', { class: 'find-chip' }, c))));
    // a command's name is no failed search
    if (!chips.length && !asks) { if (!actions) this.note(waits ? t('Searching…') : t('Nothing in that was understood. Try a kind of thing, a room or a floor.'), 'find-note find-none'); return actions; }
    for (const x of open) this.question(x.q, x.ask, els);
    if (unread) {
      this.note(waits ? t('Searching…') : t('Not understood: {words}', { words: parsed.unknown.join(', ') }), 'find-note find-none');
      if (chips.length && !open.length) this.out.append(this.button(t('Search without those words'), () => { this.skipUnknown = true; this.run(); this.input.focus(); }, { id: 'find-skip' }));
      return actions;
    }
    if (open.length) return actions;
    return actions + this.results(filter, house, els, text, index, words);
  }

  private askHa(): void {
    if (this.haAsked) return;
    this.haAsked = true;
    void haEntities().then((snapshot) => {
      if (!snapshot?.entities.length) return;
      this.haNames = new Map(snapshot.entities.map((e) => [e.entity_id, e.name]));
      this.kept = new WeakMap();
      if (this.box && document.activeElement === this.input) this.run();
    });
  }

  /** One section per kind, the best first; how many results there are. */
  private list(found: Found[]): number {
    for (const { key, rows } of grouped(found)) {
      const all = this.full.has(key), shown = rows.slice(0, all ? MANY : HANDFUL), id = `find-group-${key}`;
      const section = h('div', { class: 'find-list', role: 'group', 'aria-labelledby': id, 'data-group': key }, h('h4', { id }, t(GROUPS[key])));
      for (const { entry: e } of shown) {
        const row = this.button('', () => { if (this.held()) return; this.close(); showEntry(this.ed, e); }, { class: 'find-row', 'data-id': e.id });
        const small = [e.entity && e.entity !== e.title ? e.entity : '', e.material ? t('Where used') : e.place, hiddenRef(this.ed, e.ref) ? t('Hidden|result') : ''];
        row.append(h('span', {}, e.title), h('small', {}, small.filter(Boolean).join(' · ')));
        section.append(row);
      }
      if (!all && rows.length > HANDFUL) section.append(this.button(t('Show all {n}', { n: rows.length }), () => {
        this.full.add(key);
        this.run();
        this.out.querySelectorAll<HTMLButtonElement>(`[data-group="${key}"] .find-row`)[HANDFUL]?.focus();
      }, { class: 'find-more', 'aria-label': `${t('Show all {n}', { n: rows.length })}: ${t(GROUPS[key])}` }));
      else if (rows.length > MANY) section.append(h('p', { class: 'find-note' }, t('{n} more are not listed.', { n: rows.length - MANY })));
      this.out.append(section);
    }
    return found.length;
  }

  private question(q: Question, ask: Ask, els: Element[]): void {
    const group = h('div', { class: 'find-question', role: 'group', 'aria-label': ASKS[ask] }, h('p', {}, ask === 'what' ? ASKS[ask] : `${ASKS[ask]} (“${q.term}”)`));
    for (const o of ask === 'what' ? [] : q.options) {
      const e = els.find((x) => x.id === o);
      const label = o === 'entrance' ? t('The entrance') : o === 'rooms' ? t('Look at rooms') : ask === 'floor' ? floorName(this.ed, o) : ask === 'direction' ? DIRS[o]!
        : e ? `${e.kind === 'room' ? e.name : elementName(this.ed, e)} · ${placeOf(this.ed, els, e) || floorName(this.ed, e.floor)}` : o;
      group.append(this.button(label, () => { this.answers.set(questionKey(q), o); this.run(); this.input.focus(); }, { 'data-option': o }));
    }
    this.out.append(group);
  }

  private results(filter: Filter, house: House, els: Element[], text: string, index: Index, words: Found[]): number {
    const states = usesStates(filter) ? haStates(() => this.run()) : undefined;
    let rows: Match[];
    try { rows = runFilter(filter, house, this.ed.raw, states, els).rows; } catch (e) {
      // "which entrance?" comes from running: the options become the next question
      const options = (e as { options?: string[] }).options;
      if (options?.length && filter.near?.target === 'entrance') this.question({ term: t('the entrance'), message: 'entrance', options }, 'thing', els);
      else this.note(filter.near?.target === 'entrance' ? t('The house has no entrance door to search near.') : (e as Error).message, 'find-note find-none');
      return 0;
    }
    if (usesStates(filter) && !states) this.note(t('States come from Home Assistant, and there is no connection: nothing matches a state.'));
    if (filter.kind?.includes('lamp') && filter.decorative === undefined) {
      const left = runFilter({ ...filter, decorative: true }, house, this.ed.raw, states, els).total;
      if (left) this.note(tn(left, '{n} decorative light is left out.', '{n} decorative lights are left out.'));
    }
    const byId = new Map(els.map((e) => [e.id, e] as const));
    this.found = rows.map((r) => byId.get(r.id)!);
    this.matched = rows.length > 0;
    // what the words name and the phrase cannot reach (a material, a roof, a name); a filter on state or place is exact
    const exact = !!(filter.state || filter.facing || filter.near || filter.place || filter.with || filter.without) || this.answers.size > 0;
    const matched = new Set(rows.map((r) => r.id)), scored = new Map(words.map((w) => [w.entry.id, w]));
    const extra = exact ? [] : words.filter((w) => !matched.has(w.entry.id) && (w.named || !byId.has(w.entry.id)));
    if (!rows.length) {
      if (!extra.length) this.note(t('No matches.'), 'find-note find-none');
      return this.list(extra);
    }
    this.out.append(h('p', { class: 'find-count' }, tn(rows.length, '{n} match', '{n} matches')));
    const actions = h('div', { class: 'find-actions' },
      this.button(t('Select all'), () => { if (this.held()) return; const all = this.found; this.close(); showMany(this.ed, all); }, { id: 'find-all' }),
      this.button(t('Save as collection'), () => { this.naming = true; this.run(); (this.out.querySelector('#find-name') as HTMLInputElement | null)?.select(); }, { id: 'find-save' }));
    this.out.append(actions);
    if (this.naming) this.out.append(this.nameForm(filter, text));
    return this.list([...rows.flatMap((r) => { const entry = index.byId.get(r.id); return entry ? [{ entry, score: scored.get(r.id)?.score ?? 0, named: true, guess: false }] : []; }), ...extra]);
  }

  private nameForm(filter: Filter, text: string): HTMLElement {
    const name = h('input', { type: 'text', id: 'find-name', 'aria-label': t('Collection name') }) as HTMLInputElement;
    name.value = text.slice(0, 1).toUpperCase() + text.slice(1);
    const form = h('form', { class: 'find-name' }, name, h('button', { type: 'submit' }, t('Save|collection')));
    form.onsubmit = (ev) => {
      ev.preventDefault();
      const n = name.value.trim();
      if (!n) return name.focus();
      const members = this.found.map((e) => e.id);
      let saved = false;
      try {
        const id = newId(n, collectionsOf(this.ed.raw).map((c) => c.id));
        this.naming = false;
        saved = this.ed.edit((d) => addCollection(d, savedFind(id, n, filter, text, members)));
      } catch (e) { this.ed.toast((e as Error).message); }
      if (saved) { this.ed.toast(t('Saved “{name}”. It is listed under Contents ▸ Collections and follows the search.', { name: n })); this.input.focus(); }
    };
    return form;
  }
}

let box: FindBox | null = null;
export function initFind(ed: Editor, h: FindHooks): void {
  setHooks(h);
  box = new FindBox(ed);
}
export const openFind = (text?: string): void => box?.open(text);
export const escapeFind = (e: KeyboardEvent): boolean => box?.escape(e) ?? false;
/** The editor's commands, listed in the same box (main.ts gives them once everything they act on exists). */
export const useCommands = (source: CommandSource): void => { if (box) box.commands = source; };

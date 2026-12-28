// "Walk round and link" (#323): one thing at a time the person goes to it and works it by hand; Home Assistant says what
// changed, and that is what it could be. Only what the person confirms is linked, one undo step each. Nothing is ever
// sent to Home Assistant. Made for a phone: a sheet under the plan, which shows the thing. What could be what is
// core/walk-match.ts's. Works over the local server and inside Home Assistant's own panel.
import { Box3, Vector3 } from 'three';
import { modelFromHouse } from '../core/home-graph-model.ts';
import { listenTo, walkOp, WalkRound, walkTargets, type Offer, type Phase, type WalkDo, type WalkTarget } from '../core/walk-match.ts';
import { trimEntities } from '../ha/client.ts';
import { usedEntities, type HaSnapshot } from '../ha/match.ts';
import { inPanel, onPush, request } from '../ha/panel-channel.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { elements, floorName, showOne } from './find-select.ts';
import { haEntities, haStatus } from './ha-data.ts';
import { createHaLive, type HaLive } from './ha-live.ts';
import { createPanelLive } from './ha-panel-live.ts';
import { fetchFeatures } from './hosted.ts';
import { t, tn } from './i18n.ts';
import { h } from './panel.ts';
import { docHouse } from './tool-roof.ts';
import { thingWord } from './twin-words.ts';

const DO: Record<WalkDo, () => string> = {
  light: () => t('Switch it on, or off if it is on.'), open: () => t('Open it, then close it.'), motion: () => t('Walk past it.'), wet: () => t('Touch it with something damp.'),
  play: () => t('Start or pause something on it.'), run: () => t('Switch it on, or off if it is on.'), climate: () => t('Switch it on or off.'), use: () => t('Switch it on or off, or change something on it.'),
};
const MOST_CHARS = 12_000, MOST = 500;      // the stream's address names every entity it follows

/** Whether there is a Home Assistant to listen to here: its own panel, or a server that can reach one. */
export const canWalk = (): Promise<boolean> => (inPanel() ? Promise.resolve(true) : fetchFeatures().then(async (r) => r.ok && (await r.json()).ha === true).catch(() => false));

async function readEntities(): Promise<HaSnapshot | null> {
  if (!inPanel()) return (await haStatus())?.configured ? haEntities(true) : null;
  const ask = (type: string) => request<any[]>('ws', { msg: { type } }, 20_000);
  try {
    const [states, areas, devices, registry] = await Promise.all(['get_states', 'config/area_registry/list', 'config/device_registry/list', 'config/entity_registry/list'].map(ask));
    return trimEntities(states!, areas!, devices!, registry!);
  } catch { return null; }
}

let root: HTMLElement | null = null;

export function openWalkLink(ed: Editor, o: { connect?: () => void } = {}): void {
  if (root) { root.querySelector<HTMLElement>('button')?.focus(); return; }
  if (!ed.doc || ed.error) return ed.toast(t('Open a house first.'));
  const session = ed.session, opener = document.activeElement as HTMLElement | null;
  let ha: HaSnapshot | null = null, reading = true, live: HaLive | null = null, wake: { release(): Promise<void> } | null = null;
  let round: WalkRound | null = null, current: string | undefined, here: string | undefined, broken = true, drawn = '', moving = false;
  let linked = 0, last: { said: string; after: string } | null = null;
  const skipped = new Set<string>(), restless = new Map<string, number>();

  const button = (text: string, act: string, fn: () => void, cls = '') => {
    const b = h('button', { type: 'button', 'data-act': act, ...(cls ? { class: cls } : {}) }, text) as HTMLButtonElement;
    b.onclick = fn;
    return b;
  };
  const status = h('p', { class: 'walk-status', role: 'status' }), body = h('div', { class: 'walk-body' });
  const close = () => {
    clearInterval(timer);
    live?.close();
    void wake?.release().catch(() => {});
    ed.off(onEditor);
    root?.remove();
    root = null;
    (opener?.isConnected && opener.getClientRects().length ? opener : document.querySelector<HTMLElement>('#panel-tabs [data-tab=house]'))?.focus();
  };
  root = h('section', { id: 'walk-link', tabindex: '-1', 'aria-label': t('Walk round and link') },
    h('header', {}, h('h2', {}, t('Walk round and link')), Object.assign(button('×', 'close', close, 'walk-close'), { ariaLabel: t('Close') })), body);
  root.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); });      // the editor's one-key shortcuts stay out
  document.body.append(root);
  root.focus();

  // --- the things ---------------------------------------------------------------------------------------------------
  let things: WalkTarget[] = [], names = new Map<string, string>();
  const readThings = () => {
    const house = docHouse(ed);
    if (!house) return;
    const model = modelFromHouse(house, ed.raw, '');
    things = walkTargets(model.nodes, house.floors.map((f) => f.id), (src) => { try { const at = ed.selectionFrom({ src }); return at && ed.doc!.get(at.path); } catch { return undefined; } });
    names = new Map(model.nodes.map((n) => [n.id, thingWord(house, ed.raw, n)]));
  };
  const placeKey = (x: WalkTarget) => x.room ?? `floor:${x.floor}`;
  const placeName = (x: WalkTarget) => [x.roomName, floorName(ed, x.floor)].filter(Boolean).join(' · ');
  const target = () => things.find((x) => x.id === current);
  const used = () => new Set(usedEntities(ed.raw).keys());

  /** To this thing, or the next that is not passed over: in the same room first, then in the house's order. */
  function goTo(id?: string): void {
    const at = things.findIndex((x) => x.id === current), before = target(), open = things.filter((x) => !skipped.has(x.id) && x.id !== current);
    const next = id ? things.find((x) => x.id === id) : open.find((x) => placeKey(x) === here) ?? open.find((x) => things.indexOf(x) > at) ?? open[0];
    current = next?.id;
    if (next && before && placeKey(before) !== placeKey(next)) here = here === placeKey(next) ? here : undefined;
    round = null;
    if (next) show(next);
    listen();
    draw();
  }
  function show(x: WalkTarget): void {
    const el = elements(ed)?.els.find((e) => e.id === x.id);
    if (!el) return;
    moving = true;
    try { showOne(ed, el); } finally { moving = false; }
    if (!matchMedia('(max-width: 820px)').matches) return;
    // the sheet may grow to 58 % of a phone (walk-link.css): the thing stays in what is above that
    const [px, py] = el.at, z = ed.vp.floorZ(), cover = ed.vp.coverInsets(), below = ed.vp.el.getBoundingClientRect().bottom - innerHeight * 0.42;
    ed.vp.frame(new Box3(new Vector3(px - 2, py - 2, z), new Vector3(px + 2, py + 2, z + 1)), { ...cover, bottom: Math.max(cover.bottom, below) });
  }

  // --- listening ----------------------------------------------------------------------------------------------------
  /** Follow what the thing could be, linked ones too: those are said, not offered. */
  function listen(): void {
    const x = target();
    if (!x || !ha || here !== placeKey(x)) return;
    const ids: string[] = [];
    let chars = 0;
    for (const id of listenTo(x, ha.entities)) { if (ids.length >= MOST || (chars += id.length + 3) > MOST_CHARS) break; ids.push(id); }
    round = null;
    if (!ids.length) return;
    if (!live) {
      live = inPanel() ? createPanelLive({ request, onPush, always: [] }) : createHaLive({ always: [] });
      live.subscribe((e) => {
        if (e.status === 'disconnected' || (e.status === 'stale' && live?.reason === 'no-data')) broken = true;
        if (e.status !== 'live') return draw();
        const now = states();
        if (broken) {                                      // the first list, or the one after a break
          if (!Object.keys(e.changed).length) return;
          broken = false;
          if (round) round.rebase(now, Date.now()); else round = new WalkRound(now, Date.now());
        } else for (const [id, s] of Object.entries(e.changed)) round?.hear(id, s.state, Date.now());
        draw();
      });
    }
    live.setScope('', ids);                                // no house: this stream never allows control
    if (live.status === 'live') { broken = false; round = new WalkRound(states(), Date.now()); }
  }
  const states = () => Object.fromEntries(Object.entries(live?.snapshot() ?? {}).map(([id, s]) => [id, s.state]));
  const phase = (): Phase | 'away' | 'off' | 'none' => {
    const x = target();
    if (!x || here !== placeKey(x)) return 'away';
    if (ha && !listenTo(x, ha.entities).some((id) => !used().has(id))) return 'none';
    return !round || broken || live?.status === 'disconnected' ? 'off' : round.phase(Date.now());
  };

  // --- what the person decides ----------------------------------------------------------------------------------------
  /** One undo step of our own: what comes after it is decided here, not by the editor's news of it. */
  function change(op: Record<string, unknown>): boolean {
    moving = true;
    try { return ed.edit((d) => { applyCommands(d, [op as unknown as EditCommand]); }); } finally { moving = false; seen = ed.doc!.toString(); }
  }
  function link(x: WalkTarget, offer: Offer): void {
    const id = offer.entity.entity_id;
    if (used().has(id)) return;
    if (!change(walkOp(x, id))) return;
    // what changed as well, and was not it, may be something that changes by itself
    for (const other of round?.heard().keys() ?? []) if (other !== id) restless.set(other, (restless.get(other) ?? 0) + 1);
    linked++;
    last = { said: t('{thing} is linked to {name}.', { thing: names.get(x.id) ?? '', name: offer.entity.name }), after: ed.doc!.toString() };
    after();
  }
  const after = () => { readThings(); goTo(); root?.querySelector<HTMLElement>('.walk-card button')?.focus(); };
  const mark = (x: WalkTarget) => {
    const { entity: _, door: __, ...op } = walkOp(x, '') as Record<string, unknown>;
    if (!change({ ...op, ha: 'none' })) return;
    last = { said: t('{thing} is marked: it is not in Home Assistant.', { thing: names.get(x.id) ?? '' }), after: ed.doc!.toString() };
    after();
  };

  // --- drawing ------------------------------------------------------------------------------------------------------
  const stateWord = (x: WalkTarget, s: string) => (s === 'on' || s === 'off') ? (x.takes === 'contact' ? (s === 'on' ? t('open') : t('closed')) : s === 'on' ? t('on') : t('off')) : s;
  function offerRow(x: WalkTarget, offer: Offer, only: boolean): HTMLElement {
    const e = offer.entity, small = [e.entity_id, e.area, `${stateWord(x, offer.from)} → ${stateWord(x, offer.to)}`, offer.again ? t('changed both times') : '', offer.restless ? t('often changes by itself') : ''].filter(Boolean).join(' · ');
    return h('li', { 'data-entity': e.entity_id }, h('div', {}, h('strong', {}, e.name), h('small', {}, small)), button(only ? t('Yes, link it') : t('This one'), 'link', () => link(x, offer), only ? 'primary' : ''));
  }
  function card(x: WalkTarget, now: ReturnType<typeof phase>): HTMLElement {
    const box = h('div', { class: 'walk-card', 'data-phase': now });
    box.append(h('small', { class: 'walk-where' }, placeName(x)), h('strong', { class: 'walk-name' }, names.get(x.id) ?? ''));
    const again = () => { round?.again(Date.now()); draw(); }, skip = button(t('Skip'), 'skip', () => { skipped.add(x.id); goTo(); });
    const acts = h('div', { class: 'walk-acts' });
    const all = round && (now === 'heard' || now === 'settling') ? round.offers(x, ha!.entities, used(), restless) : [], offers = all.filter((f) => !f.used), taken = all.filter((f) => f.used);
    let said = '';
    if (now === 'away') {
      said = t('Go there. It is marked on the plan.');
      acts.append(button(t('I am there'), 'here', () => { here = placeKey(x); listen(); draw(); root?.querySelector<HTMLElement>('[data-act=skip]')?.focus(); }, 'primary'));
    } else if (now === 'off') said = live && live.connection !== 'connecting' ? t('No contact with Home Assistant right now. Listening goes on when it is back.') : t('Connecting to Home Assistant…');
    else if (now === 'none') said = t('Home Assistant has nothing unlinked that this could be.');
    else if (now === 'listening') said = `${DO[x.do]()} ${t('Listening…')}`;
    else if (now === 'settling') said = t('Something changed…');
    else if (now === 'timeout') {
      said = t('Nothing that this could be has changed in Home Assistant. Try once more, or skip it.');
      acts.append(button(t('Listen again'), 'again', again, 'primary'));
    } else if (offers.length) {
      said = offers.length === 1 ? t('This changed. Is it the one?') : t('Several things changed at the same time. Which one is it? If you are not sure, work it once more.');
      box.append(h('ul', { class: 'walk-offers' }, ...offers.slice(0, 8).map((f) => offerRow(x, f, offers.length === 1))));
      if (offers.length > 1) acts.append(button(t('Work it once more'), 'again', again, 'primary'));
      acts.append(button(offers.length === 1 ? t('No, listen again') : t('None of these'), 'reject', () => { round!.reject(Date.now()); draw(); }));
    } else {
      said = t('Only {list} changed, and that is linked to something else already.', { list: taken.map((f) => f.entity.name).join(', ') });
      acts.append(button(t('Listen again'), 'again', again, 'primary'));
    }
    status.textContent = said;
    acts.append(skip, button(t('Not in Home Assistant'), 'mark', () => mark(x)));
    box.children[1]!.after(status);
    box.append(acts);
    return box;
  }
  function list(): HTMLElement {
    const box = h('details', { class: 'walk-list' }) as HTMLDetailsElement;
    box.open = !!body.querySelector<HTMLDetailsElement>('.walk-list')?.open;
    box.append(h('summary', {}, tn(things.length, '{n} thing not linked', '{n} things not linked')));
    let at = '';
    for (const x of things) {
      if (at !== placeKey(x)) { at = placeKey(x); box.append(h('h3', {}, placeName(x))); }
      const b = button(names.get(x.id) ?? '', 'pick', () => { skipped.delete(x.id); goTo(x.id); }, 'walk-pick');
      if (x.id === current) b.setAttribute('aria-current', 'true');
      if (skipped.has(x.id)) b.append(h('small', {}, t('skipped')));
      box.append(b);
    }
    return box;
  }
  function draw(force = false): void {
    if (!root) return;
    const now = ha ? phase() : 'off', x = target();
    const key = JSON.stringify([reading, !!ha, current, now, now === 'off' && live?.connection, round ? [...round.heard()] : 0, things.length, skipped.size, linked, last?.said]);
    if (key === drawn && !force) return;
    drawn = key;
    const focused = (document.activeElement as HTMLElement | null)?.closest?.('#walk-link') ? (document.activeElement as HTMLElement).dataset.act : undefined;
    const out: HTMLElement[] = [];
    if (last) {
      const line = h('p', { class: 'walk-said' }, last.said + ' ');
      if (ed.doc?.toString() === last.after) line.append(button(t('Undo'), 'undo', () => { last = null; ed.undo(); }));
      out.push(line);
    }
    if (reading) { status.textContent = t('Reading Home Assistant…'); out.push(status); }
    else if (!ha) {
      status.textContent = t('There is no contact with Home Assistant.');
      out.push(status, h('div', { class: 'walk-acts' }, button(t('Try again'), 'retry', () => void read(), 'primary'), ...(o.connect ? [button(t('Home Assistant settings'), 'connect', () => { close(); o.connect!(); })] : [])));
    } else if (x) out.push(card(x, now), list());
    else {
      status.textContent = things.length ? t('The rest were skipped.') : linked ? tn(linked, 'All done. {n} thing was linked.', 'All done. {n} things were linked.') : t('Every lamp, door, window, sensor and device is linked, or marked as not in Home Assistant.');
      out.push(status, ...(things.length ? [h('div', { class: 'walk-acts' }, button(t('Go through the skipped ones'), 'rest', () => { skipped.clear(); goTo(); }, 'primary')), list()] : []));
    }
    if (linked) out.push(h('p', { class: 'walk-save' }, t('Save the house to keep the links.')));
    body.replaceChildren(...out);
    if (focused) (body.querySelector<HTMLElement>(`[data-act=${focused}]`) ?? body.querySelector<HTMLElement>('.walk-card button, button'))?.focus();
  }

  let seen = ed.doc.toString(), before: Phase | string = '';
  const onEditor = (what: string) => {
    if (ed.session !== session || !ed.doc) return close();
    if (what === 'selection' && !moving) {
      const src = ed.selected.length === 1 ? ed.selection?.src : undefined, x = src && things.find((y) => y.src === src);
      if (x && x.id !== current) { skipped.delete(x.id); goTo(x.id); }
    } else if (what === 'doc' && !moving && ed.doc.toString() !== seen) {
      seen = ed.doc.toString();
      readThings();
      if (!target()) goTo(); else draw(true);
    }
  };
  ed.on(onEditor);
  const timer = setInterval(() => {
    if (document.body.classList.contains('rendering')) return close();      // Live follows the house's own entities
    const now = ha ? phase() : '';
    if (now === 'settling' && before !== now) navigator.vibrate?.(60);
    before = now;
    draw();
  }, 250);
  async function read(): Promise<void> {
    reading = true;
    draw();
    const got = await readEntities();
    if (!root) return;
    reading = false;
    ha = got;
    if (ha) { readThings(); goTo(current); } else draw();
  }
  void (navigator as any).wakeLock?.request('screen').then((w: typeof wake) => { if (root) wake = w; else void w?.release(); }).catch(() => {});      // a phone in the hand stays lit
  void read();
}

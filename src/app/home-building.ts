// "Put the home in its building" (#917): the dialog of House settings ▸ Place on map ▸ The building your home is in. Three
// steps in one window: the building (clicked on the map of "Place on the map…", map-view.ts, or drawn by width and
// depth), the home's floor (the storeys from the side) and its place on that floor (one storey from above). Nothing is
// written until "Use this", which is one `site.set`: within, and geo when the place on the map changes. The home's own
// coordinates never change.
//
// Nothing is fetched before a yes (map-view.ts), and no coordinate is logged or put in a message.
import { buildingAt, geoOf, ringIn, type MapBuilding } from '../core/map-buildings.ts';
import { sizeOf } from '../core/map-fit.ts';
import { modelToLatLon, type SiteGeo } from '../core/geo.ts';
import { lenText } from '../core/display-units.ts';
import { placeLinks } from '../core/place-links.ts';
import { guessWithin, layHome, MOST_STOREYS, parseWithin, withinStoreys } from '../core/within.ts';
import { looksIn } from '../core/within-lay.ts';
import type { P2 } from '../core/spec.ts';
import { houseShape } from '../geom/house-outline.ts';
import { homeWindows } from '../geom/within.ts';
import { safeRelativePath } from '../io/project-deps.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, numberField, readNumber } from './controls.ts';
import type { Editor } from './editor.ts';
import { changeFor, drawn, fitOf, floorWords, outlineNow, placing, toWalls, turned, usualSize, type Facts, type Placing } from './home-building-logic.ts';
import { floorPicture, homeDrawing, placeView } from './home-building-view.ts';
import { leaveHouseSettings } from './house-settings-ways.ts';
import { t, tn } from './i18n.ts';
import { button, createMapView, link, pathIn, type MapView } from './map-view.ts';
import { fileGeo } from './panel-place.ts';
import { h } from './panel.ts';
import { fitView } from './place-map-logic.ts';

type Step = 'choose' | 'floor' | 'place';
const STEPS: Step[] = ['choose', 'floor', 'place'];

/** Google Maps and Street View at a building, to look at and count its floors (#695). */
export function lookLinks(geo: SiteGeo | null, outline: readonly P2[]): HTMLElement | null {
  if (!geo) return null;
  const mid: P2 = [outline.reduce((s, p) => s + p[0], 0) / outline.length, outline.reduce((s, p) => s + p[1], 0) / outline.length];
  const [lat, lon] = modelToLatLon(geo, mid), links = placeLinks({ lat, lon, north: 0, anchor: [0, 0] });
  const words: Record<string, string> = { 'google-maps': t('Google Maps (satellite)'), 'street-view': t('Google Street View') };
  return h('div', { class: 'hb-look' }, h('p', {}, t('Look at the building and count its floors:')),
    h('div', { class: 'actions' }, ...links.filter((l) => words[l.id]).map((l) => { const a = link(l.url, words[l.id]!); a.setAttribute('data-place-link', l.id); return a; })),
    h('p', { class: 'pm-note' }, t('They open in a tab of their own. Nothing is copied from there: their terms do not allow it.')));
}

/** `at`: the step to open on, when the home is in a building already. */
export function openHomeBuilding(ed: Editor, at: Step = 'place'): void {
  const house = ed.house, source = ed.source;
  if (!house || !ed.doc || document.querySelector('.place-dialog') || ed.lookOnly()) return;
  const main = houseShape(house, ed.raw).main;
  if (!main) return ed.toast(t('Draw the outer walls first: the home is placed by their outline.'));
  const site: Record<string, any> = ed.raw?.site && typeof ed.raw.site === 'object' ? ed.raw.site : {};
  const geo = fileGeo(site), anchor: P2 = geo?.anchor ?? [0, 0];
  const had: Record<string, any> | null = house.site.within && site.within && typeof site.within === 'object' ? site.within : null;
  const now = house.site.within ?? null;

  // ---- the state ---------------------------------------------------------------------------------------------
  let step: Step = now ? at : 'choose';
  let fresh = !now;                                       // another building than the file's
  let place: Placing | null = now ? placing(now.outline, main, geo) : null;
  let facts: Facts | null = now ? { floors: now.floors, on_floor: now.on_floor, floor_height: now.floor_height, roof: { type: now.roof.type }, guessed: had!.floor_height === undefined ? [...now.guessed, 'floor_height'] : [...now.guessed] } : null;
  let target: MapBuilding | null = null, byHand = false, small = false;
  let size = usualSize(main);
  const windows = homeWindows(house);
  let onFloor: number | null = now?.on_floor ?? null;    // said by the person
  const past: Placing[] = [], future: Placing[] = [];
  let closed = false, opened = false;

  // ---- step 1: the building ------------------------------------------------------------------------------------
  const said = h('div', { class: 'pm-said', role: 'status', 'data-hb': 'said' });
  const m: MapView = createMapView({
    label: t('Map with the buildings. Click the one your home is in, or go through them with the arrow keys.'),
    centreWords: t('Show the place|on the map'), placed: () => !!m.frame,
    centre() {
      const ring = target && m.frame ? ringIn(m.frame, target) : null;
      if (ring) { const v = fitView(ring, m.view.w, m.view.h, 14); m.view = { ...v, scale: Math.min(v.scale, 12) }; } else m.view = { ...m.view, centre: [0, 0], scale: Math.min(12, m.view.w / 110) };
    },
    chosen: () => target,
    overlay: () => (geo && was() ? `<path class="pm-house" d="${pathIn(m.view, was()!)}"/>` : ''),
    located() { target = null; if (!byHand) { fresh = true; place = null; facts = null; } },
    click(p) {
      const i = buildingAt(m.buildings.map((b) => ringIn(m.frame!, b)), p);
      if (i < 0) { say(m.buildings.length ? t('There is no building outline there.') : t('No building outlines are shown yet.')); return; }
      take(m.buildings[i]!);
    },
    refreshed() {
      m.hint.textContent = !m.frame ? t('Find the building first: search for the address, or paste latitude and longitude.')
        : m.buildings.length ? t('Click the building your home is in.') : t('No building outlines are shown yet.');
      foot();
    },
    words: { none: t('OpenStreetMap has no building outlines here. Draw a rectangle instead.'),
      still: t('The building service did not answer. Try again in a moment, or draw a rectangle instead.'),
      silent: t('No building outlines: the service did not answer. You can draw a rectangle instead.') },
  }, geo);
  /** The home where the house's place on the map has it, in the map's metres. */
  const was = (): P2[] | null => (m.frame && geo ? ringIn(m.frame, { ring: main.map((p) => modelToLatLon(geo, p)) }) : null);
  const say = (...words: string[]) => said.replaceChildren(...words.map((w) => h('p', {}, w)));

  function take(b: MapBuilding): void {
    const ring = ringIn(m.frame!, b), laid = layHome(main!, ring, { anchor, prefer: geo?.north, windows });
    if (!laid?.[0]) return;
    target = b;
    byHand = false;
    fresh = true;
    past.length = future.length = 0;
    const g = { ...geoOf(m.frame!, laid[0], anchor), north_deg: laid[0].north }, tags = m.told(b), guess = guessWithin(tags, onFloor ?? 0);
    place = placing(laid[0].outline, main!, { lat: g.lat, lon: g.lon, north: g.north_deg, anchor });
    facts = { ...guess, on_floor: Math.min(onFloor ?? Math.min(1, guess.floors - 1), guess.floors - 1) };
    small = fitOf(place, main!).out > 0.5;
    showChosen();
    refresh();
  }
  function showChosen(): void {
    if (byHand || !target || !facts || !place) return say();
    const [a, b] = sizeOf(place.base), guess = facts.guessed.includes('floors');
    say(t('This building is {size}.', { size: `${lenText(a, 1)} × ${lenText(b, 1)}` }) + ' ' + (guess ? t('The map does not say how many floors it has.') : t('Floors, says the map: {n}.', { n: facts.floors })),
      ...(small ? [t('Your home does not fit inside it. Is it the right building?')] : []));
  }

  // or without a map
  const sizeInput = (i: 0 | 1, id: string, label: string) => numberField({ id, label, unit: 'm', value: size[i], min: 2, max: 400, required: true, ambiguousAbove: Infinity, commit: (v) => { size = i ? [size[0], v!] : [v!, size[1]]; takeDrawn(); } });
  const width = sizeInput(0, 'hb-width', t('Width')), depth = sizeInput(1, 'hb-depth', t('Depth'));
  for (const f of [width, depth]) f.input.addEventListener('input', () => { const r = readNumber(f.input.value, { unit: 'm', min: 2, max: 400, required: true, ambiguousAbove: Infinity }); if (r.ok) { size = f === depth ? [size[0], r.value!] : [r.value!, size[1]]; takeDrawn(); } });
  const preview = placeView(homeDrawing(house, main), null);
  const row = (f: { input: HTMLInputElement; nodes: HTMLElement[] }, label: string) => h('div', { class: 'pm-line' }, h('label', { for: f.input.id }, label), ...f.nodes);
  const noMap = button(t('No map: draw a rectangle'), () => { byHand = true; target = null; facts = null; takeDrawn(); width.input.focus(); width.input.select(); }, { 'data-hb': 'no-map' });
  const useMap = button(t('Use the map instead'), () => { byHand = false; fresh = true; place = null; facts = null; say(); refresh(); m.map.focus({ preventScroll: true }); }, { 'data-hb': 'map' });
  const hand = h('section', { class: 'hb-hand' }, h('h4', {}, t('The building’s size')), row(width, t('Width')), row(depth, t('Depth')),
    h('p', { class: 'pm-note' }, t('Measured outside the walls: left to right and up and down on your plan. Pace it out, or measure it on a map.')), useMap);
  function takeDrawn(): void {
    const had = facts;
    fresh = true;
    past.length = future.length = 0;
    place = placing(drawn(main!, size[0], size[1], windows), main!, null);
    const guess = guessWithin(null, onFloor ?? 0);
    facts = byHand && had ? had : { ...guess, on_floor: Math.min(onFloor ?? 1, guess.floors - 1) };
    small = fitOf(place, main!).out > 0.05;
    say(...(small ? [t('Your home is larger than this.')] : []));
    preview.show(place, true);
    refresh();
  }

  // ---- step 2: the floor ---------------------------------------------------------------------------------------
  const picture = floorPicture((i) => { onFloor = facts!.on_floor = i; refresh(); });
  const words = h('p', { class: 'hb-floor-words', role: 'status', 'data-hb': 'floor-words' });
  const floors = numberField({ id: 'hb-dialog-floors', label: t('Floors above the ground'), value: undefined, min: 1, max: MOST_STOREYS, required: true, commit: (v) => {
    if (!Number.isInteger(v)) return t('Enter a whole number');
    facts!.floors = v!;
    facts!.on_floor = Math.min(facts!.on_floor, v! - 1);
    if (onFloor !== null) onFloor = facts!.on_floor;
    known('floors');
  } });
  const high = numberField({ id: 'hb-dialog-height', label: t('Floor to floor'), unit: 'm', value: undefined, min: 1.8, max: 12, required: true, commit: (v) => { facts!.floor_height = v!; known('floor_height'); } });
  const known = (k: string) => { facts!.guessed = facts!.guessed.filter((g) => g !== k); refresh(); };
  const more = (by: number) => button(by > 0 ? '+' : '−', () => { const n = Math.max(1, Math.min(MOST_STOREYS, facts!.floors + by)); floors.input.value = String(n); floors.input.dispatchEvent(new Event('change')); },
    { 'aria-label': by > 0 ? t('One floor more') : t('One floor less'), 'data-hb': by > 0 ? 'more' : 'fewer' });
  const floorsFrom = h('p', { class: 'pm-note', 'data-hb': 'floors-from' }), highFrom = h('p', { class: 'pm-note' }), look = h('div', {});
  let lookedAt: P2[] | null = null;                       // the building the links lead to
  const ask = h('section', { class: 'hb-ask' }, h('div', { class: 'pm-line' }, h('label', { for: 'hb-dialog-floors' }, t('Floors above the ground')), more(-1), ...floors.nodes, more(1)), floorsFrom,
    h('div', { class: 'pm-line' }, h('label', { for: 'hb-dialog-height' }, t('Floor to floor')), ...high.nodes), highFrom);
  /** Where a number comes from, in words. */
  const from = (k: string) => (facts!.guessed.includes(k) ? t('A guess: change it if you know better.') : target && m.told(target)[k === 'floors' ? 'building:levels' : 'height'] ? t('From OpenStreetMap.') : '');

  // ---- step 3: the place ---------------------------------------------------------------------------------------
  const verdict = h('div', { class: 'pm-said', role: 'status', 'data-hb': 'verdict' });
  const plan = placeView(homeDrawing(house, main), (p, done) => {
    if (!pressed) pressed = place;
    place = p;
    if (done) { if (pressed) { past.push(pressed); future.length = 0; } pressed = null; }
    refresh();
  });
  let pressed: Placing | null = null;                     // as it was when the drag began
  const doStep = (p: Placing) => { past.push(place!); future.length = 0; place = p; plan.show(p); refresh(); };
  const back = (a: Placing[], b: Placing[]) => { if (!a.length) return; b.push(place!); place = a.pop()!; plan.show(place); refresh(); };
  const undo = button(t('Undo'), () => back(past, future), { 'data-hb': 'undo' }), redo = button(t('Redo'), () => back(future, past), { 'data-hb': 'redo' });
  const move = h('section', {}, h('div', { class: 'pm-line' },
    button(t('Turn a quarter left'), () => doStep(turned(place!, main!, 1, windows)), { 'data-hb': 'left' }), button(t('Turn a quarter right'), () => doStep(turned(place!, main!, -1, windows)), { 'data-hb': 'right' })),
    h('div', { class: 'pm-line' }, button(t('To the nearest walls'), () => doStep(toWalls(place!, main!, windows)), { 'data-hb': 'snap' }), undo, redo),
    h('p', { class: 'pm-note' }, t('Drag the home, or use the arrow keys: Shift for longer steps, Alt for 1 cm. Near the building’s walls it takes hold of them. Your drawing stays as it is: only its place in the building changes.')));
  const legend = h('ul', { class: 'pm-legend' }, h('li', { class: 'k-house' }, t('Your home')), h('li', { class: 'k-window' }, t('Windows')), h('li', { class: 'k-door' }, t('Outer doors')), h('li', { class: 'k-map' }, t('The building')));

  // ---- the window ----------------------------------------------------------------------------------------------
  const names: Record<Step, string> = { choose: t('The building'), floor: t('The floor'), place: t('The place') };
  const trail = h('ol', { class: 'hb-steps', 'aria-label': t('Steps') }, ...STEPS.map((s) => h('li', {}, button(names[s], () => go(s), { 'data-hb-step': s }))));
  const stage = h('div', { class: 'hb-stage' }), side = h('div', { class: 'pm-side' });
  const prev = button(t('Back'), () => go(STEPS[STEPS.indexOf(step) - 1]!), { 'data-hb': 'back' });
  const next = button(t('Next'), () => go(STEPS[STEPS.indexOf(step) + 1]!), { 'data-hb': 'next', class: 'primary' });
  const use = button(t('Use this'), () => save(), { 'data-hb': 'use', class: 'primary' });
  const refused = h('p', { class: 'pm-status hb-refused', role: 'alert' });
  const close = () => dialog.close();
  const dialog = h('dialog', { class: 'sheet-dialog place-dialog home-building', 'aria-label': t('Put the home in its building') },
    h('header', {}, h('h3', {}, t('Put the home in its building')), button('✕', close, { class: 'pm-close', 'aria-label': t('Close') })), trail,
    h('div', { class: 'pm-body' }, stage, side),
    h('footer', {}, refused, h('div', { class: 'pm-acts' }, button(t('Cancel'), close, { 'data-hb': 'cancel' }), prev, next, use))) as HTMLDialogElement;

  function go(to: Step): void {
    if (to !== 'choose' && !place) return;
    step = to;
    refused.textContent = '';
    show();
    if (to === 'floor') picture.focus();
    else if (to === 'place') plan.el.focus({ preventScroll: true });
    else (byHand ? width.input : m.frame ? m.map : m.address).focus({ preventScroll: true });
  }
  function show(): void {
    dialog.dataset.step = step;
    refresh();
    if (step === 'choose' && !opened) openMap();
    side.scrollTop = 0;
    if (step === 'place') plan.show(place!, true);
  }
  function foot(): void {
    const i = STEPS.indexOf(step);
    prev.hidden = i === 0;
    next.hidden = i === 2;
    use.hidden = i !== 2;
    next.disabled = !place;
    trail.querySelectorAll<HTMLButtonElement>('button').forEach((b, k) => {
      b.disabled = k > 0 && !place;
      if (k === i) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    });
  }
  /** What is on the stage and beside it, each put there once so that nothing in it loses the keyboard. */
  function put(into: HTMLElement, ...els: (HTMLElement | null)[]): void {
    const want = els.filter((e): e is HTMLElement => !!e);
    if (want.length !== into.children.length || want.some((e, i) => into.children[i] !== e)) into.replaceChildren(...want);
  }
  function refresh(): void {
    if (closed) return;
    foot();
    if (step === 'choose') {
      put(stage, byHand ? preview.el : m.map);
      if (byHand) put(side, said, hand); else put(side, m.consent, said, m.find, m.background, noMap);
      return m.map.isConnected ? m.draw() : undefined;
    }
    const f = facts!, p = place!;
    if (step === 'floor') {
      put(stage, picture.el);
      put(side, words, ask, look);
      const w = parseWithin({ outline: p.base, floors: f.floors, on_floor: f.on_floor, floor_height: f.floor_height, ...(now?.ground_height && !fresh ? { ground_height: now.ground_height } : {}) }, (why) => { throw new Error(why); });
      picture.draw(withinStoreys(w, house!.floors), f.on_floor, f.roof?.type ?? 'flat');
      words.textContent = floorWords(f.on_floor, f.floors);
      if (document.activeElement !== floors.input) floors.set(String(f.floors));
      if (document.activeElement !== high.input) high.set(String(f.floor_height));
      floorsFrom.textContent = from('floors');
      highFrom.textContent = from('floor_height');
      if (lookedAt !== p.base) { lookedAt = p.base; look.replaceChildren(lookLinks(p.geo, p.base) ?? h('p', { class: 'pm-note' }, t('Count the floors from the street. The ground floor is 1.'))); }
      return;
    }
    put(stage, plan.el);
    put(side, verdict, move, legend);
    const fit = fitOf(p, main!);
    const inward = fit.outside ? 0 : windows.filter((w) => looksIn(w, outlineNow(p))).length;
    const text = fit.outside ? t('The home stands outside the building.')
      : fit.out > 0.05 ? t('The home sticks out {x} through the building’s wall. It can be used so: the walls on a map are not exact. Else move the home, or go back and check the building.', { x: lenText(fit.out, 2) })
      : fit.against ? t('The home is inside the building, against its outer walls.') : t('The home is inside the building, away from its outer walls.');
    const faces = inward ? tn(inward, '{n} window looks into the building instead of out. Is the home turned the right way?', '{n} windows look into the building instead of out. Is the home turned the right way?') : '';
    if (verdict.textContent !== text + faces) verdict.replaceChildren(h('p', { class: `pm-verdict ${fit.outside ? 'other' : fit.out > 0.05 || inward ? 'similar' : 'good'}` }, text), ...(faces ? [h('p', { 'data-hb': 'inward' }, faces)] : []));
    undo.disabled = !past.length;
    redo.disabled = !future.length;
  }

  // ---- the keyboard: nothing of it reaches the editor behind -----------------------------------------------------
  dialog.onkeyup = (e) => e.stopPropagation();
  dialog.onkeydown = (e) => {
    e.stopPropagation();
    const at = e.target as Element, k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'y') && step === 'place') { e.preventDefault(); return k === 'y' || e.shiftKey ? back(future, past) : back(past, future); }
    if (at !== m.map || !m.frame || !m.buildings.length) return;
    // through the buildings, the nearest in that direction; Enter goes on with it
    if (e.key === 'Enter' && place) { e.preventDefault(); return go('floor'); }
    const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, P2>)[e.key];
    if (!way) return;
    e.preventDefault();
    const mid = (b: MapBuilding): P2 => { const r = ringIn(m.frame!, b); return [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length]; };
    const o = target ? mid(target) : m.view.centre;
    let best: MapBuilding | null = null, far = Infinity;
    for (const b of m.buildings) {
      if (b === target) continue;
      const c = mid(b), dx = c[0] - o[0], dy = c[1] - o[1], along = dx * way[0] + dy * way[1], aside = Math.abs(dx * way[1]) + Math.abs(dy * way[0]);
      if (target && along <= Math.max(0.5, aside * 0.5)) continue;
      const d = target ? along + aside * 2 : Math.hypot(dx, dy);
      if (d < far) { far = d; best = b; }
    }
    if (!best) return;
    take(best);
    m.view = { ...m.view, centre: mid(best) };
    m.draw();
  };

  // ---- Use this ------------------------------------------------------------------------------------------------
  function save(): void {
    if (ed.source !== source) return close();
    const change = changeFor({ had, fresh, place: place!, facts: facts! });
    if (change) {
      const no = editRefusal(ed, ed.edit((d) => { applyCommands(d, [{ op: 'site.set', ...change } as EditCommand]); }));
      if (no) { refused.textContent = typeof no === 'string' ? no : no.message; return; }
    }
    close();
    if (change) ed.toast(t('The home is in its building. Undo takes it back.'), { label: t('Show the whole plot'), run: () => { leaveHouseSettings(); document.querySelector<HTMLButtonElement>('#floors button[data-site]')?.click(); } });
  }

  // ---- open ----------------------------------------------------------------------------------------------------
  dialog.onclose = () => { closed = true; m.close(); preview.close(); plan.close(); dialog.remove(); };
  document.body.append(dialog);
  dialog.showModal();
  go(step);

  /** The map is set going when it is first on show: nothing of it is asked for before. */
  function openMap(): void {
    opened = true;
    m.open(() => { m.view = { ...m.view, scale: Math.min(12, m.view.w / 110) }; });
    const path = house!.site.context;
    if (path && source && safeRelativePath(path)) void m.kept(source, path).then(() => { if (step === 'choose') m.refresh(); });
  }
}

// "Place on the map…" (#742), the first button of House settings ▸ Place on map: the house's outline over a map, fitted on the
// building the person clicks, or dragged and turned by hand. Nothing is written until "Use this position", which is
// one `site.set` `geo` (and, when asked for, the neighbours' file of site.context fetched again). The map itself, with
// its question before anything is fetched and Find the place, is map-view.ts's.
//
// - The neighbours in site.context are read from the house's own folder.
// - Coordinates and addresses are private: nothing here logs them or puts them in the page's address or an error.
import { buildingAt, covers, fitBuilding, frameAt, fromFrame, poseAtMiddle, ringIn, toFrame, type Fit, type MapBuilding } from '../core/map-buildings.ts';
import { middle, placed, verdictOf, inOutline } from '../core/map-fit.ts';
import { lenText } from '../core/display-units.ts';
import type { P2 } from '../core/spec.ts';
import { houseShape } from '../geom/house-outline.ts';
import { safeRelativePath } from '../io/project-deps.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal } from './controls.ts';
import { t, tn } from './i18n.ts';
import { serverHandle } from './server-house.ts';
import { h } from './panel.ts';
import { fileGeo } from './panel-place.ts';
import { agreeTo, agreedTo, setNeighboursShown } from './render-map.ts';
import { keep } from './house-files.ts';
import { asFetched, contextName, fileBytes, merged, neighbourCount, neighbourFileChanged, type Collection } from './neighbour-file.ts';
import { stamped } from '../core/neighbour-merge.ts';
import { fetchBuildings, OVERPASS_HOST, RADIUS } from './place-map-data.ts';
import { button, createMapView, pathIn, type Grab } from './map-view.ts';
import { fitView, toGround, toScreen } from './place-map-logic.ts';
import type { Editor } from './editor.ts';

/** Where the house is while the dialog is open: the anchor's latitude and longitude and the bearing of +y. */
interface Spot { lat: number; lon: number; north: number }

const RAD = Math.PI / 180;
const turn360 = (d: number) => ((d % 360) + 360) % 360;
const tidy = (s: Spot): Spot => ({ lat: Math.round(s.lat * 1e7) / 1e7, lon: Math.round(s.lon * 1e7) / 1e7, north: turn360(Math.round(s.north * 10) / 10) });
const same = (a: Spot | null, b: Spot | null) => JSON.stringify(a) === JSON.stringify(b);

export function openPlaceMap(ed: Editor): void {
  const house = ed.house, source = ed.source;
  if (!house || document.querySelector('.place-dialog')) return;
  const shape = houseShape(house, ed.raw);
  const [fx0, fy0, fx1, fy1] = house.site.footprint ?? [0, 0, 0, 0];
  const main: P2[] | null = shape.main ?? (fx1 > fx0 && fy1 > fy0 ? [[fx0, fy0], [fx1, fy0], [fx1, fy1], [fx0, fy1]] : null);
  if (!main) return ed.toast(t('Draw the outer walls first: the house is placed by their outline.'));
  const site = ed.raw?.site && typeof ed.raw.site === 'object' ? ed.raw.site : {};
  const geo = fileGeo(site), anchor: P2 = geo?.anchor ?? [0, 0];
  const contextPath = house.site.context;
  const was: Spot | null = geo ? { lat: geo.lat, lon: geo.lon, north: geo.north } : null;

  // ---- the state ---------------------------------------------------------------------------------------------
  let spot = was;                                        // the house; null until there is somewhere to put it
  let context: MapBuilding[] = [];
  let fit: (Fit & { index: number; target: MapBuilding }) | null = null;
  const past: (Spot | null)[] = [], future: (Spot | null)[] = [];

  // ---- the dialog --------------------------------------------------------------------------------------------
  const NS = 'http://www.w3.org/2000/svg';
  const handle = document.createElementNS(NS, 'g');
  handle.setAttribute('class', 'pm-handle');
  handle.innerHTML = '<line/><circle r="11" tabindex="0" role="slider" aria-valuemin="0" aria-valuemax="359.9"/><path d="M-5 0a5 5 0 1 0 2-4M-4 -7v4h4"/>';
  const knob = handle.querySelector('circle')!;
  knob.setAttribute('aria-label', t('Turn the house: the compass direction that is up on the plan'));
  const m = createMapView({
    label: t('Map with the house. Drag the house, or move it with the arrow keys: Shift for longer steps, Alt for 1 cm.'),
    centreWords: t('Show the house|map'), centre: recentre, placed: () => !!spot, chosen: () => fit?.target ?? null,
    overlay, drawn: drawHandle, refreshed, located, click: choose, grab,
    words: { none: t('OpenStreetMap has no building outlines here. Drag the house to its place.'),
      still: t('The building service did not answer. Try again in a moment, or drag the house to its place.'),
      silent: t('No building outlines: the service did not answer. You can still drag the house to its place.') },
  }, was);
  const { map, status } = m;
  m.svg.append(handle);

  // the fit and the hand
  const said = h('div', { class: 'pm-said', role: 'status', 'data-pm': 'said' });
  const next = button(t('Turn to the next direction'), () => { if (fit) applyDirection((fit.index + 1) % fit.directions.length); }, { 'data-pm': 'turn', hidden: '' });
  const north = h('input', { type: 'text', inputmode: 'decimal', 'data-pm': 'north', id: 'pm-north' }) as HTMLInputElement;
  north.onchange = () => {
    const v = Number(north.value.trim().replace(',', '.').replace('°', ''));
    if (!spot || !north.value.trim() || !Number.isFinite(v)) return refresh();
    step(() => turnTo(v));
  };
  north.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); north.dispatchEvent(new Event('change')); } });
  const undo = button(t('Undo'), () => back(past, future), { 'data-pm': 'undo' }), redo = button(t('Redo'), () => back(future, past), { 'data-pm': 'redo' });
  const hand = h('section', { class: 'pm-hand' },
    h('div', { class: 'pm-line' }, h('label', { for: 'pm-north' }, t('North')), north, h('span', {}, '°'), undo, redo),
    h('p', { class: 'pm-note' }, t('The compass direction that is up on the plan: 0 north, 90 east. Drag the round handle to turn the house.')));
  const legend = h('ul', { class: 'pm-legend' }, h('li', { class: 'k-house' }, t('Your house')), h('li', { class: 'k-door' }, t('Entrance')),
    h('li', { class: 'k-map' }, t('Buildings on the map')), h('li', { class: 'k-plot' }, t('Plot edge')));

  const again = h('input', { type: 'checkbox', 'data-pm': 'again' }) as HTMLInputElement;
  const editedWords = h('small', { 'data-pm': 'edited', hidden: '' }, ' ', t('The file kept with the house was not left as it is by fetching here: ticking this replaces it.'));
  const againRow = h('label', { class: 'pm-again', hidden: '' }, again, h('span', {}, t('Also fetch the neighbouring buildings again (overpass-api.de): those kept with the house are for another place.'), editedWords));
  let againChosen = false;
  again.onchange = () => { againChosen = true; };
  let edited = false;                                    // the kept file is not as fetching leaves it (#794)
  // a house without neighbours can keep the outlines fetched here (#794)
  const { answers } = m, newPath = !contextPath && source?.writeFile && !serverHandle(source) ? contextName(source.name) : '';
  let oldFile: string | null = null, oldRead = false, addChosen = false;
  const add = h('input', { type: 'checkbox', 'data-pm': 'keep' }) as HTMLInputElement;
  const addWords = h('span', {});
  const addRow = h('label', { class: 'pm-again', 'data-pm': 'keep-row', hidden: '' }, add, addWords);
  add.onchange = () => { addChosen = true; };
  const use = button(t('Use this position'), () => { void save(); }, { 'data-pm': 'use', class: 'primary' });
  const close = () => dialog.close();
  const dialog = h('dialog', { class: 'sheet-dialog place-dialog', 'aria-label': t('Place on the map') },
    h('header', {}, h('h3', {}, t('Place on the map')), button('✕', close, { class: 'pm-close', 'aria-label': t('Close') })),
    h('div', { class: 'pm-body' }, map,
      h('div', { class: 'pm-side' }, m.consent, said, next, hand, m.find, m.background, legend)),
    h('footer', {}, againRow, addRow, h('div', { class: 'pm-acts' }, button(t('Cancel'), close, { 'data-pm': 'cancel' }), use))) as HTMLDialogElement;

  // ---- the house in the frame ----------------------------------------------------------------------------------
  const poseOf = (s: Spot) => ({ north: s.north, at: toFrame(m.frame!, s.lat, s.lon) });
  const onMap = (ring: readonly P2[], s: Spot) => ring.map((p) => placed(p, poseOf(s), anchor));
  const houseMiddle = (s: Spot): P2 => placed(middle(main), poseOf(s), anchor);
  const spotFrom = (pose: { north: number; at: P2 }): Spot => { const [lat, lon] = fromFrame(m.frame!, pose.at); return tidy({ lat, lon, north: pose.north }); };
  /** The house turned to `n` about the middle of its outline. */
  const turnTo = (n: number) => { if (spot) spot = spotFrom(poseAtMiddle(main, anchor, turn360(n), houseMiddle(spot))); };

  /** A change by hand or by a button: remembered for undo, and what was said of a fit no longer holds. */
  function step(change: () => void): void {
    const before = spot;
    change();
    if (!same(before, spot)) { past.push(before); future.length = 0; fit = null; }
    refresh();
  }
  function back(from: (Spot | null)[], to: (Spot | null)[]): void {
    if (!from.length) return;
    to.push(spot);
    spot = from.pop()!;
    fit = null;
    refresh();
  }

  /** A place was found: the middle of the house on it. */
  function located(): void { step(() => { spot = spotFrom(poseAtMiddle(main!, anchor, spot?.north ?? 0, [0, 0])); }); }

  function recentre(): void {
    if (!m.frame || !spot) return;
    const v = fitView(onMap(main!, spot), m.view.w, m.view.h, 14);
    m.view = { ...v, scale: Math.min(v.scale, 12, m.view.w / 75) };       // some 75 m across: the neighbours in sight
  }

  // ---- the building clicked ------------------------------------------------------------------------------------
  function applyDirection(i: number): void {
    if (!fit) return;
    const d = fit.directions[i]!, kept = { ...fit, index: i };
    step(() => { spot = spotFrom(d); });
    fit = kept;
    refresh();
  }
  function choose(at: P2): void {
    const { buildings } = m, rings = buildings.map((b) => ringIn(m.frame!, b)), target = buildingAt(rings, at);
    if (target < 0) { said.textContent = buildings.length ? t('There is no building outline there.') : t('No building outlines are shown yet. Drag the house onto its building.'); return; }
    const found = fitBuilding(shape.main ? shape : { main, variants: [{ ring: main!, eaves: false, roofs: [], simple: false }], others: [], doors: shape.doors }, anchor, rings, target,
      { prefer: spot?.north, streets: m.streets.map((l) => l.map(([a, b]) => toFrame(m.frame!, a, b))) });
    if (!found) return;
    fit = { ...found, index: 0, target: buildings[target]! };
    applyDirection(0);
  }

  function words(): Node[] {
    if (!fit) return [];
    const d = fit.directions[fit.index]!, size = ([a, b]: [number, number]) => `${lenText(a, 1)} × ${lenText(b, 1)}`;
    const v = verdictOf(d.rms, d.max, fit.house, fit.building), apart = lenText(Math.max(0.1, d.max), 1);      // no map is traced closer than that
    const sizes = { theirs: size(fit.building), yours: size(fit.house), x: apart };
    const matched = fit.matched, roofs = matched.roofs.map((n) => `“${n}”`).join(', ');
    const winds = [t('north'), t('north-east'), t('east'), t('south-east'), t('south'), t('south-west'), t('west'), t('north-west')];
    const past = fit.larger?.[fit.index]!.filter((s) => s.by > 0.8).map((s) => t('{x} further to the {direction}', { x: lenText(s.by, 1), direction: winds[Math.round(s.bearing / 45) % 8]! }));
    const first = fit.larger ? t('This building is larger than your house: it is {theirs}, yours is {yours}. The house is laid where it fits best inside it.', sizes)
      : fit.index >= fit.tied ? t('This direction fits worse: walls are up to {x} apart.', { x: apart })
      : v === 'good' ? (matched.eaves && roofs ? t('Fits the roof, eaves included, with {roofs}, within {x}. Check that this is your house.', { roofs, x: apart })
        : matched.eaves ? t('Fits the roof, eaves included, within {x}. Check that this is your house.', { x: apart })
        : roofs ? t('Fits the house with {roofs} within {x}. Check that this is your house.', { roofs, x: apart })
        : matched.simple ? t('Fits the house without its bays and steps within {x}. Check that this is your house.', { x: apart })
        : t('Fits within {x}. Check that this is your house.', { x: apart }))
      : v === 'similar' ? t('A building much like yours, not the same: it is {theirs}, yours is {yours}. Walls are up to {x} apart.', sizes)
      : t('This building has another shape: it is {theirs}, yours is {yours}. Walls are up to {x} apart.', sizes);
    const out: Node[] = [h('p', { class: `pm-verdict ${fit.larger ? 'similar' : fit.index >= fit.tied ? 'other' : v}` }, first)];
    const more = (text: string) => out.push(h('p', {}, text));
    if (past?.length) more(t('The building reaches {sides}. A terrace or porch roof, or a garage built on?', { sides: past.join(', ') }));
    if (roofs && (v !== 'good' || fit.index >= fit.tied)) more(t('Compared with your house with {roofs}.', { roofs }));
    if (matched.box) more(t('The map draws a plain rectangle, so it is compared with the rectangle round your house.'));
    if (fit.byStreet && fit.index === 0) more(t('Turned so the entrance faces the street.'));
    if (fit.index < fit.tied && fit.tied > 1) more(t('{n} directions fit about equally well. See which way the entrance faces.', { n: fit.tied }));
    if (fit.byOthers && fit.index < fit.tied) more(t('Your other buildings stand on buildings here when the house faces this way.'));
    if (fit.same) more(tn(fit.same, '{n} other building here has the same shape.', '{n} other buildings here have the same shape.'));
    more(t('Direction {i} of {n}', { i: fit.index + 1, n: fit.directions.length }));
    return out;
  }

  // ---- drawing -------------------------------------------------------------------------------------------------
  function overlay(): string {
    if (!spot) return '';
    const path = (ring: readonly P2[]) => pathIn(m.view, onMap(ring, spot!));
    let s = `<path class="pm-plot" d="${path(shape.plot)}"/>`;
    for (const o of shape.others) s += `<path class="pm-other" d="${path(o)}"/>`;
    s += `<path class="pm-house" d="${path(main!)}"/>`;
    for (const d of onMap(shape.doors, spot)) { const [x, y] = toScreen(m.view, d); s += `<circle class="pm-door" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="6"/>`; }
    return s;
  }
  function drawHandle(): void {
    const { frame, view } = m;
    handle.style.display = frame && spot ? '' : 'none';
    if (frame && spot) {
      const pts = onMap(main!, spot), mid = houseMiddle(spot), [cx, cy] = toScreen(view, mid);
      const reach = Math.max(...pts.map((p) => Math.hypot(p[0] - mid[0], p[1] - mid[1]))) * view.scale + 18;
      const r = Math.max(30, Math.min(reach, Math.min(view.w, view.h) / 2 - 16)), x = cx + Math.sin(spot.north * RAD) * r, y = cy - Math.cos(spot.north * RAD) * r;
      const line = handle.querySelector('line')!;
      for (const [k, v] of [['x1', cx], ['y1', cy], ['x2', x], ['y2', y]] as const) line.setAttribute(k, v.toFixed(1));
      for (const el of [knob, handle.querySelector('path')!]) el.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
      knob.setAttribute('aria-valuenow', String(spot.north));
      knob.setAttribute('aria-valuetext', `${spot.north}°`);
    }
  }
  const refresh = () => m.refresh();
  function refreshed(): void {
    m.hint.textContent = !spot ? t('Find your house first: search for the address, or paste latitude and longitude.')
      : m.buildings.length ? t('Click your building. Drag the house to move it.') : t('Drag the house onto its building.');
    said.replaceChildren(...words());
    next.hidden = !fit;
    if (document.activeElement !== north) north.value = spot ? String(spot.north) : '';
    north.disabled = !spot;
    hand.hidden = legend.hidden = !spot;          // nothing to turn or show yet
    undo.disabled = !past.length;
    redo.disabled = !future.length;
    use.disabled = !spot;
    const outside = !!contextPath && !!spot && !!context.length && !m.contextLm && !same(spot, was) && !covers(context, spot.lat, spot.lon);
    againRow.hidden = !outside;
    editedWords.hidden = !edited;
    if (!outside) again.checked = false;
    else if (!againChosen) again.checked = !edited && agreedTo(OVERPASS_HOST);
    const near = !!spot && m.fetched.some(([a, b]) => Math.hypot(...toFrame(frameAt(a, b), spot!.lat, spot!.lon)) < 90);
    addRow.hidden = !newPath || !oldRead || !near || !answers.some((f) => f.features.length);
    const replaces = oldFile !== null && !asFetched(oldFile);
    addWords.textContent = replaces ? t('Also save the neighbouring buildings shown here with the house, replacing {file}, which was not left as it is by fetching here.', { file: newPath })
      : t('Also save the neighbouring buildings shown here with the house ({file}), for Show ▸ Neighbouring buildings.', { file: newPath });
    if (!addChosen) add.checked = !addRow.hidden && !replaces;
  }

  // ---- the house and its handle dragged --------------------------------------------------------------------------
  function grab(e: PointerEvent, p: P2): Grab | null {
    const before = spot, turning = e.target === knob;
    if (!before || (!turning && !inOutline(toGround(m.view, p[0], p[1]), onMap(main!, before)))) return null;
    return {
      move(p, dx, dy) {
        fit = null;
        if (turning) {
          const [cx, cy] = toScreen(m.view, houseMiddle(spot!));
          return turnTo(Math.atan2(p[0] - cx, -(p[1] - cy)) / RAD);
        }
        const pose = poseOf(spot!), [lat, lon] = fromFrame(m.frame!, [pose.at[0] + dx, pose.at[1] + dy]);
        spot = { lat, lon, north: spot!.north };                     // rounded when let go
      },
      end(moved) {
        if (moved) {
          spot = tidy(spot!);
          if (!same(before, spot)) { past.push(before); future.length = 0; }
        }
        return turning;
      },
      cancel() { spot = before; },
    };
  }

  // ---- the keyboard: nothing of it reaches the editor behind -----------------------------------------------------
  dialog.onkeyup = (e) => e.stopPropagation();
  dialog.onkeydown = (e) => {
    e.stopPropagation();
    const target = e.target as Element, typing = target.matches('input[type=text], input[type=search]'), k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'y') && !typing) {
      e.preventDefault();
      return k === 'y' || e.shiftKey ? back(future, past) : back(past, future);
    }
    const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, P2>)[e.key];
    if (!way || !spot || (target !== map && target !== knob)) return;
    e.preventDefault();
    if (target === knob) {
      const by = (e.altKey ? 0.1 : e.shiftKey ? 10 : 1) * (way[0] || way[1]);
      return step(() => turnTo(spot!.north + by));
    }
    const by = e.altKey ? 0.01 : e.shiftKey ? 1 : 0.1;
    step(() => { const pose = poseOf(spot!); spot = spotFrom({ north: spot!.north, at: [pose.at[0] + way[0] * by, pose.at[1] + way[1] * by] }); });
  };

  let closed = false;
  // ---- Use this position -----------------------------------------------------------------------------------------
  async function save(): Promise<void> {
    if (!spot) return;
    const to = tidy(spot), unchanged = !!was && same(to, tidy(was));
    let note = '', context = '';
    if (!addRow.hidden && add.checked && source && ed.source === source && !ed.designs && ed.alternative === null) {
      const file = merged(answers);
      if (neighbourCount(file, { ...to, anchor }, house!.site.plot)) {
        use.disabled = true;
        const stored = await keep(source, newPath, fileBytes(stamped(file, RADIUS)), 'neighbours.geojson');
        neighbourFileChanged();
        if (closed) return;
        context = newPath;
        note = stored.written ? t('The neighbouring buildings are saved with the house.') : t('It could not be written beside the house: a project archive takes it along.');
      } else note = t('No neighbouring buildings were found round the house: none were saved.');
    }
    if (!againRow.hidden && again.checked && contextPath && source && ed.source === source && !ed.designs && safeRelativePath(contextPath)) {
      use.disabled = true;
      status.textContent = t('Getting building outlines…');
      try {
        agreeTo(OVERPASS_HOST);
        const got = await fetchBuildings(to.lat, to.lon);
        if (closed) return;
        const stored = await keep(source, contextPath, fileBytes(stamped(got.file as Collection, RADIUS)), 'neighbours.geojson');
        neighbourFileChanged();
        note = stored.written ? t('The neighbouring buildings were fetched again.') : t('The neighbouring buildings were fetched again. This browser cannot write them beside the house: a project archive takes them along.');
      } catch {
        note = t('The neighbouring buildings could not be fetched: the old ones are kept.');
      }
      if (closed) return;
    }
    if (ed.source !== source) return close();
    if (!unchanged || context) {
      const change = { lat: to.lat, lon: to.lon, north_deg: to.north, ...(anchor[0] || anchor[1] ? { anchor } : {}) };
      const refused = editRefusal(ed, ed.edit((d) => { applyCommands(d, [{ op: 'site.set', ...(unchanged ? {} : { geo: change }), ...(context ? { context } : {}) } as EditCommand]); }));
      if (refused) { status.textContent = typeof refused === 'string' ? refused : refused.message; use.disabled = false; return; }
    }
    if (context) setNeighboursShown(true);
    close();
    if (!unchanged) ed.toast([t('The house is placed on the map. Undo takes it back.'), note].filter(Boolean).join(' '));
    else if (note) ed.toast(note);
  }

  // ---- open ------------------------------------------------------------------------------------------------------
  dialog.onclose = () => { closed = true; m.close(); dialog.remove(); };
  document.body.append(dialog);
  dialog.showModal();
  (spot ? map : m.address).focus({ preventScroll: true });
  m.open(recentre);
  // a file already where the kept outlines would go (removed from the house earlier, or somebody's own)
  if (newPath && source) void source.readFile(newPath).then((b) => new TextDecoder().decode(b), () => null).then((text) => { oldFile = text; oldRead = true; refresh(); });
  // the neighbours the house already has, from its own folder: nothing is fetched
  if (contextPath && source) void m.kept(source, contextPath).then((file) => {
    if (closed || !file) return;
    edited = !asFetched(file.text);
    context = file.buildings;
    refresh();
  });
}

// "Line up with the map" (#763): in the drawing itself, 3D or the site plan, the map slides and turns under the plot
// until the roads meet. Done is one `site.set` `geo`; nothing on the plot moves, and Cancel changes nothing.
//
// - Taking the plot moves the plot (the view goes along), taking the map moves the map: what is under the hand follows
//   it either way. The round handle is north on the map, and turns it. The maths: core/map-align.ts.
// - While it runs it draws the map and the neighbours itself (align-ground.ts, render-map.ts `holdGround`), so the
//   choices in Show are never touched and hold again afterwards.
// - It listens on the window before anything else, as geo-pick.ts does, so no tool and no camera gets the press. A
//   floor, view, tool or house change, an undo or Render ends it.
// - Nothing new is asked of the network: the map's tiles and Overpass's streets and buildings, each after its own yes,
//   as in "Place on the map…". Coordinates are not logged or shown.
import { dragEscape } from './drag-escape.ts';
import { MOUSE, Vector3 } from 'three';
import type { SiteGeo } from '../core/geo.ts';
import { lenText } from '../core/display-units.ts';
import { dirToSite, toOwn, toSite } from '../core/frame.ts';
import { fitRoad, geoAt, geoChange, mapTargets, northOnPlan, onPlan, plotLines, poseOfGeo, snapPose, startAt, turnedBy, worthFitting, type Line, type Pose, type RoadFit, type Snap, type Start, type Target } from '../core/map-align.ts';
import { addBuildings, buildingsOf, ringIn, toFrame, type MapBuilding } from '../core/map-buildings.ts';
import { inOutline, middle, placed } from '../core/map-fit.ts';
import { roadLines } from '../core/place-links.ts';
import type { P2 } from '../core/spec.ts';
import { AlignGround } from './align-ground.ts';
import { askConfirm } from './ask-dialog.ts';
import { goAndRun, type Going } from './command-go.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, numberField, type Field } from './controls.ts';
import { lockedWords } from './design-session.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';
import { fileGeo } from './panel-place.ts';
import { sheetLower } from './phone-sheet.ts';
import { openPlaceMap } from './place-map.ts';
import { fetchBuildings, OVERPASS_HOST } from './place-map-data.ts';
import { ESRI_TERMS, MAP_CREDITS, agreeTo, agreedTo, holdGround, lmStatus, mapNote, mapService, surroundChoice, type MapSource } from './render-map.ts';
import { shortcutFor } from './shortcuts.ts';
import { surveyPlace } from './survey-place.ts';
import type { Viewport } from './viewport.ts';

export interface LineUpDeps extends Going {
  setTool: (name: string) => void;
  tool: () => string;
  /** something is being drawn or dragged */
  busy: () => boolean;
  leaveRender: () => void;
  /** draw the site plan again, with what now lies under it */
  redrawPlan: () => void;
}
/** How far the arrow keys and the buttons go: metres and degrees; with Shift. */
const STEP = 0.1, LONG = 1;
/** Keys that only change what is seen, or that end the lining up by themselves; the others would draw or delete. */
const OTHERS = /^(view:|site$|fit|zoom-|help$|grid|look:|view-)/;

const ENDED = (): string => t('Lining up with the map has ended. The place on the map is as it was.');

const modes = new WeakMap<Editor, LineUp>();
/** Start it from a button or from Search. */
export function startLineUp(ed: Editor): void { void modes.get(ed)?.start(); }

interface Running {
  start: Start;
  was: SiteGeo;
  pose: Pose;
  ground: AlignGround;
  flat: boolean;                   // under the drawn plan
  ring: P2[];                      // the plot's outline, model metres
  z: number;                       // the ground's height, for the pointer and the marks
  lines: Line[];
  roads: P2[][];
  streets: P2[][];                 // metres in the frame
  buildings: MapBuilding[];
  targets: Target[];
  snap: Snap | null;
  offer: RoadFit | null;
  panned: Vector3;                 // how far the view went along with the plot
  camera: ReturnType<Viewport['keepCamera']> | null;     // the view before it was moved back to show the map
  survey: Pose | null;
  source: MapSource;
  key: string;                     // the view it runs in
}
type Drag = { how: 'map' | 'plot' | 'turn'; raw: Pose; from: P2; grab: number; at: P2 | null } | { how: 'two'; raw: Pose; angle: number; span: number; mid: P2; does: 'turn' | 'view' | null };

export class LineUp {
  private now: Running | null = null;
  private saving: AlignGround | null = null;
  private starting = false;
  private card: HTMLElement | null = null;
  private svg: SVGSVGElement;
  private markup = '';
  private fields: { east: Field; north: Field; turn: Field } | null = null;
  private written = new WeakMap<Element, string>();
  private said!: HTMLElement;
  private offerBox!: HTMLElement;
  private outlinesBox!: HTMLElement;
  private error!: HTMLElement;
  private credit!: HTMLElement;
  private points = new Map<number, P2>();
  private drag: Drag | null = null;
  private space = false;
  private opener: Element | null = null;
  /** The camera's right button, which turns the view while the left one moves the plot. */
  private right: { controls: Viewport['controls']; was: Viewport['controls']['mouseButtons']['RIGHT'] } | null = null;
  private radius = 0;
  private rest: ReturnType<typeof setTimeout> | undefined;

  constructor(private deps: LineUpDeps) {
    const { ed } = deps;
    modes.set(ed, this);
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'align-marks');
    ed.vp.renderer.domElement.after(this.svg);
    const before = ed.vp.onRender;
    ed.vp.onRender = () => { before?.(); this.draw(); };
    ed.on((what) => {
      if (what === 'model' && this.saving && ed.ready) this.release();
      if (this.now && (what === 'doc' || ed.alternative !== null || ed.designs)) this.stop(ENDED());
    });
  }

  get on(): boolean { return !!this.now; }
  /** For tests. */
  get state(): { pose: Pose; offer: RoadFit | null; snap: string | null; streets: number; held: ReturnType<AlignGround['held']> } | null {
    const n = this.now;
    return n && { pose: n.pose, offer: n.offer, snap: n.snap && `${n.snap.line.kind}-${n.snap.target.kind}`, streets: n.streets.length, held: n.ground.held() };
  }

  // --- starting -----------------------------------------------------------------------------------------------------
  async start(): Promise<void> {
    const { deps } = this, { ed } = deps, doc = ed.doc;
    if (this.now) return this.card?.focus();
    if (this.starting) return;
    if (!doc || !ed.house || ed.error) return ed.toast(t('Open a house first.'));
    if (ed.lookOnly()) return;
    if (ed.designs) return ed.toast(lockedWords(ed.designs.buildings), { label: t('Back to present'), run: () => ed.leaveDesigns() });
    if (deps.busy()) return ed.toast(t('Finish or cancel what you are drawing first'));
    if (!fileGeo(ed.raw?.site ?? {})) {
      ed.toast(t('Place the house on the map first. After that it can be lined up.'));
      return openPlaceMap(ed);
    }
    this.opener = document.activeElement;
    this.starting = true;
    try {
      deps.leaveRender();
      if (ed.house.site.registration && !await askConfirm(t('This plot is surveyed'),
        t('Its survey points say where it stands, often to within a few centimetres. A map judged by eye is less exact. Line it up anyway?'), t('Line up anyway'))) return;
      let source = surroundChoice().source;
      if (source === 'custom' && ed.vp.mode === 'plan') source = 'osm';                // the plan has no tiles of one's own
      if (!await new Promise<boolean>((yes) => mapNote(source, yes))) return;
      if (ed.doc !== doc || ed.designs || ed.alternative !== null || !ed.house) return;       // another house meanwhile
      this.release();
      document.dispatchEvent(new CustomEvent('display-list-open', { detail: 'line-up' }));    // Show, Studies and Views close
      const { vp } = ed, outdoors = vp.site || vp.roof || vp.showContext;
      goAndRun(deps, vp.mode === 'plan' || !outdoors ? { level: 'site' } : {}, () => this.begin(source));
    } finally { this.starting = false; }
  }

  private viewKey(): string {
    const { vp } = this.deps.ed;
    return [vp.mode, vp.drafting, vp.site, vp.roof, vp.floor, this.deps.tool(), vp.el.classList.contains('rendering')].join();
  }

  private begin(source: MapSource): void {
    const { ed } = this.deps, { vp } = ed, house = ed.house!, raw = ed.raw!.site as Record<string, any>;
    this.deps.setTool('select');
    ed.select(null);
    const g = fileGeo(raw)!, was: SiteGeo = { lat: g.lat, lon: g.lon, north: g.north, anchor: g.anchor };
    const [x0, y0, x1, y1] = house.site.plot, outline = house.site.parcel?.outline;
    const ring: P2[] = outline && outline.length > 2 ? outline : [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const pivot = middle(ring), start = startAt(was, pivot), roads = roadLines(raw), flat = vp.drafting;
    let survey: Pose | null = null;
    try { const s = house.site.registration && surveyPlace(house.site.registration, was.anchor); survey = s ? poseOfGeo(start, s.geo) : null; } catch { /* unreadable points: the warning has been given */ }
    const ground = new AlignGround(ed, flat, geoAt(start, start.pose, pivot), ring, {
      redraw: () => this.deps.redrawPlan(), failed: () => { this.error.textContent = t('Some of the map could not be fetched.'); } });
    this.now = { start, was, pose: start.pose, ground, flat, ring, z: house.site.grade ?? 0, roads, streets: [], buildings: [], targets: [], snap: null, offer: null, panned: new Vector3(), camera: null, survey, source, key: '',
      lines: plotLines(roads, outline || Array.isArray(raw.plot) ? ring : []) };          // a plot nobody drew has no edges to catch
    this.radius = 0;
    holdGround(true);
    vp.el.classList.add('aligning');
    vp.el.append(this.card = this.makeCard(ed));
    sheetLower();
    if (vp.mode !== 'plan') { this.right = { controls: vp.controls, was: vp.controls.mouseButtons.RIGHT }; vp.controls.mouseButtons.RIGHT = MOUSE.ROTATE; }
    this.now.key = this.viewKey();
    this.showAround();
    this.listen(true);
    ground.load(source);
    this.fillCredit();
    this.refresh();
    this.card.focus({ preventScroll: true });
    void this.neighbours();
  }

  /** The part of the drawing beside the card (px of the view). */
  private beside(): { x0: number; y0: number; x1: number; y1: number } {
    const v = this.deps.ed.vp.el.getBoundingClientRect(), c = this.card!.getBoundingClientRect(), foot = c.width > v.width * 0.7;
    return { x0: foot ? 16 : c.right - v.left + 16, y0: 64, x1: v.width - 16, y1: foot ? c.top - v.top - 10 : v.height - 30 };
  }
  /** Close to the house there is no map to line up with: then step back, the same way round, until the plot and what
   *  lies nearest round it are in sight. A view that already shows the map is left alone. */
  private showAround(): void {
    const n = this.now!, { vp } = this.deps.ed, b = this.beside(), box = vp.el.getBoundingClientRect(), pivot = n.start.pivot;
    const ground = (x: number, y: number) => this.ground({ clientX: box.left + x, clientY: box.top + y });
    vp.camera.updateMatrixWorld();
    let map = 0;
    for (let i = 0; i < 25; i++) { const p = ground(b.x0 + (b.x1 - b.x0) * (i % 5 + 0.5) / 5, b.y0 + (b.y1 - b.y0) * (Math.floor(i / 5) + 0.5) / 5); if (p && !inOutline(p, n.ring)) map++; }
    if (map >= 7) return;
    n.camera = vp.keepCamera();
    const around = n.ring.map((p): P2 => { const l = Math.hypot(p[0] - pivot[0], p[1] - pivot[1]) || 1, k = (l + 10) / l; return [pivot[0] + (p[0] - pivot[0]) * k, pivot[1] + (p[1] - pivot[1]) * k]; });
    const seen = (p: P2) => { const s = this.onScreen(p); return !!s && s[0] >= b.x0 && s[0] <= b.x1 && s[1] >= b.y0 && s[1] <= b.y1; };
    for (let i = 0; i < 30; i++) {
      const c = ground((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
      if (c) this.shiftView([c[0] - pivot[0], c[1] - pivot[1]]);
      if (around.every(seen)) break;
      vp.zoomBy(0.88);
      vp.camera.updateMatrixWorld();
    }
  }

  /** What goes under the site plan while it runs (surroundings-view.ts). */
  planUnder(): string { return this.now?.flat ? this.now.ground.under() : this.saving?.under() ?? ''; }
  /** Before each frame. */
  frame(): void {
    const n = this.now;
    this.saving?.sync();
    if (!n) return;
    if (this.viewKey() !== n.key) return this.stop(this.moved() ? ENDED() : '');
    n.ground.sync();
  }

  // --- the streets and buildings of the map ---------------------------------------------------------------------------
  /** The neighbours kept with the house, and, once agreed to, the streets and buildings of OpenStreetMap. */
  private async neighbours(): Promise<void> {
    const { ed } = this.deps, n = this.now!, path = ed.house!.site.context, read = ed.source?.readFile;
    let file: unknown = null;
    if (path && read) try {
      file = JSON.parse(new TextDecoder().decode(await read(path)));
      if (this.now !== n) return;
      this.take(file, buildingsOf(file), []);
    } catch { /* the house says elsewhere that it cannot read its neighbours */ }
    if (this.now === n && agreedTo(OVERPASS_HOST)) await this.streets(file);
    else if (this.now === n) this.askStreets(file);
  }
  private take(file: unknown, buildings: MapBuilding[], streets: P2[][]): void {
    const n = this.now!;
    n.buildings = addBuildings(n.buildings, buildings);
    n.streets.push(...streets);
    n.targets = mapTargets(n.streets, n.buildings.map((b) => ringIn(n.start.frame, b)), n.ring.map((p) => placed(p, n.start.pose, n.start.pivot)));
    if (file) n.ground.setBuildings(file, n.buildings);
    this.refresh();
  }
  private async streets(had: unknown): Promise<void> {
    const n = this.now!;
    this.outlinesBox.replaceChildren(h('p', {}, t('Getting the streets…')));
    this.outlinesBox.hidden = false;
    try {
      const got = await fetchBuildings(n.start.frame.lat, n.start.frame.lon);
      if (this.now !== n) return;
      this.outlinesBox.hidden = true;
      this.take(had ? null : got.file, buildingsOf(got.file), got.streets.map((l) => l.map(([a, b]) => toFrame(n.start.frame, a, b))));
      if (had && n.flat) n.ground.setBuildings(had, n.buildings);
    } catch {
      if (this.now !== n) return;
      const again = h('button', { type: 'button', 'data-align': 'again' }, t('Try again'));
      again.onclick = () => void this.streets(had);
      this.outlinesBox.replaceChildren(h('p', {}, t('The streets did not come. You can still line up by eye.')), again);
    }
  }
  private askStreets(had: unknown): void {
    const yes = h('button', { type: 'button', 'data-align': 'agree' }, t('Get the streets'));
    yes.onclick = () => { agreeTo(OVERPASS_HOST); void this.streets(had); this.card?.focus({ preventScroll: true }); };
    this.outlinesBox.replaceChildren(h('p', {}, t('With the map\'s streets your road can catch on them. {host} (OpenStreetMap) will see roughly where the house is, and your IP address.', { host: OVERPASS_HOST })), yes);
    this.outlinesBox.hidden = false;
  }

  // --- the card -------------------------------------------------------------------------------------------------------
  private makeCard(ed: Editor): HTMLElement {
    const n = this.now!, button = (text: string, id: string, run: (e: MouseEvent) => void, attrs: Record<string, string> = {}) => {
      const b = h('button', { type: 'button', 'data-align': id, ...attrs }, text) as HTMLButtonElement;
      b.onclick = run;
      return b;
    };
    const field = (id: string, label: string, unit: 'm' | '°', set: (v: number) => Pose) => {
      const f = numberField({ id: `align-${id}`, label, unit, value: 0, commit: (v) => { this.set(set(v ?? 0)); } });
      return { f, row: h('div', { class: 'al-field' }, h('label', { for: f.input.id }, label), h('span', {}, ...f.nodes)) };
    };
    const from = n.start.pose;
    const east = field('east', t('Moved east'), 'm', (v) => ({ ...this.now!.pose, at: [from.at[0] + v, this.now!.pose.at[1]] }));
    const north = field('north', t('Moved north'), 'm', (v) => ({ ...this.now!.pose, at: [this.now!.pose.at[0], from.at[1] + v] }));
    const turn = field('turn', t('Turned clockwise'), '°', (v) => ({ ...this.now!.pose, north: from.north + v }));
    this.fields = { east: east.f, north: north.f, turn: turn.f };
    const pad = h('div', { class: 'al-pad', role: 'group', 'aria-label': t('Small steps') });
    for (const [id, sign, name, run] of [
      ['left', '←', t('Move the plot left'), (by: number) => this.nudge(-by, 0)], ['up', '↑', t('Move the plot up'), (by: number) => this.nudge(0, by)],
      ['down', '↓', t('Move the plot down'), (by: number) => this.nudge(0, -by)], ['right', '→', t('Move the plot right'), (by: number) => this.nudge(by, 0)],
      ['ccw', '⟲', t('Turn the plot anticlockwise'), (by: number) => this.turnBy(-by)], ['cw', '⟳', t('Turn the plot clockwise'), (by: number) => this.turnBy(by)],
    ] as const) pad.append(button(sign, id, (e) => run(e.shiftKey ? LONG : STEP), { 'aria-label': name, title: name }));

    const source = h('select', { 'data-align': 'source', id: 'align-source' }) as HTMLSelectElement;
    const add = (v: MapSource, label: string) => source.append(h('option', { value: v }, label));
    add('osm', t('Street map')); add('esri', t('Aerial photo'));
    if (n.source === 'custom') add('custom', t('Own tile address'));
    if (n.source === 'lm') add('lm', t('Orthophoto'));
    else void lmStatus().then((s) => { if (s?.configured && this.now === n) add('lm', t('Orthophoto')); });
    source.value = n.source;
    source.onchange = () => mapNote(source.value as MapSource, (yes) => {
      if (this.now !== n) return;
      if (!yes) { source.value = n.source; return; }
      n.source = source.value as MapSource;
      this.error.textContent = '';
      n.ground.load(n.source);
      this.fillCredit();
    });

    this.said = h('p', { class: 'al-said', role: 'status', 'data-align': 'said' });
    this.error = h('p', { class: 'al-error', role: 'alert', 'data-align': 'error' });
    this.offerBox = h('div', { class: 'al-box al-offer', 'data-align': 'offer', hidden: '' });
    this.outlinesBox = h('div', { class: 'al-box', 'data-align': 'streets', hidden: '' });
    const survey = h('div', { class: 'al-box al-warn', 'data-align': 'survey' }, h('p', {}, t('This plot is surveyed. Its survey points are more exact than the map.')));
    if (n.survey) survey.append(button(t('Put it where the survey says'), 'use-survey', () => this.set({ ...this.now!.survey! })));
    const follows = h('details', { class: 'al-more', 'data-align': 'follows' }, h('summary', {}, t('What follows, and what stays')),
      h('p', {}, t('Follows: the map, the neighbours\' place round the plot, and the sun and the shadows, which go by north.')),
      h('p', {}, t('Stays: everything on the plot, with its measurements, the ground\'s heights, the property line and the survey points.')),
      ...this.after().map((x) => h('p', {}, x)));
    // `data-holds-pointer`: no selection square starts in the plan while this is here (#773).
    // Enter on the card is Done; the fields and the buttons have their own
    return h('section', { class: 'align-card', 'data-holds-pointer': '', role: 'region', tabindex: '-1', 'aria-label': t('Line up with the map') },
      h('header', {}, h('h4', {}, t('Line up with the map')), h('div', { class: 'al-acts' }, button(t('Cancel'), 'cancel', () => this.stop('', true)), button(t('Done'), 'done', () => this.done(), { class: 'primary' }))),
      h('div', { class: 'al-body' },
        h('p', { class: 'al-what' }, t('This moves where the house stands on the map. Nothing on the plot moves.')),
        ...(ed.house!.site.registration ? [survey] : []), this.offerBox, pad,
        h('div', { class: 'al-fields' }, east.row, north.row, turn.row), this.said, this.error, this.outlinesBox,
        h('div', { class: 'al-source' }, h('label', { for: 'align-source' }, t('Background')), source),
        h('p', { class: 'al-hint' }, matchMedia('(pointer: coarse)').matches ? t('One finger moves the plot or the map. Two fingers turn the map, or move and zoom the view.')
          : t('Drag the plot or the map. The round handle turns the map; the arrow keys move the plot and Q and E turn it, Shift for longer steps. Alt: no snapping. Right-drag turns the view, Space and drag moves it.')),
        follows));
  }

  /** What does not follow by itself, for this house. */
  private after(): string[] {
    const { ed } = this.deps, raw = ed.raw ?? {}, out: string[] = [];
    const pictures = (Array.isArray(raw.floors) ? raw.floors : []).filter((f: any) => f?.underlay?.credit).map((f: any) => String(f.name ?? f.id));
    if (pictures.length) out.push(t('The map picture under {floors} stays where it lies on the plan. Fetch it again afterwards: Underlay ▸ From map.', { floors: pictures.join(', ') }));
    const ground = raw.site?.terrain, imported = [...(ground?.points ?? []), ...(ground?.lines ?? [])].some((p: any) => p?.source === 'import');
    if (imported && !raw.site?.registration) out.push(t('The imported heights stay on the plot. If they were fetched by the place on the map, fetch them again after a longer move.'));
    return out;
  }

  private fillCredit(): void {
    const s = this.now!.source;
    this.credit?.remove();
    this.credit = h('div', { class: `render-map-credit align-credit${this.now!.flat ? ' flat' : ''}` });
    if (s === 'osm') this.credit.append(h('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noreferrer' }, MAP_CREDITS.osm));
    else if (s === 'custom') this.credit.append(t('Map: {host}', { host: mapService(s) }));
    else this.credit.append(MAP_CREDITS[s], ...(s === 'esri' ? [' · ', h('a', { href: ESRI_TERMS, target: '_blank', rel: 'noreferrer' }, t('terms of use'))] : []));
    this.deps.ed.vp.el.append(this.credit);
  }

  // --- moving ---------------------------------------------------------------------------------------------------------
  private moved(): boolean { const n = this.now; return !!n && !!geoChange(n.start, n.pose, n.was); }

  /** The plot at a pose, drawn at once. `settled`: the hand is still, so what is offered is worked out again. */
  private set(pose: Pose, snap: Snap | null = null, settled = true): void {
    const n = this.now!;
    n.pose = pose;
    n.snap = snap;
    n.ground.show(geoAt(n.start, pose, n.start.pivot));
    this.refresh(settled);
    if (!settled) return;
    clearTimeout(this.rest);
    this.rest = setTimeout(() => { if (this.now === n && !this.drag) n.ground.rest(); }, 400);
  }
  /** Metres right and up on the screen; the plot goes that way over the map. */
  private nudge(right: number, up: number): void {
    const n = this.now!, { vp } = this.deps.ed, a = vp.groundAxes(), v = dirToSite(vp.placedAs, [a.right[0] * right + a.up[0] * up, a.right[1] * right + a.up[1] * up]);
    const [e, m] = this.toMap(v, n.pose.north);
    this.set({ ...n.pose, at: [n.pose.at[0] + e, n.pose.at[1] + m] });
  }
  private turnBy(deg: number): void { const n = this.now!; this.set({ ...n.pose, north: n.pose.north + deg }); }
  /** A direction on the plan as metres east and north. */
  private toMap(v: readonly number[], north: number): P2 {
    const up = northOnPlan(north);
    return [v[0]! * up[1] - v[1]! * up[0], v[0]! * up[0] + v[1]! * up[1]];
  }

  private refresh(settled = true): void {
    const n = this.now!;
    if (settled) { n.offer = fitRoad(n.pose, n.start.pivot, n.roads, n.streets); this.fillOffer(); }
    else if (n.snap?.inLine) this.offerBox.hidden = true;                  // on the street already
    const e = n.pose.at[0] - n.start.pose.at[0], m = n.pose.at[1] - n.start.pose.at[1], turn = turnedBy(n.start.pose.north, n.pose.north);
    const show = (f: Field, v: number) => { f.set(String(Math.round(v * 100) / 100 + 0)); this.written.set(f.input, f.input.value); };
    show(this.fields!.east, e); show(this.fields!.north, m); show(this.fields!.turn, turn);
    const s = n.snap, words = !s ? !this.moved() ? t('Not moved yet.') : t('Moved {distance}, turned {angle}°.', { distance: lenText(Math.hypot(e, m), 1), angle: Math.abs(turn).toFixed(1) })
      : s.target.kind === 'street' ? (s.inLine ? t('Your road is on the street.') : s.line.kind === 'road' ? t('Your road is parallel to the street.') : t('The plot is parallel to the street.'))
      : s.inLine ? t('The edge of the plot is in line with a neighbour.') : t('The plot is parallel to a neighbour.');
    if (this.said.textContent !== words) this.said.textContent = words;
    this.deps.ed.vp.requestRender();
  }
  private fillOffer(): void {
    const n = this.now!, f = n.offer;
    this.offerBox.hidden = !worthFitting(f);
    if (!worthFitting(f)) { n.offer = null; return; }
    const fit = h('button', { type: 'button', class: 'primary', 'data-align': 'fit' }, t('Fit to the road'));
    fit.onclick = () => { this.set({ ...f.pose }); this.said.textContent = t('Your road is on the street.'); this.card?.focus({ preventScroll: true }); };
    this.offerBox.replaceChildren(h('p', {}, Math.abs(f.turn) < 0.3 ? t('Your road lies {distance} from the street on the map.', { distance: lenText(f.off, 1) })
      : t('Your road lies {distance} from the street on the map, turned {angle}°.', { distance: lenText(f.off, 1), angle: Math.abs(f.turn).toFixed(1) })), fit);
  }

  // --- the pointer ----------------------------------------------------------------------------------------------------
  /** Where the pointer meets the ground, on the site; null in the sky or far off. */
  private ground(e: { clientX: number; clientY: number }): P2 | null {
    const n = this.now!, { vp } = this.deps.ed, p = vp.floorPoint(e, n.z);
    if (!p) return null;
    const s = toSite(vp.placedAs, p);
    return Math.hypot(s[0] - n.start.pivot[0], s[1] - n.start.pivot[1]) < 600 ? s : null;
  }
  private readonly press = (e: PointerEvent): void => {
    const canvas = this.deps.ed.vp.renderer.domElement, knob = !!(e.target as Element).closest?.('.al-knob');
    if ((e.target !== canvas && !knob) || (e.pointerType === 'mouse' && e.button !== 0) || this.space) return;
    this.keep(e);
    e.preventDefault();
    const at = this.ground(e), n = this.now!;
    this.points.set(e.pointerId, [e.clientX, e.clientY]);
    try { canvas.setPointerCapture(e.pointerId); } catch { /* the pointer is gone */ }
    if (this.points.size === 2) {
      const two = this.two();
      this.drag = { how: 'two', raw: n.pose, angle: two.angle, span: two.span, mid: two.mid, does: null };
    } else if (this.points.size === 1 && at) {
      this.offEscape();
      const before = { pose: n.pose, snap: n.snap, panned: n.panned.clone() };
      this.offEscape = dragEscape(() => this.giveUp(before));
      const off: P2 = [at[0] - n.start.pivot[0], at[1] - n.start.pivot[1]], up = northOnPlan(n.pose.north);
      this.drag = { how: knob ? 'turn' : inOutline(at, n.ring) ? 'plot' : 'map', raw: n.pose, from: at, at: [e.clientX, e.clientY], grab: Math.atan2(off[1], off[0]) - Math.atan2(up[1], up[0]) };
      this.deps.ed.vp.el.classList.add('align-dragging');
    }
    if (knob) this.svg.querySelector<SVGElement>('.al-knob')?.focus(); else this.card?.focus({ preventScroll: true });
  };
  private two(): { angle: number; span: number; mid: P2 } {
    const [a, b] = [...this.points.values()] as [P2, P2];
    return { angle: Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI, span: Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
  }
  private readonly move = (e: PointerEvent): void => {
    if (!this.points.has(e.pointerId)) {
      if (e.target === this.deps.ed.vp.renderer.domElement && !e.buttons) this.keep(e);       // no tool looks at what is under it
      return;
    }
    this.keep(e);
    const n = this.now!, d = this.drag, { vp } = this.deps.ed;
    this.points.set(e.pointerId, [e.clientX, e.clientY]);
    if (!d) return;
    if (d.how === 'two') {
      if (this.points.size < 2) return;
      const two = this.two(), turn = turnedBy(d.angle, two.angle);
      if (!d.does) {
        if (Math.abs(turn) > 4) d.does = 'turn'; else if (Math.abs(Math.log(two.span / d.span)) > 0.12 || Math.hypot(two.mid[0] - d.mid[0], two.mid[1] - d.mid[1]) > 14) d.does = 'view'; else return;
        d.angle = two.angle; d.span = two.span; d.mid = two.mid;
        return;
      }
      if (d.does === 'view') {                                            // the view alone: nothing moves on the map
        const a = this.ground({ clientX: d.mid[0], clientY: d.mid[1] }), b = this.ground({ clientX: two.mid[0], clientY: two.mid[1] });
        if (a && b) this.shiftView([b[0] - a[0], b[1] - a[1]]);
        vp.zoomBy(two.span / d.span);
        d.span = two.span; d.mid = two.mid;
        return;
      }
      d.raw = { ...d.raw, north: d.raw.north - turn };                    // clockwise on the screen: the map turns with the fingers
      d.angle = two.angle;
      return this.caught(d.raw, 'turn', e);
    }
    if (d.at) {                                                            // a press that trembles moves nothing
      if (Math.hypot(e.clientX - d.at[0], e.clientY - d.at[1]) < (e.pointerType === 'mouse' ? 3 : 8)) return;
      d.at = null;
    }
    const at = this.ground(e);
    if (!at) return;
    if (d.how === 'turn') {
      const angle = Math.atan2(at[1] - n.start.pivot[1], at[0] - n.start.pivot[0]) - d.grab;
      d.raw = { ...d.raw, north: angle * 180 / Math.PI - 90 };
      return this.caught(d.raw, 'turn', e);
    }
    const v: P2 = [at[0] - d.from[0], at[1] - d.from[1]];
    const [east, north] = this.toMap(v, d.raw.north), sign = d.how === 'plot' ? 1 : -1;
    d.raw = { ...d.raw, at: [d.raw.at[0] + sign * east, d.raw.at[1] + sign * north] };
    if (d.how === 'plot') this.pan(v); else d.from = at;                  // the view goes along: the plot stays under the hand, the map in its place
    this.caught(d.raw, 'move', e);
  };
  /** Move the camera so that the plot goes `v` metres over the screen. */
  private pan(v: P2): void { this.now!.panned.add(this.shiftView(v)); }
  private shiftView(v: P2): Vector3 {
    const { vp } = this.deps.ed, a = toOwn(vp.placedAs, [0, 0]), b = toOwn(vp.placedAs, v), by = new Vector3(a[0] - b[0], 0, b[1] - a[1]);
    vp.camera.position.add(by);
    vp.controls.target.add(by);
    vp.controls.update();
    vp.camera.updateMatrixWorld();                // the next move may come before the next frame
    return by;
  }
  /** The pose the hand asks for, caught on what is near unless Alt is held. */
  private caught(raw: Pose, how: 'move' | 'turn', e: PointerEvent): void {
    const n = this.now!, near = this.deps.ed.vp.metresPerPixel() * (e.pointerType === 'mouse' ? 12 : 20);
    const snap = e.altKey ? null : snapPose(raw, n.start.pivot, n.lines, n.targets, { deg: how === 'move' ? 4 : 1.5, m: Math.max(0.3, Math.min(2.5, near)) }, how);
    this.set(snap?.pose ?? raw, snap, false);
  }
  private readonly lift = (e: PointerEvent): void => {
    if (!this.points.delete(e.pointerId)) return;
    this.keep(e);
    if (this.points.size) { this.drag = null; return; }                    // the finger that stays does nothing more
    this.letGo();
  };
  private readonly letGo = (): void => {
    this.offEscape();
    this.points.clear();
    this.drag = null;
    this.radius = 0;
    this.deps.ed.vp.el.classList.remove('align-dragging');
    if (this.now) this.set(this.now.pose, this.now.snap);
  };
  private offEscape = (): void => {};
  /** Escape during a drag (#866): the plot and the view back where they were at the press; lining up goes on. */
  private giveUp(before: { pose: Pose; snap: unknown; panned: Vector3 }): boolean {
    const n = this.now;
    if (!n || !this.drag) return false;
    const back = n.panned.clone().sub(before.panned), { vp } = this.deps.ed;
    vp.camera.position.sub(back);
    vp.controls.target.sub(back);
    vp.controls.update();
    n.panned.copy(before.panned);
    this.points.clear();
    n.pose = before.pose;
    n.snap = before.snap as typeof n.snap;
    this.letGo();
    return true;
  }
  private readonly still = (e: Event): void => { if (e.target === this.deps.ed.vp.renderer.domElement) this.keep(e); };
  private keep(e: Event): void { e.stopImmediatePropagation(); }

  // --- the keyboard ---------------------------------------------------------------------------------------------------
  private readonly keyUp = (e: KeyboardEvent): void => { if (e.code === 'Space') this.space = false; };
  private readonly key = (e: KeyboardEvent): void => {
    if (document.querySelector('dialog[open], #find, #help:not(.hidden):not([hidden])')) return;
    const at = e.target as HTMLElement, own = !!this.card?.contains(at), typing = at.matches?.('input:not([type=checkbox]), select, textarea, [contenteditable]');
    const k = e.key.toLowerCase(), eat = () => { e.preventDefault(); this.keep(e); };
    if (e.key === 'Escape') {
      if (typing && (!own || (at instanceof HTMLInputElement && this.written.get(at) !== at.value))) return;       // the field takes its own back first
      eat();
      return this.stop('', true);
    }
    if (typing) return;
    if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.shiftKey) { if (this.undone()) eat(); return; }
    if (e.ctrlKey || e.metaKey) { if ('cvdx'.includes(k)) eat(); return; }
    if (e.key === 'Tab' || /^(F\d+|PageUp|PageDown|Home|Shift|Alt|Control|Meta)$/.test(e.key)) return;
    if (e.code === 'Space') { if (!at.closest?.('button, a, summary')) this.space = true; return; }
    if (e.key === 'Enter') { if (at.closest?.('button, a, summary')) return; eat(); return this.done(); }
    const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, P2>)[e.key], by = e.altKey ? STEP / 10 : e.shiftKey ? LONG : STEP;
    if (way) {
      if (at.closest?.('.display-list, .menu, [role=tablist], [role=menu]')) return;
      eat();
      // on the handle, which turns the map: right and up are clockwise for the map, so anticlockwise for the plot
      return at.closest?.('.al-knob') ? this.turnBy(-by * (way[0] || way[1])) : this.nudge(way[0] * by, way[1] * by);
    }
    if (k === 'q' || k === 'e') { eat(); return this.turnBy(k === 'e' ? by : -by); }
    if (!/^[wasd]$/.test(k) && !OTHERS.test(shortcutFor(e)?.id ?? '')) this.keep(e);                // it would draw, delete or take another tool
  };
  /** Undo while something was moved here only takes that back. True: it is dealt with. */
  private undone(): boolean {
    const moved = this.moved();
    this.stop(moved ? t('The map is back as it was. Nothing was changed.') : '', true);
    return moved;
  }
  private readonly undoButton = (e: Event): void => {
    if (!(e.target as Element).closest?.('#undo')) return;
    if (this.undone()) { e.preventDefault(); this.keep(e); }
  };

  private listen(on: boolean): void {
    const f = on ? window.addEventListener.bind(window) : window.removeEventListener.bind(window);
    const all: [string, (e: any) => void][] = [['pointerdown', this.press], ['pointermove', this.move], ['pointerup', this.lift], ['pointercancel', this.lift],
      ['dblclick', this.still], ['keydown', this.key], ['keyup', this.keyUp], ['click', this.undoButton]];
    for (const [name, run] of all) f(name, run, true);
    f('blur', this.letGo);
  }

  // --- the marks over the drawing ---------------------------------------------------------------------------------------
  /** A place on the site as a point on the screen; null behind the camera. */
  private onScreen(p: P2): P2 | null {
    const { vp } = this.deps.ed, [x, y] = toOwn(vp.placedAs, p), z = this.now!.z + 0.05;
    if (vp.mode !== 'plan' && new Vector3(x, z, -y).applyMatrix4(vp.camera.matrixWorldInverse).z > -0.5) return null;
    return vp.toScreen([x, y, z]);
  }
  /** A line on the map, in short pieces so that what is behind the camera falls away. */
  private path(line: readonly P2[], most = 90): string {
    const n = this.now!, plan = line.map((p) => onPlan(p, n.pose, n.start.pivot));
    let d = '', pen = false;
    for (let i = 0; i + 1 < plan.length; i++) {
      const a = plan[i]!, b = plan[i + 1]!, k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 6));
      for (let j = i ? 1 : 0; j <= k; j++) {
        const p: P2 = [a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k];
        const s = Math.hypot(p[0] - n.start.pivot[0], p[1] - n.start.pivot[1]) > most ? null : this.onScreen(p);
        if (!s) { pen = false; continue; }
        d += `${pen ? 'L' : 'M'}${s[0].toFixed(1)} ${s[1].toFixed(1)}`;
        pen = true;
      }
    }
    return d;
  }
  private draw(): void {
    const n = this.now;
    if (!n) { if (this.markup) this.svg.innerHTML = this.markup = ''; return; }
    const { vp } = this.deps.ed, pivot = n.start.pivot;
    let s = '';
    for (const l of n.streets) { const d = this.path(l); if (d) s += `<path class="al-street" d="${d}"/>`; }
    if (n.offer && !this.drag) s += `<path class="al-offer" d="${this.path(n.offer.street, 60)}"/>`;
    if (n.snap) {
      const { a, b } = n.snap.target, l = Math.hypot(b[0] - a[0], b[1] - a[1]), x = (b[0] - a[0]) / l * 25, y = (b[1] - a[1]) / l * 25;
      s += `<path class="al-snap" d="${this.path([[a[0] - x, a[1] - y], [b[0] + x, b[1] + y]])}"/>`;
    }
    // the ring round the plot, and north on it: the largest that is in sight
    const up = northOnPlan(n.pose.north), out = Math.max(...n.ring.map((p) => Math.hypot(p[0] - pivot[0], p[1] - pivot[1])));
    const at = (r: number) => this.onScreen([pivot[0] + up[0] * r, pivot[1] + up[1] * r]);
    if (!this.radius || this.drag?.how !== 'turn') {
      const view = vp.el.getBoundingClientRect(), card = this.card!.getBoundingClientRect();
      const free = (p: P2 | null) => !!p && p[0] > 24 && p[1] > 70 && p[0] < view.width - 24 && p[1] < view.height - 24
        && !(p[0] > card.left - view.left - 22 && p[0] < card.right - view.left + 22 && p[1] > card.top - view.top - 22 && p[1] < card.bottom - view.top + 22);
      this.radius = [1.08, 0.95, 0.8, 0.65, 0.5, 0.35, 0.2].map((k) => out * k).find((r) => free(at(r))) ?? out * 0.35;
    }
    const knob = at(this.radius), centre = this.onScreen(pivot);
    let ring = '';
    for (let i = 0; i <= 60; i++) { const p = this.onScreen([pivot[0] + Math.cos(i * Math.PI / 30) * this.radius, pivot[1] + Math.sin(i * Math.PI / 30) * this.radius]); ring += p ? `${ring && !ring.endsWith(' ') ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}` : ' '; }
    s += `<path class="al-ring" d="${ring}"/>`;
    if (centre && knob) s += `<path class="al-arm" d="M${centre.map((v) => v.toFixed(1)).join(' ')}L${knob.map((v) => v.toFixed(1)).join(' ')}"/>`;
    const deg = ((n.pose.north % 360) + 360) % 360, label = t('Turn the map: north is here');
    // the knob is kept, not made again: it may hold the focus or the finger
    if (!this.svg.querySelector('.al-lines')) this.svg.innerHTML = `<g class="al-lines" aria-hidden="true"></g><g class="al-knob" tabindex="0" role="slider" aria-valuemin="0" aria-valuemax="360"><circle class="al-reach" r="24"/><circle r="14"/><text aria-hidden="true">N</text></g>`;
    if (s !== this.markup) this.svg.querySelector('.al-lines')!.innerHTML = this.markup = s;
    const k = this.svg.querySelector<SVGGElement>('.al-knob')!;
    k.style.display = knob ? '' : 'none';
    if (knob) k.setAttribute('transform', `translate(${knob[0].toFixed(1)} ${knob[1].toFixed(1)})`);
    k.setAttribute('aria-label', label);
    k.setAttribute('aria-valuenow', deg.toFixed(1));
    k.setAttribute('aria-valuetext', `${deg.toFixed(1)}°`);
  }

  // --- the end --------------------------------------------------------------------------------------------------------
  private done(): void {
    const n = this.now!, { ed } = this.deps, change = geoChange(n.start, n.pose, n.was);
    if (!change) return this.stop('', true);
    const later = this.after();
    this.now = null;                                      // the edit's own events are not somebody else's change
    const refused = editRefusal(ed, ed.edit((d) => { applyCommands(d, [{ op: 'site.set', geo: change } as EditCommand]); }));
    if (refused) { this.now = n; this.error.textContent = typeof refused === 'string' ? refused : refused.message; return; }
    this.leave();
    // the map stays where it was put until the house is built with its new place; then Show's own is drawn again
    this.saving = n.ground;
    setTimeout(() => { if (this.saving === n.ground) this.release(); }, 10000);
    ed.toast([t('The plot is lined up with the map. Undo takes it back.'), ...later].join(' '));
  }
  /** End without changing anything. `back`: the view goes back too, as it only followed the plot. */
  stop(words = '', back = false): void {
    const n = this.now, { ed } = this.deps;
    if (!n) return;
    this.now = null;
    if (back && !(n.camera && ed.vp.restoreCamera(n.camera))) {
      ed.vp.camera.position.sub(n.panned);
      ed.vp.controls.target.sub(n.panned);
      ed.vp.controls.update();
    }
    this.leave();
    n.ground.dispose();
    holdGround(false);
    if (words) ed.toast(words);
  }
  private leave(): void {
    const { vp } = this.deps.ed, had = this.card?.contains(document.activeElement) || this.svg.contains(document.activeElement);
    clearTimeout(this.rest);
    this.listen(false);
    if (this.right) this.right.controls.mouseButtons.RIGHT = this.right.was;
    this.right = null;
    this.points.clear();
    this.drag = null;
    this.space = false;
    this.card?.remove();
    this.credit?.remove();
    this.card = null;
    this.svg.innerHTML = this.markup = '';
    vp.el.classList.remove('aligning', 'align-dragging');
    if (had && this.opener instanceof HTMLElement && this.opener.isConnected && this.opener.getClientRects().length) this.opener.focus({ preventScroll: true });
    vp.requestRender();
  }
  private release(): void {
    const ground = this.saving;
    if (!ground) return;
    this.saving = null;
    ground.dispose();
    holdGround(false);
  }
}

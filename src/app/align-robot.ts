// "Line up a robot's map" (#953): on the plan of its floor, or the whole plot, what the robot has told (areas, dock, the
// line it drove) lies faintly over the drawing. Drag and turn it until it fits, or pick two or three points on it and
// where each is in the drawing. Done is one `device.set` of the robot's `track.map`; the house's place on the map and
// all else stay as they are. The maths: core/robot-align.ts. The way of working is that of align-map.ts.
//
// - What the robot told comes from Home Assistant, only read, through the same backend as Live: its states, its places of
//   the last three hours, and a mower's own map by the rules of response-services.ts. Without Home Assistant there is
//   nothing to line up; the made-up robots are never used here, since the result is written to the house.
// - It listens on the window before anything else, so no tool gets the press. A change of floor, view, tool or house, an
//   undo or Render ends it.
import { toOwn, toSite } from '../core/frame.ts';
import { displayUnits, lenText, showLength } from '../core/display-units.ts';
import { closed } from '../viewer/robot-lines.ts';
import { about, alignedTrack, cleanFit, firstBase, fitPairs, guessFit, mapMiddle, mapNumbers, mapPoints, moved, MOST_PAIRS, nearest, nextBase, offText, ownDock, rectsMiddle, rigidMap, TOO_FAR, undoFit } from '../core/robot-align.ts';
import { VACUUM_MAPS } from '../core/robot-adapters/vacuum-watch.ts';
import { RobotWatch } from '../core/robot-adapters/watch.ts';
import type { HeardHistory } from '../core/robot-adapters/gps.ts';
import { robotReads } from '../core/response-services.ts';
import { mapDoubt, mapOn, placedTrack, type MapOn, type ToldMap } from '../core/robot-map.ts';
import { applyFit, composeFits, MAP_SOURCES, middleOf, NO_FIT, type FitResult, type PointPair, type RobotDevice, type RobotDoubt, type RobotMapFit, type RobotTrack } from '../core/robot-track.ts';
import type { P2 } from '../core/spec.ts';
import { doubtHeard, followedRobots } from './align-robot-open.ts';
import { askConfirm } from './ask-dialog.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, numberField, type Field } from './controls.ts';
import { lockedWords } from './design-session.ts';
import { dragEscape } from './drag-escape.ts';
import type { Editor } from './editor.ts';
import { inPanel } from '../ha/panel-channel.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';
import { sheetLower } from './phone-sheet.ts';
import { doubtWords } from './robot-doubt-words.ts';
import { haAvailability } from './ha-availability.ts';
import { devServerBackend, houseKey, panelBackend, type LiveBackend } from './render-live.ts';
import { shortcutFor } from './shortcuts.ts';

export interface AlignRobotDeps {
  ed: Editor;
  goTo: (level: string) => void;
  showPlan: () => void;
  setTool: (name: string) => void;
  tool: () => string;
  busy: () => boolean;
  leaveRender: () => void;
}
const STEP = 0.1, LONG = 1;
/** Keys that only change what is seen, or that end it by themselves; the others would draw or delete. */
const OTHERS = /^(view:|site$|fit|zoom-|help$|grid|look:|view-)/;
const ENDED = (): string => t('Lining up the robot\'s map has ended. Nothing was changed.');

interface Running {
  robot: RobotDevice;
  rigid: boolean;
  backend: LiveBackend;
  offs: (() => void)[];
  watch: RobotWatch | null;
  /** Home Assistant's panel asks only what the published house names (#988), and that is not this robot. */
  unpublished?: boolean;
  /** The robot's map to the site as it is drawn before anything is moved here. */
  base: RobotMapFit;
  track: RobotTrack | null;
  /** What is moved here, on top of `base`. */
  d: RobotMapFit;
  middle: P2 | null;
  picking: boolean;
  pairs: PointPair[];
  /** The point taken on the robot's map, still without its place in the drawing. */
  open: P2 | null;
  fit: FitResult | null;
  z: number;
  key: string;
  /** The floor this map is put on. */
  floor: string;
  /** A vacuum with maps of its own (#957): what it tells of the one it uses now, which that is in the house file, and what
   *  is wrong with it there. */
  told: ToldMap | null;
  on: MapOn | null;
  mapId: string;
  doubt: RobotDoubt | null;
}
type Drag = { how: 'move' | 'turn'; raw: RobotMapFit; from: P2; grab: number; at: P2 | null } | { how: 'tap'; at: P2 } | { how: 'two'; raw: RobotMapFit; angle: number; span: number; mid: P2; does: 'turn' | 'view' | null };

export class AlignRobot {
  private now: Running | null = null;
  private starting = false;
  private readonly svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private markup = '';
  private card: HTMLElement | null = null;
  private body!: HTMLElement;
  private said!: HTMLElement;
  private why!: HTMLElement;
  private error!: HTMLElement;
  private fields: { east: Field; north: Field; turn: Field; size?: Field } | null = null;
  private written = new WeakMap<Element, string>();
  private points = new Map<number, P2>();
  private drag: Drag | null = null;
  private space = false;
  private opener: Element | null = null;
  private offEscape = (): void => {};

  constructor(private readonly deps: AlignRobotDeps, private readonly backend: () => LiveBackend = () => (inPanel() ? panelBackend(() => deps.ed.raw) : devServerBackend())) {
    const { ed } = deps;
    this.svg.setAttribute('class', 'align-marks align-robot-marks');
    ed.vp.renderer.domElement.after(this.svg);
    const before = ed.vp.onRender;
    ed.vp.onRender = () => { before?.(); if (this.now?.key && this.viewKey() !== this.now.key) this.stop(this.changed() ? ENDED() : ''); this.draw(); };
    ed.on((what) => { if (this.now && (what === 'doc' || ed.alternative !== null || ed.designs)) this.stop(ENDED()); });
  }

  /** For tests. */
  get state(): { id: string; floor: string; doubt: RobotDoubt | null; d: RobotMapFit; base: RobotMapFit; pairs: number; error: number | null; heard: boolean; picking: boolean } | null {
    const n = this.now;
    return n && { id: n.robot.id, floor: n.floor, doubt: n.doubt, d: n.d, base: n.base, pairs: n.pairs.length, error: n.fit?.error ?? null, heard: !!n.track, picking: n.picking };
  }

  // --- starting -------------------------------------------------------------------------------------------------------
  async start(id?: string): Promise<void> {
    const { deps } = this, { ed } = deps, doc = ed.doc;
    if (this.now && (!id || id === this.now.robot.id)) return this.card?.focus();
    if (this.starting) return;
    if (!doc || !ed.house || ed.error) return ed.toast(t('Open a house first.'));
    if (ed.lookOnly()) return;
    if (ed.designs) return ed.toast(lockedWords(ed.designs.buildings), { label: t('Back to present'), run: () => ed.leaveDesigns() });
    if (deps.busy()) return ed.toast(t('Finish or cancel what you are drawing first'));
    const all = followedRobots(ed), robot = all.find((r) => r.id === id) ?? all[0];
    if (!robot) return ed.toast(t('No mower or vacuum in this house says where it is yet.'));
    if (rigidMap(robot) && !ed.house.site.geo) return ed.toast(t('Place the house on the map first. After that the robot\'s map can be lined up.'));
    this.opener = document.activeElement;
    this.starting = true;
    try {
      const ha = await haAvailability();
      if (!ha.ok) return ed.toast(t('The robot\'s map comes from Home Assistant. Connect it first, under Settings ▸ Home Assistant…'));
      if (ed.doc !== doc || ed.designs || ed.alternative !== null || !ed.house) return;      // another house meanwhile
      this.stop();
      deps.leaveRender();
      document.dispatchEvent(new CustomEvent('display-list-open', { detail: 'align-robot' }));    // Show, Studies and Views close
      deps.goTo(robot.floor);
      deps.showPlan();
      deps.setTool('select');
      this.begin(robot, all);
    } finally { this.starting = false; }
  }
  private viewKey(): string {
    const { vp } = this.deps.ed;
    return [vp.mode, vp.site, vp.roof, vp.floor, this.deps.tool(), vp.el.classList.contains('rendering')].join();
  }

  private begin(robot: RobotDevice, all: RobotDevice[]): void {
    const { ed } = this.deps, { vp } = ed, backend = this.backend(), { track } = robot, pos = track.position;
    ed.select(null);
    const maps = MAP_SOURCES.includes(track.source), bare = ({ offset, rotate, scale, mirror }: RobotMapFit): RobotMapFit => ({ offset, rotate, scale, ...(mirror && { mirror }) });
    const n: Running = this.now = { robot, floor: robot.floor, told: null, on: null, mapId: '', doubt: null, rigid: rigidMap(robot), backend, offs: [], watch: null, base: track.map ? bare(track.map) : NO_FIT, track: null, d: NO_FIT, middle: null, picking: false, pairs: [], open: null, fit: null,
      z: vp.site ? ed.house!.site.grade ?? 0 : vp.floors[vp.floor]?.z ?? 0, key: '' };
    vp.el.classList.add('aligning', 'aligning-robot');
    vp.el.append(this.card = this.makeCard(all));
    sheetLower();
    n.key = this.viewKey();
    this.listen(true);
    this.refresh();
    this.card.focus({ preventScroll: true });

    const places = typeof pos === 'string' ? [pos] : pos ? ('lat' in pos ? [pos.lat, pos.lon] : [pos.x, pos.y]) : track.source === 'gps' && track.entity ? [track.entity] : [];
    const entities = [...new Set([...places, robot.entity, robot.activity, track.entity, track.selected].filter((e): e is string => !!e))];
    let past: HeardHistory | null = null;
    const { at: _, ...told } = robot, { maps: _maps, floors: _floors, ...source } = track;
    // the dock it tells of, never the one that is drawn; and its map as it lies on `base`, whichever one it is
    const listen = () => { n.watch = new RobotWatch([{ ...told, track: { ...source, map: n.base } }], ed.house!.site.geo); if (past) for (const k of n.watch.trackers) k.fill(past); };
    const hear = () => {
      if (this.now !== n) return;
      const states = backend.states.snapshot(), read = VACUUM_MAPS[track.source] as (typeof VACUUM_MAPS)[string] | undefined, attrs = states[track.entity ?? '']?.attributes ?? {};
      const numbersOf = () => { const own = read?.(attrs); return own ? mapNumbers(own) : []; };
      if (!n.watch) {                                     // the size of a map nobody has placed is read from its numbers
        const numbers = read ? numbersOf() : places.flatMap((id) => [Number(states[id]?.state), ...(past?.[id] ?? []).map((r) => Number(r.state))]);
        if (!n.rigid && !track.map && (read || track.source === 'sensors') && !numbers.some(Number.isFinite)) return;
        n.base = track.map ? bare(track.map) : maps ? nextBase(robot, numbers, attrs.calibration_points) : firstBase(robot, numbers, attrs.calibration_points);
        listen();
      }
      const answers = backend.states.answers?.();
      n.watch!.hear(states, answers);
      const tells = maps ? n.watch!.trackers[0]?.told : null;
      if (tells) {
        n.told = tells;
        n.on = mapOn(track, robot.floor, tells);
        n.doubt = (n.on && mapDoubt(robot, n.on, tells)) ?? (n.on?.fit && doubtHeard(ed, robot.id) === 'outside' ? 'outside' : null);
        const id = JSON.stringify([tells.names, n.on?.key, !!n.on?.fit]);
        if (id !== n.mapId) {                             // it says which map it uses, or has changed to another
          const base = n.on?.fit ? bare(n.on.fit) : tells.names.length || tells.signature ? nextBase(robot, numbersOf(), attrs.calibration_points) : n.base, floor = n.on?.fit ? n.on.floor : n.floor, first = !n.mapId;
          const anew = !first || JSON.stringify(base) !== JSON.stringify(n.base);
          n.mapId = id;
          if (anew) {
            Object.assign(n, { base, d: NO_FIT, track: null, middle: null, pairs: [], open: null, fit: null });
            listen();
            n.watch!.hear(states, answers);
          }
          if (floor !== n.floor) this.toFloor(floor); else if (anew) this.fill();
        }
      }
      const k = n.watch!.tracks(Date.now())[0] ?? null;
      if (k && !n.track && !n.rigid && (!(maps ? n.on?.fit : track.map) || n.doubt === 'changed')) {      // never placed: begin in the middle of what is drawn
        const from = mapMiddle(k), to = this.drawnMiddle(), box = this.drawnBox();
        // a new map of the home stays where the old one lay while that is over the drawing: it may lie right after all
        if (from && to && !(n.on?.fit && box && from[0] > box[0] && from[1] > box[1] && from[0] < box[2] && from[1] < box[3])) n.d = moved(NO_FIT, [to[0] - from[0], to[1] - from[1]]);
      }
      n.track = k;
      if (k && !n.middle) n.middle = mapMiddle(k);
      this.refresh();
    };
    n.offs.push(backend.states.subscribe(hear), backend.states.onData((r) => { if (r.code === 'not_published' && this.now === n) { n.unpublished = true; this.refresh(); } }), () => backend.states.close());
    const reads = robotReads(ed.raw).filter((r) => r.entity === (track.entity ?? robot.entity));
    const go = () => { if (this.now === n) { backend.states.setScope(houseKey(ed.source?.label, ed.source?.name), entities, reads); hear(); } };
    const end = new Date(), start = new Date(end.getTime() - 3 * 3600e3);
    if (places.length) void backend.places(places, start.toISOString(), end.toISOString()).then((p) => { past = p as HeardHistory; }, () => { /* no history: it begins now */ }).then(go);
    else go();
  }

  /** Another floor under the robot's map. */
  private toFloor(id: string): void {
    const n = this.now!, { ed } = this.deps;
    if (!ed.house!.floors.some((f) => f.id === id)) return this.fill();
    n.floor = id; n.key = '';
    this.deps.goTo(id);
    this.deps.showPlan();
    n.z = ed.vp.floors[ed.vp.floor]?.z ?? 0;
    n.key = this.viewKey();
    this.fill();
    this.refresh();
  }

  // --- the drawing under it ---------------------------------------------------------------------------------------------
  /** Corners a point catches on in the drawing: the walls' ends, the plot's corners, things that stand on it. */
  private drawnPoints(): P2[] {
    const n = this.now!, house = this.deps.ed.house!, out: P2[] = [];
    for (const f of house.floors) {
      if (n.floor !== 'site' ? f.id !== n.floor : f !== house.floors[0] && (f.z ?? 0) !== 0) continue;
      const corners = ([x0, y0, x1, y1]: readonly number[]) => ([[x0!, y0!], [x1!, y0!], [x1!, y1!], [x0!, y1!]] as P2[]).map((p) => toSite(f.frame, p));
      for (const w of f.walls) if (w.angle === undefined) out.push(...corners(w.rect)); else if (w.line) out.push(toSite(f.frame, w.line[0]), toSite(f.frame, w.line[1]));
      for (const r of f.rooms) out.push(...(r.points ? r.points.map((p) => toSite(f.frame, p)) : r.rects.flatMap(corners)));
      if (n.floor !== 'site') for (const it of f.devices) if (it.at) out.push(toSite(f.frame, it.at));
    }
    if (n.floor === 'site') {
      const [x0, y0, x1, y1] = house.site.plot, ring = house.site.parcel?.outline;
      out.push(...(ring && ring.length > 2 ? ring : [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[]));
      for (const it of house.site.outdoor ?? []) if (it.at) out.push([it.at[0]!, it.at[1]!]);
      for (const f of house.site.features ?? []) for (const p of (f as { points?: P2[] }).points ?? []) out.push([p[0], p[1]]);
    }
    return out;
  }
  private drawnBox(): [number, number, number, number] | null {
    const ps = this.drawnPoints(), xs = ps.map((p) => p[0]), ys = ps.map((p) => p[1]);
    return ps.length ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] : null;
  }
  private drawnMiddle(): P2 | null { const b = this.drawnBox(); return b && [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; }
  private guess(): ReturnType<typeof guessFit> {
    const n = this.now!, f = this.deps.ed.house!.floors.find((x) => x.id === n.floor);
    return n.track && guessFit(n.track, { ...(n.robot.at && n.floor === n.robot.floor && { dock: n.robot.at }), rooms: (f?.rooms ?? []).flatMap((r) => { const m = !r.name ? null : r.points ? middleOf(r.points) : rectsMiddle(r.rects); return m ? [{ name: r.name!, middle: toSite(f!.frame, m) }] : []; }) }, n.rigid);
  }

  // --- the card -------------------------------------------------------------------------------------------------------
  private button(text: string, id: string, run: (e: MouseEvent) => void, attrs: Record<string, string> = {}): HTMLButtonElement {
    const b = h('button', { type: 'button', 'data-align': id, ...attrs }, text) as HTMLButtonElement;
    b.onclick = run;
    return b;
  }
  private makeCard(all: RobotDevice[]): HTMLElement {
    const n = this.now!, title = t('Line up the robot\'s map'), name = (r: RobotDevice) => r.name ?? (r.kind === 'mower' ? t('Mower') : t('Vacuum'));
    this.said = h('p', { class: 'al-said', role: 'status', 'data-align': 'said' });
    this.error = h('p', { class: 'al-error', role: 'alert', 'data-align': 'error' });
    this.body = h('div', {});
    const which: Node[] = [];
    if (all.length > 1) {
      const pick = h('select', { id: 'align-robot', 'data-align': 'robot' }, ...all.map((r) => h('option', { value: r.id }, name(r)))) as HTMLSelectElement;
      pick.value = n.robot.id;
      pick.onchange = async () => {
        const to = pick.value;
        if (this.changed() && !await askConfirm(t('Leave this robot\'s map as it was?'), t('What you moved here is not kept until you press Done.'), t('Leave it'))) { pick.value = n.robot.id; return; }
        if (this.now === n) void this.start(to);
      };
      which.push(h('div', { class: 'al-source' }, h('label', { for: 'align-robot' }, t('Robot')), pick));
    }
    const { house } = this.deps.ed;
    if (MAP_SOURCES.includes(n.robot.track.source) && house!.floors.length > 1) {      // which floor its map is of (#957)
      const pick = h('select', { id: 'align-floor', 'data-align': 'floor' }, ...house!.floors.map((f) => h('option', { value: f.id }, f.name ?? f.id))) as HTMLSelectElement;
      pick.onchange = () => { if (this.now === n) this.toFloor(pick.value); };
      which.push(h('div', { class: 'al-source', hidden: '' }, h('label', { for: 'align-floor' }, t('The map is of')), pick));
    }
    this.why = h('p', { class: 'al-doubt', 'data-align': 'doubt', hidden: '' });
    const ways = h('div', { class: 'al-ways', role: 'group', 'aria-label': t('How to line it up') },
      this.button(t('Drag and turn'), 'way-drag', () => this.way(false)), this.button(t('Pick points'), 'way-points', () => this.way(true)));
    this.fill();
    return h('section', { class: 'align-card', 'data-holds-pointer': '', role: 'region', tabindex: '-1', 'aria-label': title },
      h('header', {}, h('h4', {}, title), h('div', { class: 'al-acts' }, this.button(t('Cancel'), 'cancel', () => this.stop()), this.button(t('Done'), 'done', () => void this.done(), { class: 'primary' }))),
      h('div', { class: 'al-body' }, h('p', { class: 'al-what' }, t('This moves the robot\'s map over the drawing. The house and its place on the map stay.')),
        ...which, this.why, ways, this.said, this.error, this.body));
  }
  /** What the way chosen has: small steps and numbers, or the points. */
  private fill(): void {
    const n = this.now!, coarse = matchMedia('(pointer: coarse)').matches;
    this.fields = null;
    if (n.picking) {
      this.body.replaceChildren(
        h('ol', { class: 'al-pairs', 'data-align': 'pairs' }),
        h('div', { class: 'al-ways' }, this.button(t('Take back the last point'), 'back', () => this.back())),
        h('p', { class: 'al-hint' }, coarse ? t('Tap a place on the robot\'s map, then the same place in the drawing. Two fingers move and zoom the view.')
          : t('Click a place on the robot\'s map, then the same place in the drawing. Corners catch; hold Alt to place freely. Two points are enough, a third shows how well it fits.')));
      return;
    }
    const pad = h('div', { class: 'al-pad', role: 'group', 'aria-label': t('Small steps') });
    for (const [id, sign, label, run] of [
      ['left', '←', t('Move the map left'), (by: number) => this.nudge(-by, 0)], ['up', '↑', t('Move the map up'), (by: number) => this.nudge(0, by)],
      ['down', '↓', t('Move the map down'), (by: number) => this.nudge(0, -by)], ['right', '→', t('Move the map right'), (by: number) => this.nudge(by, 0)],
      ['ccw', '⟲', t('Turn the map anticlockwise'), (by: number) => this.turnBy(by)], ['cw', '⟳', t('Turn the map clockwise'), (by: number) => this.turnBy(-by)],
    ] as const) pad.append(this.button(sign, id, (e) => run(e.shiftKey ? LONG : STEP), { 'aria-label': label, title: label }));
    const field = (id: string, label: string, unit: 'm' | '°' | '%', set: (v: number) => RobotMapFit | null) => {
      const f = numberField({ id: `align-${id}`, label, unit, value: 0, commit: (v) => { const d = set(v ?? 0); if (d) this.set(d); else this.refresh(); } });
      return { f, row: h('div', { class: 'al-field' }, h('label', { for: f.input.id }, label), h('span', {}, ...f.nodes)) };
    };
    const at = () => this.centre(), was = () => n.middle ?? [0, 0] as P2;
    const east = field('east', t('Moved right'), 'm', (v) => moved(n.d, [was()[0] + v - at()[0], 0]));
    const north = field('north', t('Moved up'), 'm', (v) => moved(n.d, [0, was()[1] + v - at()[1]]));
    const turn = field('turn', t('Turned clockwise'), '°', (v) => about(n.d, at(), { turn: -v - n.d.rotate }));
    const size = n.rigid ? null : field('size', t('Size'), '%', (v) => (v > 0 ? about(n.d, at(), { size: v / 100 / n.d.scale }) : null));
    this.fields = { east: east.f, north: north.f, turn: turn.f, ...(size && { size: size.f }) };
    const offer = h('div', { class: 'al-ways', 'data-align': 'offers' });
    if (!n.rigid) offer.append(this.button(t('Turn it over'), 'mirror', () => this.set(about(n.d, at(), { mirror: true })), { title: t('For a map whose left and right are the wrong way round') }));
    this.body.replaceChildren(pad, h('div', { class: 'al-fields' }, east.row, north.row, turn.row, ...(size ? [size.row] : [])), offer,
      h('p', { class: 'al-hint' }, coarse ? t('One finger moves the robot\'s map. Two fingers turn it, or move and zoom the view.')
        : t('Drag the robot\'s map. The round handle turns it; the arrow keys move it and Q and E turn it, Shift for longer steps. Space and drag moves the view.')));
  }
  private way(picking: boolean): void {
    const n = this.now!;
    if (n.picking === picking) return;
    n.picking = picking;
    n.pairs = []; n.open = null; n.fit = null;
    this.fill();
    this.refresh();
    this.card!.querySelector<HTMLElement>(`[data-align=way-${picking ? 'points' : 'drag'}]`)?.focus({ preventScroll: true });
  }

  // --- moving ---------------------------------------------------------------------------------------------------------
  /** Where the middle of the robot's map is now. */
  private centre(): P2 { const n = this.now!; return applyFit(n.d, n.middle ?? [0, 0]); }
  private changed(): boolean {
    const n = this.now;
    if (!n?.track) return false;
    if (!n.told) return !!alignedTrack(n.robot.track, n.d, n.base);
    return !n.on?.fit || n.floor !== n.on.floor || !!alignedTrack({ ...n.robot.track, map: n.base }, n.d, n.base);
  }
  /** The robot's `track` as Done writes it; null: as it is. A vacuum's map is written with what it can be known by (#957). */
  private result(): Record<string, unknown> | null {
    const n = this.now!, raw = (this.deps.ed.doc!.findItem(n.robot.id)?.item as { track?: Record<string, unknown> } | undefined)?.track ?? { ...n.robot.track };
    if (!n.told) return alignedTrack(n.robot.track, n.d, n.base);
    // it was heard outside every room, and this is where its map lies all the same: some rooms are not drawn
    const same = n.doubt !== 'new' && n.doubt !== 'changed', outside = same && (!!n.on?.fit?.outside || (n.doubt === 'outside' && !this.changed()));
    return placedTrack(raw, n.robot.floor, n.told, n.floor, cleanFit(composeFits(n.base, n.d)), outside);
  }
  private set(d: RobotMapFit): void { this.now!.d = d; this.refresh(); }
  private nudge(right: number, up: number): void {
    const { vp } = this.deps.ed, a = vp.groundAxes(), o = toSite(vp.placedAs, [0, 0]), v = toSite(vp.placedAs, [a.right[0] * right + a.up[0] * up, a.right[1] * right + a.up[1] * up]);
    this.set(moved(this.now!.d, [v[0] - o[0], v[1] - o[1]]));
  }
  private turnBy(deg: number): void { this.set(about(this.now!.d, this.centre(), { turn: deg })); }

  /** A place taken: first on the robot's map, then in the drawing. With two pairs the map goes there at once. */
  private pick(p: P2, free: boolean): void {
    const n = this.now!, near = this.deps.ed.vp.metresPerPixel() * (matchMedia('(pointer: coarse)').matches ? 24 : 14);
    if (!n.track) return;
    if (!n.open) {
      if (n.pairs.length >= MOST_PAIRS) return;
      const places = mapPoints(n.track), got = free ? null : nearest(places.map((q) => applyFit(n.d, q)), p, near);
      n.open = undoFit(n.d, got ?? p);
    } else {
      n.pairs.push({ from: n.open, to: (free ? null : nearest(this.drawnPoints(), p, near)) ?? p });
      n.open = null;
      this.fitNow();
    }
    this.refresh();
  }
  private fitNow(): void {
    const n = this.now!;
    n.fit = fitPairs(n.pairs, n.rigid, !!n.d.mirror);
    if (n.fit) n.d = n.fit.fit;
  }
  private back(): void {
    const n = this.now!;
    if (n.open) n.open = null; else { n.pairs.pop(); this.fitNow(); }
    this.refresh();
  }

  private refresh(): void {
    const n = this.now;
    if (!n || !this.card) return;
    const show = (f: Field, v: number) => { f.set(String(Math.round(v * 100) / 100 + 0)); this.written.set(f.input, f.input.value); };
    const m = n.middle ?? [0, 0], c = this.centre(), e = c[0] - m[0], u = c[1] - m[1];
    if (this.fields && !this.card.contains(document.activeElement?.closest?.('input') ?? null)) {
      show(this.fields.east, e); show(this.fields.north, u); show(this.fields.turn, -n.d.rotate);
      if (this.fields.size) show(this.fields.size, n.d.scale * 100);
    } else if (this.fields) for (const [f, v] of [[this.fields.east, e], [this.fields.north, u], [this.fields.turn, -n.d.rotate], [this.fields.size, n.d.scale * 100]] as const) if (f && (f.input !== document.activeElement || this.written.get(f.input) === f.input.value)) show(f, v);
    const floor = this.card.querySelector<HTMLSelectElement>('[data-align=floor]');
    if (floor) { floor.closest<HTMLElement>('.al-source')!.hidden = !n.told?.names.length && !n.told?.signature; floor.value = n.floor; }
    const why = n.doubt ? doubtWords(n.doubt, n.robot.name ?? t('Vacuum')) : '';
    if (this.why.textContent !== why) this.why.textContent = why;
    this.why.hidden = !why;
    const words = this.words(e, u);
    if (this.said.textContent !== words) this.said.textContent = words;
    this.card.querySelectorAll('[data-align^=way-]').forEach((b) => b.setAttribute('aria-pressed', String((b.getAttribute('data-align') === 'way-points') === n.picking)));
    this.card.querySelector<HTMLButtonElement>('[data-align=done]')!.disabled = !n.track;
    this.svg.classList.toggle('picking', n.picking);
    const list = this.card.querySelector('[data-align=pairs]');
    if (list) list.replaceChildren(...n.pairs.map((_, i) => h('li', {}, n.fit && n.pairs.length > 1 ? t('{distance} off', { distance: off(n.fit.residuals[i]!) }) : t('chosen'))), ...(n.open ? [h('li', {}, t('now the same place in the drawing'))] : []));
    const back = this.card.querySelector<HTMLButtonElement>('[data-align=back]');
    if (back) back.disabled = !n.open && !n.pairs.length;
    const offers = this.card.querySelector('[data-align=offers]');
    if (offers && !offers.querySelector('[data-align=guess]')) {
      const g = this.guess();
      if (g) offers.prepend(this.button(g.by === 'rooms' ? t('Put its rooms on the drawn rooms') : t('Put its dock where it is drawn'), 'guess', () => { const now = this.guess(); if (now) this.set(now.fit); }));
    }
    this.deps.ed.vp.requestRender();
  }
  private words(e: number, u: number): string {
    const n = this.now!;
    const unpublished = n.unpublished ? t('The robot is asked for its map once the house is published with it.') : '';
    if (!n.track && unpublished) return unpublished;
    if (!n.track && (n.robot.track.source === 'roborock' || n.robot.track.source === 'ecovacs')) return t('This robot only says where it is while it drives, about twice a minute. Start it and wait a little.');
    if (!n.track) return t('Waiting for the robot to say where it is…');
    if (n.picking) {
      if (n.open) return t('Now choose the same place in the drawing.');
      if (n.pairs.length < 2) return n.pairs.length ? t('Choose a second place on the robot\'s map.') : t('Choose a place on the robot\'s map.');
      if (!n.fit) return t('The points lie too near each other. Take one back.');
      if (n.pairs.length === 2 && !n.rigid) return t('Two points always meet. A third shows how well it fits.');
      return t('The points are about {distance} off.', { distance: off(n.fit.error) });
    }
    if (!this.changed()) return unpublished || (n.doubt ? t('Not moved yet. If it lies right as it is, press Done.') : t('Not moved yet.'));
    return t('Moved {distance}, turned {angle}°.', { distance: lenText(Math.hypot(e, u), 1), angle: Math.abs(n.d.rotate).toFixed(1) });
  }

  // --- the pointer ----------------------------------------------------------------------------------------------------
  private ground(e: { clientX: number; clientY: number }): P2 | null { const { vp } = this.deps.ed, p = vp.floorPoint(e, this.now!.z); return p && toSite(vp.placedAs, p); }
  private two(): { angle: number; span: number; mid: P2 } {
    const [a, b] = [...this.points.values()] as [P2, P2];
    return { angle: Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI, span: Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
  }
  private readonly press = (e: PointerEvent): void => {
    const canvas = this.deps.ed.vp.renderer.domElement, knob = !!(e.target as Element).closest?.('.al-knob'), n = this.now!;
    if ((e.target !== canvas && !knob) || (e.pointerType === 'mouse' && e.button !== 0) || this.space) return;
    this.keep(e);
    e.preventDefault();
    this.points.set(e.pointerId, [e.clientX, e.clientY]);
    try { canvas.setPointerCapture(e.pointerId); } catch { /* the pointer is gone */ }
    const at = this.ground(e);
    if (this.points.size === 2) {
      const two = this.two();
      this.drag = { how: 'two', raw: n.d, angle: two.angle, span: two.span, mid: two.mid, does: n.picking ? 'view' : null };
    } else if (this.points.size === 1 && at && n.picking) this.drag = { how: 'tap', at: [e.clientX, e.clientY] };
    else if (this.points.size === 1 && at && n.track) {
      const before = n.d, c = this.centre();
      this.offEscape();
      this.offEscape = dragEscape(() => { if (this.now !== n || !this.drag) return false; this.letGo(); this.set(before); return true; });
      this.drag = { how: knob ? 'turn' : 'move', raw: n.d, from: at, at: [e.clientX, e.clientY], grab: Math.atan2(at[1] - c[1], at[0] - c[0]) };
      this.deps.ed.vp.el.classList.add('align-dragging');
    }
    if (knob) this.svg.querySelector<SVGElement>('.al-knob')?.focus(); else this.card?.focus({ preventScroll: true });
  };
  private readonly move = (e: PointerEvent): void => {
    if (!this.points.has(e.pointerId)) {
      if (e.target === this.deps.ed.vp.renderer.domElement && !e.buttons) this.keep(e);      // no tool looks at what is under it
      return;
    }
    this.keep(e);
    const n = this.now!, d = this.drag, { vp } = this.deps.ed;
    this.points.set(e.pointerId, [e.clientX, e.clientY]);
    if (!d || d.how === 'tap') return;
    if (d.how === 'two') {
      if (this.points.size < 2) return;
      const two = this.two(), turn = ((two.angle - d.angle + 540) % 360) - 180;
      if (!d.does) {
        if (Math.abs(turn) > 4) d.does = 'turn'; else if (Math.abs(Math.log(two.span / d.span)) > 0.12 || Math.hypot(two.mid[0] - d.mid[0], two.mid[1] - d.mid[1]) > 14) d.does = 'view'; else return;
        d.angle = two.angle; d.span = two.span; d.mid = two.mid;
        return;
      }
      if (d.does === 'view') {
        const mpp = vp.metresPerPixel();
        vp.panBy((d.mid[0] - two.mid[0]) * mpp, (two.mid[1] - d.mid[1]) * mpp);
        vp.zoomBy(two.span / d.span);
        d.span = two.span; d.mid = two.mid;
        return;
      }
      return this.set(about(d.raw, applyFit(d.raw, n.middle ?? [0, 0]), { turn: -turn }));      // the screen's y goes down
    }
    if (d.at) {                                                            // a press that trembles moves nothing
      if (Math.hypot(e.clientX - d.at[0], e.clientY - d.at[1]) < (e.pointerType === 'mouse' ? 3 : 8)) return;
      d.at = null;
    }
    const at = this.ground(e);
    if (!at) return;
    if (d.how === 'move') return this.set(moved(d.raw, [at[0] - d.from[0], at[1] - d.from[1]]));
    const c = applyFit(d.raw, n.middle ?? [0, 0]);
    this.set(about(d.raw, c, { turn: (Math.atan2(at[1] - c[1], at[0] - c[0]) - d.grab) * 180 / Math.PI }));
  };
  private readonly lift = (e: PointerEvent): void => {
    if (!this.points.delete(e.pointerId)) return;
    this.keep(e);
    const d = this.drag;
    if (this.points.size) { this.drag = null; return; }                    // the finger that stays does nothing more
    this.letGo();
    if (d?.how === 'tap' && e.type === 'pointerup' && Math.hypot(e.clientX - d.at[0], e.clientY - d.at[1]) < 10) { const at = this.ground(e); if (at) this.pick(at, e.altKey); }
  };
  private readonly letGo = (): void => {
    this.offEscape();
    this.offEscape = () => {};
    this.points.clear();
    this.drag = null;
    this.deps.ed.vp.el.classList.remove('align-dragging');
  };
  private readonly still = (e: Event): void => { if (e.target === this.deps.ed.vp.renderer.domElement) this.keep(e); };
  private keep(e: Event): void { e.stopImmediatePropagation(); }

  // --- the keyboard ---------------------------------------------------------------------------------------------------
  private readonly keyUp = (e: KeyboardEvent): void => { if (e.code === 'Space') this.space = false; };
  private readonly key = (e: KeyboardEvent): void => {
    if (document.querySelector('dialog[open], #find, #help:not(.hidden):not([hidden])')) return;
    const at = e.target as HTMLElement, own = !!this.card?.contains(at), typing = at.matches?.('input:not([type=checkbox]), select, textarea, [contenteditable]');
    const k = e.key.toLowerCase(), eat = () => { e.preventDefault(); this.keep(e); }, n = this.now!;
    if (e.key === 'Escape') {
      if (typing && (!own || (at instanceof HTMLInputElement && this.written.get(at) !== at.value))) return;       // the field takes its own back first
      eat();
      return n.open ? this.back() : this.stop();
    }
    if (typing) return;
    if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.shiftKey) { if (this.undone()) eat(); return; }
    if (e.ctrlKey || e.metaKey) { if ('cvdx'.includes(k)) eat(); return; }
    if (e.key === 'Tab' || /^(F\d+|PageUp|PageDown|Home|Shift|Alt|Control|Meta)$/.test(e.key)) return;
    if (e.code === 'Space') { if (!at.closest?.('button, a, summary')) this.space = true; return; }
    if (e.key === 'Enter') { if (at.closest?.('button, a, summary')) return; eat(); void this.done(); return; }
    if ((e.key === 'Backspace' || e.key === 'Delete') && n.picking) { eat(); return this.back(); }
    const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, P2>)[e.key], by = e.altKey ? STEP / 10 : e.shiftKey ? LONG : STEP;
    if (way) {
      if (at.closest?.('.display-list, .menu, [role=tablist], [role=menu]')) return;
      eat();
      if (n.picking) return;
      return at.closest?.('.al-knob') ? this.turnBy(-by * (way[0] || way[1])) : this.nudge(way[0] * by, way[1] * by);
    }
    if ((k === 'q' || k === 'e') && !n.picking) { eat(); return this.turnBy(k === 'e' ? -by : by); }
    if (!OTHERS.test(shortcutFor(e)?.id ?? '')) this.keep(e);              // it would draw, delete or take another tool
  };
  /** Undo here takes back the last point, or ends without a change. True: it is dealt with. */
  private undone(): boolean {
    const n = this.now!;
    if (n.open || n.pairs.length) { this.back(); return true; }
    const was = this.changed();
    this.stop(was ? t('The robot\'s map is back as it was. Nothing was changed.') : '');
    return was;
  }
  private readonly undoButton = (e: Event): void => {
    if ((e.target as Element).closest?.('#undo') && this.undone()) { e.preventDefault(); this.keep(e); }
  };
  private listen(on: boolean): void {
    const f = on ? window.addEventListener.bind(window) : window.removeEventListener.bind(window);
    const all: [string, (e: any) => void][] = [['pointerdown', this.press], ['pointermove', this.move], ['pointerup', this.lift], ['pointercancel', this.lift],
      ['dblclick', this.still], ['keydown', this.key], ['keyup', this.keyUp], ['click', this.undoButton]];
    for (const [name, run] of all) f(name, run, true);
    f('blur', this.letGo);
  }

  // --- the marks over the drawing ---------------------------------------------------------------------------------------
  private onScreen(p: P2): P2 { const { vp } = this.deps.ed, [x, y] = toOwn(vp.placedAs, p), s = vp.toScreen([x, y, this.now!.z]); return [s[0], s[1]]; }
  private draw(): void {
    const n = this.now;
    if (!n?.track) { if (this.markup) this.svg.innerHTML = this.markup = ''; return; }
    const k = n.track, on = (p: P2) => this.onScreen(applyFit(n.d, p)), x = (p: P2) => p.map((v) => v.toFixed(1)).join(' ');
    const run = (l: readonly P2[]) => (l.length < 2 ? '' : 'M' + l.map((p) => x(on(p))).join('L'));
    let s = '';
    for (const a of k.areas) s += `<path class="ar-area ar-${a.kind}" d="${run(closed(a.outline))}Z"/>`;
    for (const [cls, ls] of [['ar-route', k.route], ['ar-trail', [...k.done, ...k.trail]]] as const) { const d = ls.map(run).join(''); if (d) s += `<path class="${cls}" d="${d}"/>`; }
    const spot = (cls: string, p: P2, r: number) => { const [a, b] = on(p); return `<circle class="${cls}" cx="${a.toFixed(1)}" cy="${b.toFixed(1)}" r="${r}"/>`; };
    if (k.dock && ownDock(k)) { const [a, b] = on(k.dock); s += `<rect class="ar-dock" x="${(a - 6).toFixed(1)}" y="${(b - 6).toFixed(1)}" width="12" height="12" rx="2"/>`; }
    if (k.base) s += spot('ar-base', k.base, 5);
    if (k.position) s += spot('ar-robot', [k.position.x, k.position.y], 7);
    n.pairs.forEach((p, i) => { const a = on(p.from), b = this.onScreen(p.to); s += `<path class="ar-off" d="M${x(a)}L${x(b)}"/><circle class="ar-to" cx="${b[0].toFixed(1)}" cy="${b[1].toFixed(1)}" r="9"/><text class="ar-no" x="${b[0].toFixed(1)}" y="${b[1].toFixed(1)}">${i + 1}</text>`; });
    if (n.open) s += spot('ar-open', n.open, 8);
    let knob: P2 | null = null;
    if (!n.picking && n.middle) {
      const c = on(n.middle), far = Math.max(40, ...mapPoints(k).map((p) => { const q = on(p); return Math.hypot(q[0] - c[0], q[1] - c[1]); })) + 26;
      const { vp } = this.deps.ed, view = vp.el.getBoundingClientRect(), card = this.card!.getBoundingClientRect(), a = (-90 - n.d.rotate) * Math.PI / 180;
      const free = (p: P2) => p[0] > 24 && p[1] > 70 && p[0] < view.width - 24 && p[1] < view.height - 24
        && !(p[0] > card.left - view.left - 22 && p[0] < card.right - view.left + 22 && p[1] > card.top - view.top - 22 && p[1] < card.bottom - view.top + 22);
      const at = (r: number): P2 => [c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r];
      const r = [1, 0.8, 0.6, 0.45, 0.3].map((q) => far * q).find((q) => free(at(q))) ?? Math.min(far, 60);
      knob = at(r);
      s += `<circle class="ar-ring" cx="${c[0].toFixed(1)}" cy="${c[1].toFixed(1)}" r="${r.toFixed(1)}"/><path class="al-arm" d="M${x(c)}L${x(knob)}"/>`;
    }
    // the handle is kept, not made again: it may hold the focus or the finger
    if (!this.svg.querySelector('.al-lines')) this.svg.innerHTML = `<g class="al-lines" aria-hidden="true"></g><g class="al-knob" tabindex="0" role="slider" aria-valuemin="-180" aria-valuemax="180"><circle class="al-reach" r="24"/><circle r="14"/><text aria-hidden="true">⟳</text></g>`;
    if (s !== this.markup) this.svg.querySelector('.al-lines')!.innerHTML = this.markup = s;
    const g = this.svg.querySelector<SVGGElement>('.al-knob')!;
    g.style.display = knob ? '' : 'none';
    if (knob) g.setAttribute('transform', `translate(${x(knob)})`);
    g.setAttribute('aria-label', t('Turn the robot\'s map'));
    g.setAttribute('aria-valuenow', (-n.d.rotate + 0).toFixed(1));
    g.setAttribute('aria-valuetext', `${(-n.d.rotate + 0).toFixed(1)}°`);
  }

  // --- the end --------------------------------------------------------------------------------------------------------
  private async done(): Promise<void> {
    const n = this.now!, { ed } = this.deps;
    if (!n.track) return;
    const track = this.result();
    if (!track) return this.stop();
    if (n.fit && n.fit.error > TOO_FAR && !await askConfirm(t('The points do not meet'),
      t('They are about {distance} off. One of them is probably at another place than you meant. Use it anyway?', { distance: off(n.fit.error) }), t('Use it anyway'))) return;
    if (this.now !== n) return;
    this.now = null;                                      // the edit's own events are not somebody else's change
    const refused = editRefusal(ed, ed.edit((d) => { applyCommands(d, [{ op: 'device.set', id: n.robot.id, track } as EditCommand]); }));
    if (refused) { this.now = n; this.error.textContent = typeof refused === 'string' ? refused : refused.message; return; }
    this.leave(n);
    ed.toast(t('The robot\'s map is lined up with the drawing. Undo takes it back.'));
  }
  /** End without changing anything. */
  stop(words = ''): void {
    const n = this.now;
    if (!n) return;
    this.now = null;
    this.leave(n);
    if (words) this.deps.ed.toast(words);
  }
  private leave(n: Running): void {
    const { vp } = this.deps.ed, had = this.card?.contains(document.activeElement) || this.svg.contains(document.activeElement);
    for (const off of n.offs) off();
    this.listen(false);
    this.letGo();
    this.space = false;
    this.card?.remove();
    this.card = null;
    this.svg.innerHTML = this.markup = '';
    this.svg.classList.remove('picking');
    vp.el.classList.remove('aligning', 'aligning-robot');
    if (had && this.opener instanceof HTMLElement && this.opener.isConnected && this.opener.getClientRects().length) this.opener.focus({ preventScroll: true });
    vp.requestRender();
  }
}
const off = (m: number): string => offText(m, displayUnits() === 'm' ? undefined : (v) => showLength(v));

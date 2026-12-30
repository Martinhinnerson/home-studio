// Render (#79): the draft as the dashboard would show it, inside Home Studio. Entering builds the
// matching pair (house.glb + twin.json, one build id) from the current draft revision in a build
// worker, and mounts the shared viewer on it with strict: true and the expected build id. A build that
// finishes after the draft changed is discarded and built again; a mismatched pair is never shown.
// The state source is simulated (render-sim.ts, render-panel.ts): no Home Assistant request at all; or,
// chosen explicitly, Live (render-live.ts, #81): the dev server's live stream, observe-only until the
// person enables control (#82). Switching source swaps the viewer's StateSource; it never rebuilds.
// Leaving disposes the viewer and the worker; the editor (selection, floor, camera, dirty state,
// undo history) was never touched, and Render writes nothing to the house file, history or autosave.

import { followProblem, robotsOf } from '../core/robot-house.ts';
import { robotReads, type ReadRequest } from '../core/response-services.ts';
import { openHouseSettings } from './house-settings-ways.ts';
import { floorGroups } from './building-floors.ts';
import { buildingName } from './building-view.ts';
import { automationStart } from './automation-from.ts';
import type { Editor, Selection } from './editor.ts';
import type { ReadFile } from '../io/contracts.ts';
import type { CameraState, HouseViewer, LensChoice, TwinLayer, ViewerError, ViewerModule, WallChoice } from '../viewer/contract.ts';
import { buildId } from '../export/twin.ts';
import { h } from './panel.ts';
import { PairBuilder, withLibrary, type Pair } from './render-build.ts';
import { SimulatedStates } from './render-sim.ts';
import { simAdapter, simSelect } from './render-sim-tap.ts';
import { withSimThings } from './sim-things.ts';
import { RobotNotice } from './robot-notice.ts';
import { SimRobots } from './sim-robots.ts';
import { hasRealPeople, SimPeople } from './sim-people.ts';
import { isSimId } from '../core/sim-ids.ts';
import { EnergyFeed, showsEnergy } from './render-energy.ts';
import { simEnergy, simPrices } from './sim-energy.ts';
import { meshView, networkOf, onMesh } from './mesh-data.ts';
import { ageText, meshLegend } from './study-mesh.ts';
import { liveLayerButtons } from './live-layer-words.ts';
import { simLayers, simSomebody } from './sim-layers.ts';
import { simPanel, syncBoxes } from './render-panel.ts';
import { AutomationTry } from './render-automation.ts';
import { sunPlace, sunSection, type SunSection } from './render-sun.ts';
import { choiceForDate, seasonDate, seasonSection, seasonSpec, type SeasonChoice, type SeasonSection } from './render-season.ts';
import { viewerModule, viewerKind } from './render-viewer.ts';
import { GRAPHICS, graphicsFrom, graphicsOptions, levelInUse, loweredBecause, type Graphics } from './render-graphics.ts';
import { WalkMode } from './walk-mode.ts';
import type { WalkAt } from '../viewer/walk.ts';
import { solarLine } from './solar-live.ts';
import { haAvailability, type HaAvailability } from './ha-availability.ts';
import { LiveSession, houseKey, panelBackend } from './render-live.ts';
import { robotPlan } from '../ha/robot-control.ts';
import { SimRobotBox } from './render-sim-robot.ts';
import { watchRoomTaps } from './render-room-tap.ts';
import { inPanel, onPush, request } from '../ha/panel-channel.ts';
import { panelEnergy } from './ha-panel-live.ts';
import { houseEntities } from './ha-live.ts';
import { initialState } from './live-state.ts';
import { StatusElement } from './render-state.ts';
import { sunPosition, zonedTime } from '../core/solar.ts';
import { neighbours } from '../build.ts';
import { aroundDistance, contextReach } from '../viewer/around.ts';
import { distanceRow } from './around-distance.ts';
import { neighbourFileVersion } from './neighbour-file.ts';
import { onWithinMode, withinMode } from './within-mode.ts';
import { mapCredit, surroundingsKey, surroundingsOptions, surroundingsSection } from './render-map.ts';
import { msg, t, tn } from './i18n.ts';
import { rendered } from './render-shown.ts';
import { alternativeChoices, chooseShownControls, showAlternativeFile } from './alternatives-panel.ts';
import type { House } from '../core/spec.ts';

// What the viewer's problems layer says (#395, viewer/problems.ts); it looks them up in the same dictionaries (i18n.ts addWords).
msg('Unavailable'); msg('Unavailable since {time}'); msg('No news from it'); msg('No news since {time}'); msg('Battery low'); msg('Battery low: {n} %');
msg('{n} devices lost'); msg('{n} devices lost since at least {time}'); msg('{n} devices lost since at least {time}: {name}'); msg('Unavailable since at least {time}');
msg('{n} devices lost since {time}'); msg('{n} devices lost: {name}'); msg('{n} devices lost since {time}: {name}');
msg('Likely cause: {cause} ({confidence})'); msg('high confidence'); msg('medium confidence'); msg('low confidence');
msg('integration outage'); msg('hub or router down'); msg('low battery'); msg('weak signal'); msg('only this sensor is silent'); msg('several sensors are silent'); msg('only this device is offline');

const GRAPHICS_KEY = 'home-studio:render-graphics';

function graphicsPreference(): Graphics {
  try { return graphicsFrom(localStorage.getItem(GRAPHICS_KEY)); } catch { return 'Auto'; }
}

/** A Graphics choice in words. */
function graphicsName(g: Graphics): string {
  return { Auto: () => t('Auto'), Low: () => t('Low'), Medium: () => t('Medium'), High: () => t('High'), Presentation: () => t('Presentation') }[g]();
}

/** The editor's controls Render makes inert while it is shown (it never edits). */
const INERT = ['#tools', '#context-bar', '#panel', '#undo', '#redo', '#undo-list-button', '#save', '#file-button'];

export interface RenderHost {
  ed: Editor;
  /** The viewport element the stage covers. */
  el: HTMLElement;
  /** The walls and the lens (#831, #832): the editor's own settings, and its Show rows for them, lent to Live. */
  view: {
    walls(): WallChoice;
    lens(): LensChoice;
    /** Put the rows here; `floor`: what Live shows. Null: back where they came from. */
    rows(floor: string | null, walls?: HTMLElement, lens?: HTMLElement): void;
    /** A key for one of them: true when it was used. */
    key(e: KeyboardEvent): boolean;
  };
  /** Called after entering and after leaving (the host updates its buttons). */
  changed(active: boolean): void;
}

export class RenderMode {
  active = false;
  viewer: HouseViewer | null = null;
  sim: SimulatedStates | null = null;
  /** The build id on screen, and counts tests read: builds started, stale builds thrown away. */
  shown: string | null = null;
  discarded = 0;
  /** Every build id shown since entering (a stale one never appears). */
  history: string[] = [];
  readonly kind = viewerKind;
  private module: ViewerModule | null = null;      // here before anything is shown: rebuild()
  /** The state source on screen; Live only when chosen. */
  source: 'simulated' | 'live' = 'simulated';
  /** The Live session (stream + control) while Live is chosen. */
  live: LiveSession | null = null;
  /** What /api/ha/status said when Render opened (null: not asked yet). */
  ha: HaAvailability | null = null;
  /** Viewer mounts since entering (a state change must not add one). */
  mounts = 0;
  private twin: Pair['twin'] | null = null;
  private liveHouse: string | null = null;
  private liveSource: unknown = null;
  /** The one status element (#239); on the stage as long as Render is. */
  private status: StatusElement | null = null;
  private builder: PairBuilder | null = null;
  private stage: HTMLElement | null = null;
  private url: string | null = null;
  private building = false;
  private again = false;
  private session = 0;
  private shownText: string | null = null;
  private graphics = graphicsPreference();
  private shownView: string | null = null;
  private shownPair: Pair | null = null;
  private camera: CameraState | null = null;
  private floor = 'all';
  private focusBack: Element | null = null;
  /** Walking at eye height (#586). `wanted`: asked for before the view was ready. `fromEditor`: leaving the walk
   *  leaves Render too. */
  readonly walking = new WalkMode(() => this.walkEnded());
  private wanted: { at?: WalkAt | undefined; before?: unknown } | null = null;
  private fromEditor = false;
  /** The twin layers on (#242); kept across rebuilds while Render is open. */
  layers: TwinLayer[] = ['lighting'];
  /** The home's energy (#960): made for the viewer while its layer is on. */
  readonly energy = new EnergyFeed(() => {
    const ed = this.host.ed, live = this.source === 'live' ? this.live : null, sim = this.sim, at = live?.history?.position;
    const base = { raw: ed.raw, viewer: this.shown ? this.viewer : null };
    if (live) return { ...base, states: live.viewStates, kind: at != null ? 'history' as const : 'live' as const, house: this.houseKey(), now: at ?? Date.now(), timeZone: live.zone };
    const timeZone = sim?.place.timeZone;
    return { ...base, states: sim, kind: 'simulated' as const, house: null, now: sim?.now().getTime() ?? Date.now(), timeZone,
      prices: sim ? simPrices(zonedTime(sim.settings.date, 0, timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone)) : null };
  }, () => this.active && this.layers.includes('energy'), () => this.drawEnergy(), inPanel() ? panelEnergy(request, onPush) : {});

  /** Mowers and vacuums as they drive (#949): their layer is there only for a house that has one, and on until it is
   *  switched off. The made-up ones of Simulated. */
  private robotsOn = true;
  robots: SimRobots | null = null;
  private readonly robotNotice: RobotNotice;
  /** The people layer, as the person last had it (#967). */
  private peopleOn = true;
  people: SimPeople | null = null;
  /** The simulated season (#455); kept across rebuilds while Render is open. */
  season: SeasonChoice = 'off';
  private seasonUi: SeasonSection | null = null;
  private seasonFrame = 0;
  /** The automation draft (#429); kept while Render is open. */
  private automation: AutomationTry | null = null;
  private automationHouse = '';

  constructor(private host: RenderHost) {
    this.robotNotice = new RobotNotice(host.ed);
    onMesh(() => { if (this.active && this.viewer) this.drawNetwork(); });
    onWithinMode(() => this.viewer?.setBuilding?.(withinMode()));       // the building round the home, at once (#917)
    document.addEventListener('visibilitychange', () => this.live?.rescope(undefined, this.reads()));      // a page nobody sees asks nothing
  }

  // render-open.ts hears the house and the keys, and passes both on
  // a change to the draft while Render is shown (an autosave restore, a script): build again
  edited(what: 'doc' | 'selection' | 'model' | 'status'): void {
    // another alternative shown, or back to the house (#820): build what is shown now
    if (what === 'status' && this.active && this.drawnAlt !== this.host.ed.alternative) { this.drawAlternative(); void this.rebuild(); return; }
    // Live may be open before the model is there (inside Home Assistant it starts by itself): only now are the robots known (#988)
    if (what === 'model' && this.active) this.live?.rescope(undefined, this.reads());
    if (what !== 'doc' || !this.active) return;
    // another house opened: Live (its stream and any control) ends; the person chooses Live again
    if (this.live && this.houseKey() !== this.liveHouse) {
      this.setSource('simulated', t('Another house was opened, so Home Assistant states were closed and control turned off.'));
      if (inPanel()) this.setSource('live');             // the real states of the house now open (#840); control stays off
    }
    else {
      // the same name, but the draft was replaced by another load: control ends
      if (this.live && this.host.ed.source !== this.liveSource) { this.liveSource = this.host.ed.source; this.live.interrupt(t('Control turned off: the house was loaded again.')); }
      this.live?.rescope(this.entities(), this.reads());
    }
    this.energy.update();
    void this.rebuild();
  }

  // While Render is shown the editor's keys do nothing; Escape leaves. Keys typed into the Render
  // panel stay there (the stage stops them before the editor's window listener sees them).
  key(e: KeyboardEvent): void {
    if (!this.active) return;
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopImmediatePropagation();
      const dlg = this.stage?.querySelector<HTMLDialogElement>('dialog[open]') ?? document.querySelector<HTMLDialogElement>('dialog[data-ask-dialog][open]');
      const camera = this.stage?.querySelector<HTMLElement>('.hv-camera .close');
      if (dlg) dlg.close();                                  // Escape closes the dialog, then a camera's box (#969), the inspector, the walk, then Render
      else if (camera) camera.click();
      else if (!this.live?.closeInspect() && !this.simRobot?.hide() && !this.automation?.stopPointing()) { if (this.walking.active || (this.wanted && this.fromEditor)) this.leaveWalk(); else this.leave(); }
      return;
    }
    if (this.walking.key(e)) return;
    if (!this.walking.active && this.host.view.key(e)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    const t = e.target as HTMLElement | null;
    if (t && this.stage?.contains(t)) return;
    const typing = t?.closest?.('input, select, textarea');
    if (typing && !(e.ctrlKey || e.metaKey)) return;
    e.stopImmediatePropagation();
  }

  get builds(): number { return this.builder?.started ?? 0; }

  /** The build id of the draft as it is now, or of the alternative shown in its place (what Render must show). */
  draftId(): string | null {
    try { const r = rendered(this.host.ed); return r ? buildId(withSimThings(r.house())) : null; } catch { return null; }
  }

  /** The house on show: the alternative's while one is shown (#820), else the house itself. */
  private get drawn(): House | null { return this.host.ed.shownAlternative?.house ?? this.host.ed.house; }

  toggle(): void { this.active ? this.leave() : this.enter(); }

  /** Walk at eye height (#586): in the room in view, or at `at`. From outside Render, leaving the walk goes back. */
  walk(at?: WalkAt): void {
    if (this.walking.active) return;
    if (!this.active) {
      this.enter();
      if (!this.active) return;
      this.fromEditor = true;
    }
    this.wanted = { at };
    this.startWalk();
  }

  /** The automation drafts (#286), with a new one from this thing or room (a model id) when given. */
  automate(id: string | null = null): void {
    if (this.host.ed.alternative) { this.host.ed.lookOnly(); return; }      // drafts are of the house itself (#820)
    if (!this.active) this.enter();
    if (!this.active) return;
    this.chosen = true;                                  // a draft is tried on simulated states
    this.setSource('simulated');
    this.wantedAutomation = { id };
    this.startAutomation();
  }
  /** The same from what is selected in the editor, or why that cannot be. */
  automateFrom(s: Selection | null): void {
    const got = automationStart(this.host.ed, s);
    if (typeof got === 'string') this.automate(got); else this.host.ed.toast(got.why);
  }
  private wantedAutomation: { id: string | null } | null = null;
  private startAutomation(): void {
    const w = this.wantedAutomation;
    if (!w || !this.shown || !this.automation) return;
    this.wantedAutomation = null;
    void this.automation.begin(w.id);
  }

  private startWalk(): void {
    const w = this.wanted;
    if (!w || !this.stage || !this.viewer || !this.shown) return;
    this.wanted = null;
    if (!this.walking.start(this.viewer, this.stage, () => this.leaveWalk(), w.at, w.before)) this.fromEditor = false;
    this.drawWalk();
  }

  /** The walk's Leave button and Escape. */
  leaveWalk(): void {
    this.wanted = null;
    if (this.fromEditor) { this.leave(); return; }
    this.walking.leave();
    this.drawWalk();
    this.stage?.querySelector<HTMLButtonElement>('.render-walk')?.focus({ preventScroll: true });
  }

  private walkEnded(): void { this.fromEditor = false; this.drawWalk(); }

  private drawWalk(): void {
    this.viewRows();
    const b = this.stage?.querySelector<HTMLButtonElement>('.render-walk');
    if (b) b.disabled = !this.viewer || !this.shown || this.kind === 'stub';
  }

  /** The walls' and the lens's rows, in the panel or (the lens) in the bar while walking. */
  private viewRows(): void {
    if (!this.stage) return;
    const panel = this.q('.render-view');
    this.host.view.rows(this.floor, panel, this.stage.querySelector<HTMLElement>('.walk-lens') ?? panel);
  }
  /** The walls or the lens changed in the Show rows. */
  viewChanged(): void {
    this.viewer?.setWalls?.(this.host.view.walls());
    this.viewer?.setLens?.(this.host.view.lens());
  }

  /** The alternative the panel last said was shown (#820); undefined: not said yet. */
  private drawnAlt: string | null | undefined = undefined;

  /** Which alternative Render shows, the way back to the house, and the others to switch to (#820). */
  private drawAlternative(): void {
    const { ed } = this.host;
    this.drawnAlt = ed.alternative;
    const box = this.stage?.querySelector<HTMLElement>('.render-alt');
    if (!box) return;
    const choices = alternativeChoices(ed), name = ed.alternative;
    box.hidden = !name && !choices.length;
    box.replaceChildren();
    if (box.hidden) return;
    if (name) box.append(h('p', { role: 'status' }, h('strong', {}, t('Alternative “{name}”', { name })), ' ',
      t('Only shown: the house is not changed, and nothing can be edited here.')));
    if (choices.length) {
      const pick = h('select', { 'aria-label': t('Shown in Live') }) as HTMLSelectElement;
      pick.append(new Option(t('The house'), ''), ...choices.map((c) => new Option(c.title, c.file, false, c.on)));
      if (!name) pick.value = '';
      pick.onchange = () => {
        if (!pick.value) ed.leaveAlternative();
        else void showAlternativeFile(ed, pick.value).then((ok) => { if (!ok) this.drawAlternative(); });
      };
      box.append(h('label', { class: 'r' }, t('Shown'), pick));
    } else if (name) {
      const back = h('button', { type: 'button', 'data-act': 'back' }, t('Back to the house'));
      back.onclick = () => ed.leaveAlternative();
      box.append(back);
    }
    if (name) box.append(...chooseShownControls(ed));
  }

  enter(): void {
    const { ed } = this.host;
    if (this.active || !ed.doc) return;                  // an alternative on show is rendered as shown, read only (#820)
    this.active = true;
    this.session++;
    this.discarded = 0;
    this.history = [];
    this.camera = null;
    this.floor = 'all';
    this.mounts = 0;
    this.source = 'simulated';
    this.chosen = false;
    this.season = 'off';
    this.ha = null;
    this.focusBack = document.activeElement;
    for (const s of INERT) document.querySelector(s)?.setAttribute('inert', '');
    document.body.classList.add('rendering');
    this.stage = this.makeStage();
    this.status = new StatusElement();
    this.stage.append(this.status.el);
    this.drawStatus();
    this.drawnAlt = undefined;
    this.drawAlternative();
    this.host.el.append(this.stage);
    this.viewRows();
    this.builder = new PairBuilder();
    void this.rebuild();
    void this.checkHa();
    this.host.changed(true);
  }

  leave(): void {
    if (!this.active) return;
    this.active = false;
    this.session++;
    this.drawnAlt = undefined;
    this.walking.leave();
    this.robotsOn = true; this.peopleOn = true;
    this.wanted = null;
    this.wantedAutomation = null;
    this.fromEditor = false;
    this.closeLive();
    this.energy.stop(); this.energy.reset();
    this.source = 'simulated';
    this.viewer?.dispose();
    this.viewer = null;
    this.sim = null;
    cancelAnimationFrame(this.seasonFrame);
    this.automation?.left();                             // the draft stays for the next time
    this.simEl = null;
    this.robots?.stop();
    this.robots = null;
    this.simRobot?.close(); this.simRobot = null;
    this.people?.stop();
    this.people = null;
    this.builder?.dispose();
    this.builder = null;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
    this.shown = null;
    this.shownText = null;
    this.shownView = null;
    this.shownPair = null;
    this.building = false;
    this.again = false;
    this.host.view.rows(null);
    this.stage?.remove();
    this.stage = null;
    this.status = null;
    for (const s of INERT) document.querySelector(s)?.removeAttribute('inert');
    document.body.classList.remove('rendering');
    (this.focusBack as HTMLElement | null)?.focus?.({ preventScroll: true });
    this.host.changed(false);
  }

  // --- the stage --------------------------------------------------------------------------------
  private q<T extends HTMLElement = HTMLElement>(sel: string): T { return this.stage!.querySelector(sel) as T; }

  private makeStage(): HTMLElement {
    const sim = h('button', { type: 'button', class: 'on', 'aria-pressed': 'true', 'data-source': 'simulated',
      title: t('Simulated: made-up states you set in this panel. Never contacts Home Assistant.') }, t('Simulated'));
    const live = h('button', { type: 'button', disabled: '', 'aria-pressed': 'false', 'data-source': 'live',
      title: t('Home Assistant: your own real states. Checking the connection…') }, t('Home Assistant'));
    sim.onclick = () => { this.chosen = true; this.setSource('simulated'); };
    live.onclick = () => { this.chosen = true; this.setSource('live'); };
    const back = h('button', { type: 'button', class: 'render-back', title: t('Back to editing (Esc)') }, t('Back to editing'));
    back.onclick = () => this.leave();
    const graphics = h('select', { 'aria-label': t('Graphics') }) as HTMLSelectElement;
    graphics.replaceChildren(...Object.keys(GRAPHICS).map(value => new Option(graphicsName(value as Graphics), value)));
    graphics.value = this.graphics;
    graphics.onchange = () => {
      this.graphics = graphics.value as Graphics;
      try { localStorage.setItem(GRAPHICS_KEY, this.graphics); } catch { /* storage unavailable */ }
      void this.rebuild();
    };
    const walk = h('button', { type: 'button', class: 'render-walk', disabled: '', title: t('Walk through the house at eye height') }, t('Walk'));
    walk.onclick = () => this.walk();
    const stage = h('div', { id: 'render-stage', class: 'render-stage', role: 'region', 'aria-label': t('Live') },
      h('div', { class: 'render-canvas' }),
      h('div', { class: 'render-floors float pill', role: 'group', 'aria-label': t('Live floors') }),
      h('aside', { class: 'render-panel', 'aria-label': t('Simulated states') },
        h('header', {}, h('h4', {}, t('Live')), walk, back),
        h('div', { class: 'render-alt', hidden: '' }),
        h('div', { class: 'render-problems' }),          // the viewer's problems box (#395), clear of the view
        this.robotNotice.el,
        h('div', { class: 'render-view show-rows', role: 'group', 'aria-label': t('Show') }),   // the Show list's own rows
        h('div', { class: 'seg render-source', role: 'group', 'aria-label': t('State source') }, sim, live),
        h('p', { class: 'render-live-why muted', hidden: '' }, ''),
        h('p', { class: 'render-info muted' }, ''),
        h('label', { class: 'r' }, t('Graphics'), graphics),
        h('p', { class: 'render-quality muted', role: 'status', hidden: '' }, ''),
        this.layerButtons(),
        h('div', { class: 'render-energy', role: 'group', 'aria-label': t('The home\'s energy now'), hidden: '' }, h('div', { class: 'energy-list' }), h('p', { class: 'muted', hidden: '' })),
        h('div', { class: 'render-network', hidden: '' }),
        h('div', { class: 'render-live-layers' }),       // the viewer writes what their colours mean (#970)
        h('div', { class: 'render-surroundings' }),
        h('div', { class: 'render-controls' })),
      h('div', { class: 'render-msg', role: 'status' }, t('Building the draft…')));
    // keys typed in Render stay in Render
    stage.addEventListener('keydown', (e) => { if (e.key !== 'Escape') e.stopPropagation(); });
    return stage;
  }

  /** The graphics and surroundings choices: a change mounts the view again. */
  private viewKey(): string { return `${this.graphics}|${surroundingsKey()}|${neighbourFileVersion()}`; }

  // map and neighbours (#406): the panel part and the map's credit over the view
  private drawSurroundings(): void {
    if (!this.stage) return;
    const house = this.drawn ?? undefined;
    const open = this.q('.render-surroundings').querySelector('details')?.open;
    const section = surroundingsSection({ house, changed: () => void this.rebuild(), place: () => this.place(),
      neighbours: (on) => this.viewer?.setNeighbours?.(on),
      distance: () => {
        const { label, select, note } = distanceRow(this.host.ed, 'data-surround', () => void this.rebuild());
        select.addEventListener('change', () => void this.rebuild());
        label.className = 'r';
        label.append(select);
        return h('div', {}, label, note);
      } });
    if (open) section.querySelector('details')!.open = true;
    const focused = (document.activeElement as HTMLElement | null)?.dataset.surround;
    this.q('.render-surroundings').replaceChildren(section);
    if (focused) section.querySelector<HTMLElement>(`[data-surround=${focused}]`)?.focus({ preventScroll: true });
    this.stage.querySelector('.render-map-credit')?.remove();
    const credit = mapCredit(house);
    if (credit) this.stage.append(credit);
  }

  /** Leave Render for House settings ▸ Place on map. */
  private place(): void {
    const { ed } = this.host;
    this.leave();
    ed.leaveAlternative();                               // the house is placed, not an alternative of it
    openHouseSettings('place-on-map');
  }

  // twin layers (#242): one toggle each; the viewer's setLayers() does the rest
  private layerButtons(): HTMLElement {
    const names: [TwinLayer, string, string][] = [['lighting', t('Lighting'), t('Lamps glow as their states say')],
      ['temperature', t('Temperature'), t('Each room\'s own sensor, with unit and time; rooms without one show nothing')],
      ['availability', t('Availability'), t('Marks devices that are unavailable, unknown or stale')],
      ['problems', t('Problems'), t('Marks devices with a problem and groups those with one shared cause')],
      ['energy', t('Energy'), t('Where the electricity goes now: solar panels, battery, the grid and what uses it')],
      ['robots', t('Robots'), t('Where mowers and vacuums are, where they have driven and where they will drive')],
      ['network', t('Zigbee links|layer'), t('Which device talks through which, from the radio map brought in under Studies')],
      ['people', t('People|layer'), t('A dot where a presence radar sees somebody, and who is in which room. Shown only while it happens, never saved')], ...liveLayerButtons()];
    const box = h('div', { class: 'seg render-layers', role: 'group', 'aria-label': t('Layers') },
      ...names.map(([id, text, title]) => {
        const b = h('button', { type: 'button', 'data-layer': id, title, 'aria-pressed': String(this.layers.includes(id)), class: this.layers.includes(id) ? 'on' : '' }, text);
        b.onclick = () => this.setLayers(this.layers.includes(id) ? this.layers.filter((l) => l !== id) : [...this.layers, id]);
        return b;
      }));
    return box;
  }

  /** Switch Render's twin layers (and the viewer's). */
  setLayers(layers: TwinLayer[]): void {
    if (this.hasRobots) { this.robotsOn = layers.includes('robots'); this.live?.rescope(undefined, this.reads()); }
    if (this.hasPeople) { this.peopleOn = layers.includes('people'); if (this.source === 'simulated') this.people?.start(); }
    if (this.source === 'simulated' && this.sim && this.shownPair && layers.includes('occupancy') && !this.layers.includes('occupancy')) { simSomebody(this.sim, this.shownPair.twin); this.simChanged(); }
    this.viewer?.setLayers?.(layers);
    this.layers = this.viewer?.getLayers?.() ?? layers;
    this.drawLayers();
    this.energy.update();
  }

  /** The energy layer's list, or what is missing for it. */
  private drawEnergy(): void {
    if (!this.stage) return;
    const box = this.q('.render-energy'), on = this.layers.includes('energy'), p = box.querySelector('p')!;
    box.hidden = !on;
    const none = on && !this.energy.picture && !this.host.ed.raw?.grid;
    p.hidden = !none;
    p.textContent = none ? t('No energy sensors are known. Choose them in Home Assistant under Settings ▸ Dashboards ▸ Energy.') : '';
  }

  private get hasRobots(): boolean { return !!(this.twin?.robots as unknown[] | undefined)?.length || !!this.robots?.rounds.length; }

  private get hasPeople(): boolean { return this.source === 'live' ? hasRealPeople(this.twin) : !!this.twin?.people; }

  /** The robots' layer comes and goes with the robots: what the viewer lists is what is on. */
  private syncLayers(): void {
    const now = this.viewer?.getLayers?.();
    if (now && now.join() !== this.layers.join()) this.layers = now;
    this.drawLayers();
  }

  /** The radio map of the house (#968), drawn by the viewer's network layer. */
  private hasNetwork = false;
  private drawNetwork(): void {
    const view = this.drawn ? meshView(this.host.ed, this.drawn) : null, map = view && networkOf(view);
    this.hasNetwork = !!map;
    this.viewer?.setNetwork?.(map);
    this.drawLayers();
    const box = this.q('.render-network');
    box.replaceChildren(...(map ? [meshLegend(), h('p', { class: 'muted' }, [ageText(view!.map), ...(view!.where.unplaced.length ? [tn(view!.where.unplaced.length, '{n} device is not placed', '{n} devices are not placed')] : [])].join(' · '))] : []));
  }

  private drawLayers(): void {
    const here = this.shown ? this.viewer?.layersHere?.() ?? [] : [];
    for (const [id] of liveLayerButtons()) { const b = this.stage?.querySelector<HTMLElement>(`.render-layers [data-layer=${id}]`); if (b) b.hidden = !here.includes(id); }
    const robots = this.stage?.querySelector<HTMLElement>('.render-layers [data-layer=robots]');
    if (robots) robots.hidden = !this.hasRobots;
    const people = this.stage?.querySelector<HTMLElement>('.render-layers [data-layer=people]');
    if (people) people.hidden = !this.hasPeople;
    const network = this.stage?.querySelector<HTMLElement>('.render-layers [data-layer=network]');
    if (network) { network.hidden = !this.hasNetwork; this.q('.render-network').hidden = !this.hasNetwork || !this.layers.includes('network'); }
    for (const b of this.stage?.querySelectorAll<HTMLButtonElement>('.render-layers button') ?? []) {
      const on = this.layers.includes(b.dataset.layer as TwinLayer);
      if (b.dataset.layer === 'energy') b.hidden = !on && this.source !== 'live' && !showsEnergy(this.host.ed.raw);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    this.drawEnergy();
  }

  /** The picture quality really drawn (the viewer may lower it), under the Graphics menu. */
  private drawQuality(): void {
    if (!this.stage) return;
    const p = this.q('.render-quality'), info = this.viewer?.getProfile?.();
    const why = info ? loweredBecause(info) : null;
    const name = info ? graphicsName(levelInUse(info, this.graphics)) : '';
    const text = !info ? ''
      : why === 'slow' ? t('This computer is slow at this setting, so the picture was lowered to {name}.', { name })
      : why === 'unable' ? t('This computer cannot draw this setting, so the picture was lowered to {name}.', { name })
      : t('In use: {name}', { name });
    if (info) p.dataset.profile = info.profile; else delete p.dataset.profile;
    p.classList.toggle('muted', !why);
    p.classList.toggle('render-live-notice', !!why);
    if (p.textContent !== text) p.textContent = text;
    p.hidden = !text;
  }

  private message(text: string | null, error = false): void {
    if (!this.stage) return;
    const m = this.q('.render-msg');
    m.textContent = text ?? '';
    m.hidden = !text;
    m.classList.toggle('error', error);
  }

  private readFile(): ReadFile {
    const own: ReadFile = this.host.ed.source?.readFile ?? (async (p) => { throw new Error(`no file ${p}`); });
    return withLibrary(own);
  }

  // --- building and showing ---------------------------------------------------------------------
  /** Build the draft as it is now and show it; a build overtaken by an edit is thrown away. */
  async rebuild(): Promise<void> {
    const { ed } = this.host;
    if (!this.active || !ed.doc) return;
    if (rendered(ed)?.key === this.shownText && this.viewKey() === this.shownView) return;
    if (this.building) { this.again = true; return; }
    this.building = true;
    const session = this.session;
    try {
      for (;;) {
        this.again = false;
        // the house, or the alternative shown in its place (#820): the key tells them apart
        const now = rendered(ed);
        if (!now) return;
        const text = now.key, rev: number = ed.revision;
        const same = () => rendered(ed)?.key === text;
        if (this.shownPair && text === this.shownText) {
          this.message(t('Applying graphics settings…'));
          await this.show(this.shownPair, this.shownPair.buildId, text);
          if (session !== this.session || (!this.again && same())) return;
          continue;
        }
        let house;
        try { house = withSimThings(now.house()); }        // lamps and TVs with no entity can be switched too (#836)
        catch (e) {
          this.message(t('The draft has an error, so it cannot be rendered: {n}', { n: (e as Error).message }), true);
          if (this.again) continue;
          return;
        }
        const expect = buildId(house);
        this.message(this.viewer ? t('Updating to the changed draft…') : t('Building the draft…'));
        let pair: Pair;
        try { [pair, this.module] = await Promise.all([this.builder!.build(house, this.readFile()), viewerModule()]); }
        catch (e) {
          if (session !== this.session) return;
          this.message(t('The draft could not be built: {n}', { n: (e as Error).message }), true);
          if (this.again) continue;
          return;
        }
        if (session !== this.session) return;
        // stale: the draft changed while it was building, or the pair is not the one asked for
        if (this.again || ed.revision !== rev || !same() || pair.buildId !== expect) {
          this.discarded++;
          continue;
        }
        await this.show(pair, expect, text);
        if (session !== this.session || (!this.again && same())) return;
      }
    } finally {
      if (session === this.session) this.building = false;
    }
  }

  private async show(pair: Pair, expect: string, text: string): Promise<void> {
    const session = this.session;
    // the build keeps the neighbours near the house: further out, or fetched since, they are read from the house's file (#894)
    const house = this.drawn, distance = surroundingsOptions(house ?? undefined).around;
    if (house?.site.context && house.site.geo && (distance !== undefined || neighbourFileVersion())) {
      const { geo, plot } = house.site, context = await neighbours(house, this.readFile(), contextReach(aroundDistance(distance), geo.anchor, plot));
      if (session !== this.session) return;
      if (context) pair = { ...pair, twin: { ...pair.twin, site: { ...(pair.twin.site as object), context } } as Pair['twin'] };
    }
    const old = this.viewer;
    if (old) {
      const walk = this.walking.suspend();              // the walk goes on in the new view
      if (walk) this.wanted = walk;
      this.camera = old.getCamera();
      const floor = this.camera.floor;
      if (floor === 'outdoor' || floor === 'all' || Object.hasOwn(pair.twin.floors, floor)) this.floor = floor;
      else this.floor = 'all';
      old.dispose();
    }
    this.viewer = null;
    this.drawQuality();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(new Blob([pair.glb as BlobPart], { type: 'model/gltf-binary' }));
    const site = this.drawn?.site;
    const place = sunPlace(site);
    this.automation?.reset();                            // the states copied over are the person's, not a try-out's
    const prev = this.sim;
    const sim = new SimulatedStates(pair.twin, place);
    if (prev) {
      sim.update(prev.settings);
      const before = prev.snapshot();
      for (const [id, s] of Object.entries(before)) if (sim.state(id) && !id.startsWith('sun.') && !id.startsWith('weather.')) sim.set(id, s.state, s.attributes);
    }
    this.sim = sim;
    simEnergy(sim, this.host.ed.raw);
    simLayers(sim, pair.twin);
    sim.onSky = () => { simEnergy(sim, this.host.ed.raw); simLayers(sim, pair.twin); };
    this.simEl = null;
    this.twin = pair.twin;
    this.robots?.stop();
    this.robots = new SimRobots(this.drawn, () => sim.now(), (tracks) => { if (this.source === 'simulated') { this.viewer?.setRobotTracks?.(tracks); this.syncLayers(); } }, this.robots);
    this.simRobot ??= new SimRobotBox({ stage: this.stage!, robots: () => this.robots, house: () => this.drawn });
    this.robots.onStep = () => this.simRobot?.step();
    this.people?.stop();
    this.people = new SimPeople(sim, pair.twin, () => this.peopleOn, this.people);
    const live = this.source === 'live' ? this.live : null;
    const canvas = this.q('.render-canvas');
    canvas.replaceChildren();
    const view = this.viewKey(), around = surroundingsOptions(this.drawn ?? undefined);
    const look = graphicsOptions(this.graphics);
    const v = this.module!.mount(canvas, {
      ...look, features: { ...look.features, ...(around.neighbours === false && { neighbours: false }), ...(around.decorations && { decorations: around.decorations }), building: withinMode() }, map: around.map, ...(around.around !== undefined && { around: around.around }),
      model: { glbUrl: this.url, twin: pair.twin, buildId: expect },
      states: live ? live.viewStates : sim, actions: live ? (live.controlOn ? live.adapter : undefined) : this.simActions,
      pictures: { still: async (id, signal) => this.live?.still(id, signal) ?? null },
      strict: true, place, now: () => (this.source === 'live' ? new Date() : sim.now()), layers: [...this.layers.filter((l) => l !== 'robots' && l !== 'people'), ...(this.robotsOn ? ['robots' as const] : []), ...(this.peopleOn ? ['people' as const] : [])],
      problemsBox: this.q('.render-problems'), energyBox: this.q('.energy-list'), liveBox: this.q('.render-live-layers'), ...(this.energy.picture ? { energy: this.energy.picture } : {}),
      walls: this.host.view.walls(), lens: this.host.view.lens(),
      camera: this.camera ? { ...this.camera, floor: this.floor } : this.floor !== 'all' ? { floor: this.floor } : undefined,
    });
    this.viewer = v;
    this.mounts++;
    this.drawNetwork();
    v.on('layers', (e) => { if (this.viewer === v) { this.layers = e.layers; this.drawLayers(); this.energy.update(); } });
    v.on('select', (e) => { if (this.viewer === v) this.tapped(v, e); });
    watchRoomTaps(v, canvas.firstElementChild as HTMLElement, () => this.drawn, (el) => { if (this.viewer === v) this.roomTapped(el); });
    // walking, "use" on a TV asks for its details: simulated, it switches it (#836)
    v.on('request', (r) => { if (this.viewer === v && r.type === 'more-info' && this.walking.active) this.tapped(v, { entityId: r.entityId, elementId: null }); });
    this.robotNotice.show([], false);
    v.on('robots', (e) => { if (this.viewer === v) this.robotNotice.show(e.doubts, this.source === 'live' && this.robotsOn); });   // #957
    v.on('profile', () => { if (this.viewer === v) this.drawQuality(); });
    if (!live) { this.robots.start(); this.people.start(); }
    live?.attach(v);
    try {
      await v.ready;
    } catch (e) {
      if (session !== this.session || this.viewer !== v) return;
      const err = e as ViewerError;
      this.message(err.code === 'pair' ? t('Not shown: {message}', { message: err.message }) : err.code === 'webgl' ? t('Live needs WebGL, which this browser does not offer.') : t('The viewer could not show the draft: {message}', { message: err.message }), true);
      return;
    }
    if (session !== this.session || this.viewer !== v) return;
    this.shown = expect;
    this.history.push(expect);
    this.shownText = text;
    this.shownView = view;
    this.shownPair = pair;
    this.message(null);
    this.syncLayers();
    this.applySeason();
    this.drawLayers();
    this.energy.update();
    const alt = rendered(this.host.ed)?.alternative;
    this.buildInfo = (alt ? t('Alternative “{name}”, build {expect} · {ms} ms', { name: alt, expect, ms: Math.round(pair.ms) }) : t('Draft build {expect} · {ms} ms', { expect, ms: Math.round(pair.ms) })) + (this.kind === 'stub' ? t(' · preview renderer') : '');
    this.drawQuality();
    this.drawSource();
    this.drawSurroundings();
    this.floor = v.getCamera().floor;                    // where the viewer starts by itself, its lowest floor, is its own to say (#982)
    this.floors(pair.twin.floors as Record<string, { name?: string }>, v);
    this.drawWalk();
    this.startWalk();
    this.startAutomation();
  }

  // --- switching things in the picture (#836) ----------------------------------------------------------
  private readonly simActions = simAdapter(() => (this.source === 'simulated' ? this.sim : null), () => this.simChanged());

  private tapped(v: HouseViewer, e: { entityId: string | null; elementId: string | null; problem?: unknown }): void {
    if (this.automation?.isPointing) { if (!e.entityId || !isSimId(e.entityId)) this.automation.pointed(e.entityId); return; }
    if (this.source === 'simulated' && this.sim && !e.problem && simSelect(this.sim, v, e)) this.simChanged();
    if (this.source === 'simulated') this.simRobot?.tapped(e.problem ? null : e.entityId, e.entityId || e.problem || this.walking.active ? null : e.elementId);
  }

  /** A tap on a room's floor: its box, when the house has a vacuum that can be sent there (#958). */
  private roomTapped(element: string): void {
    if (this.automation?.isPointing || this.walking.active) return;
    if (this.source === 'simulated') this.simRobot?.tapped(null, element);
    else void this.live?.roomTapped(element);
  }

  /** What a made-up robot is asked in the simulation (#958). */
  private simRobot: SimRobotBox | null = null;

  private simChanged(): void { if (this.simEl && this.sim) syncBoxes(this.simEl, this.sim); }

  // --- the state source: Simulated or Live ------------------------------------------------------------
  private simEl: HTMLElement | null = null;
  private sun: SunSection | null = null;
  private buildInfo = '';

  /** The house name the dev server knows the draft by. */
  houseKey(): string { return houseKey(this.host.ed.source?.label, this.host.ed.source?.name); }
  /** What the robots on screen may be asked (#952, #955): only while their layer is on and the page is in sight, and only
   *  those that can then be shown: a vacuum whose map is not lined up is left in peace. */
  private reads(): ReadRequest[] {
    const { house, raw } = this.host.ed;
    if (!this.robotsOn || document.hidden || !house) return [];
    try {
      const seen = new Set(robotsOf(house).filter((r) => !followProblem(house, r)).map((r) => r.track.entity ?? r.entity));
      return robotReads(raw).filter((r) => seen.has(r.entity));
    } catch { return []; }
  }

  private entities(): string[] { try { return houseEntities(this.host.ed.raw); } catch { return []; } }

  /** Is Live available (a configured connection on the dev server)? Never contacts Home Assistant itself. */
  private async checkHa(): Promise<void> {
    const session = this.session;
    const a = await haAvailability();
    if (session !== this.session || !this.stage) return;
    this.ha = a;
    const b = this.q<HTMLButtonElement>('[data-source=live]'), why = this.q('.render-live-why');
    b.disabled = !a.ok;
    b.title = a.ok ? t('Home Assistant: the real states of {url}. Observe only until you enable control.', { url: a.url }) : a.why;
    why.hidden = a.ok;
    why.textContent = a.ok ? '' : a.why;
    this.realFirst();
  }

  /** The person (or an automation draft) has said which states to show since Live was opened. */
  private chosen = false;
  /** Inside Home Assistant, Live shows the real states from the start (#840). Observing only, as always: control is
   *  its own choice. Simulated is a press away, and stays when it was chosen. */
  private realFirst(): void { if (inPanel() && !this.chosen && this.source === 'simulated') this.setSource('live'); }

  /** Switch the state source, explicitly. Live opens the stream for this house; Simulated closes it (and control). */
  setSource(to: 'simulated' | 'live', notice?: string): void {
    if (!this.active || !this.stage) return;
    if (to === 'live' && !this.ha?.ok) return;
    if (to === this.source && (to === 'simulated' || this.live)) return;
    this.automation?.reset();                            // a try-out is of simulated states only
    this.closeLive();
    this.simRobot?.hide();
    this.source = to;
    if (to === 'live' && this.ha?.ok) {
      this.liveHouse = this.houseKey();
      this.liveSource = this.host.ed.source;
      this.live = new LiveSession(this.liveHouse, this.entities(), this.ha.url, {
        stage: this.stage,
        covers: () => (Array.isArray(this.twin?.devices) ? this.twin!.devices as { entity?: string; kind?: string }[] : []).filter((d) => d.kind === 'covering').flatMap((d) => (d.entity ? [d.entity] : [])),
        others: () => (Array.isArray(this.twin?.devices) ? this.twin!.devices as { entity?: string }[] : []).flatMap((d) => (d.entity && !isSimId(d.entity) ? [d.entity] : [])),
        lamps: () => {
          const ls = Array.isArray(this.twin?.lamps) ? this.twin!.lamps as { entity?: string; main?: string }[] : [];
          return [...new Set(ls.flatMap((l) => [l.main, l.entity]).filter((x): x is string => !!x && !isSimId(x)))].map((entity) => ({ entity, label: entity }));
        },
        robots: () => { try { return robotPlan(this.host.ed.raw); } catch { return { robots: [], rooms: [] }; } },
        controlChanged: (on) => { if (this.viewer && this.live) this.viewer.setActions(on ? this.live.adapter : null); },
        changed: () => this.drawStatus(),
        also: () => this.energy.entities,
        sourceChanged: () => { if (this.live) this.viewer?.setStates(this.live.viewStates); this.energy.update(); },
        instanceChanged: (url) => { this.ha = { ok: true, url }; this.energy.reset(); this.drawSource(); },
        solarAt: (states, ms) => solarLine(this.drawn, this.host.ed.source, states, ms),
        sunAt: (ms) => {
          const place = sunPlace(this.drawn?.site), sun = sunPosition(new Date(ms), place.latitude, place.longitude), iso = new Date(ms).toISOString();
          return { entity_id: 'sun.sun', state: sun.elevation > 0 ? 'above_horizon' : 'below_horizon',
            attributes: { elevation: sun.elevation, azimuth: sun.azimuth, rising: sun.azimuth < 180 }, last_changed: iso, last_updated: iso };
        },
      }, inPanel() ? panelBackend(() => this.host.ed.raw) : undefined, this.reads());     // inside Home Assistant's panel (#658)
      if (this.viewer) this.live.attach(this.viewer);
    }
    this.viewer?.setStates(this.live ? this.live.viewStates : this.sim);
    this.viewer?.setActions(this.live ? null : this.simActions);
    if (this.live) { this.robots?.stop(); this.viewer?.setRobotTracks?.(null); } else this.robots?.start();
    if (this.live) this.people?.stop(); else this.people?.start();
    this.energy.reset();
    this.drawLayers();
    this.energy.update();
    this.applySeason();                                  // a season is simulated only: Live shows the real states
    this.drawSource(notice);
  }

  // --- the simulated season (#455) ----------------------------------------------------------------------
  /** Choose a season. A named one moves "Sun and time" to a date in that season. */
  setSeasonChoice(choice: SeasonChoice): void {
    if (choice !== 'off') this.automation?.reset();
    this.season = choice;
    const sim = this.sim;
    if (sim) {
      const date = seasonDate(choice, sim.settings.date, sim.place.latitude);
      if (date !== sim.settings.date) this.sun?.setDate(date);
    }
    this.applySeason();
  }

  private dateChanged(what: 'date' | 'time'): void {
    this.automation?.timeChosen();
    if (what === 'date') this.season = choiceForDate(this.season, this.sim!.settings.date, this.sim!.place.latitude);
    if (this.season === 'off') return;
    // a dragged time slider: once a frame is enough
    cancelAnimationFrame(this.seasonFrame);
    this.seasonFrame = requestAnimationFrame(() => this.applySeason());
  }

  private applySeason(): void {
    const v = this.viewer, sim = this.sim;
    const spec = sim && this.source === 'simulated' ? seasonSpec(this.season, sim.now()) : null;
    if (v && (spec || v.getSeason?.())) v.setSeason?.(spec);
    this.seasonUi?.draw(this.season, v?.getSeason?.() ?? null);
    const states = this.stage?.querySelector<HTMLFieldSetElement>('.render-states');
    if (states) states.disabled = !!spec;
  }

  private closeLive(): void {
    const l = this.live;
    this.live = null;
    this.liveHouse = null;
    if (!l) return;
    l.close();
    this.viewer?.setActions(null);
  }

  private drawStatus(): void {
    this.status?.draw(this.live?.view() ?? { state: initialState, name: '', badge: null, flag: null, history: null, disable: () => {} });
  }

  private drawSource(notice?: string): void {
    if (!this.stage) return;
    this.drawStatus();
    const live = this.source === 'live';
    for (const b of this.stage.querySelectorAll<HTMLButtonElement>('.render-source button')) {
      const on = b.dataset.source === this.source;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    this.q('.render-panel').setAttribute('aria-label', live ? t('Home Assistant states') : t('Simulated states'));
    const info = this.q('.render-info');
    info.replaceChildren();
    info.title = this.buildInfo;                        // which build this is, for whoever looks for it
    if (this.buildInfo && live && this.ha?.ok) info.append(h('span', { class: 'render-address', title: this.ha.url }, t('From Home Assistant at {url}', { url: this.ha.url })));
    const box = this.q('.render-controls');
    if (live && this.live) { if (this.live.panel.parentElement !== box || box.childElementCount > 1) box.replaceChildren(this.live.panel); }
    else if (this.sim && this.viewer) box.replaceChildren(this.simEl ??= this.makeSimPanel(this.sim));
    else box.replaceChildren();
    this.applySeason();                                  // the panel may be new
    if (notice) box.prepend(h('p', { class: 'render-live-notice', 'data-live': 'notice' }, notice));
  }

  private makeSimPanel(sim: SimulatedStates): HTMLElement {
    const site = this.drawn?.site;
    this.sun = sunSection(sim, this.drawn, site?.latitude != null && site.longitude != null, (what) => this.dateChanged(what));
    this.sun.setFloor(this.floor);
    this.seasonUi = seasonSection((choice) => this.setSeasonChoice(choice));
    // the draft stays through rebuilds of the same house; another house starts an empty one
    if (this.automation && this.automationHouse !== this.houseKey()) { this.automation.dispose(); this.automation = null; }
    this.automationHouse = this.houseKey();
    this.automation ??= new AutomationTry({
      ed: this.host.ed, stage: () => this.stage, sim: () => (this.source === 'simulated' ? this.sim : null),
      starting: () => { if (this.season !== 'off') this.setSeasonChoice('off'); },
      changed: () => { if (this.simEl && this.sim) syncBoxes(this.simEl, this.sim); this.sun?.sync(); },
    });
    // an automation draft is of the house's own things, and kept beside the house: not tried on an alternative (#820)
    const auto = this.host.ed.alternative ? h('p', { class: 'muted render-alt-auto' }, t('Automation drafts are tried on the house itself. Go back to the house to try one.')) : this.automation.el;
    const panel = simPanel(sim, this.sun.el, this.seasonUi.el, auto);
    if (this.robots?.el) panel.querySelector('.render-states')!.append(this.robots.el);
    if (this.people?.el) panel.querySelector('.render-states')!.append(this.people.el);
    return panel;
  }

  private floors(floors: Record<string, { name?: string }>, v: HouseViewer): void {
    const el = this.q('.render-floors');
    el.replaceChildren();
    if (this.floor !== 'outdoor' && !(this.floor in floors)) this.floor = 'all';
    // 'outdoor' is the viewer's whole house: façades and the roof on (#414)
    const button = (k: string, text: string, to: HTMLElement = el) => {
      const b = h('button', { type: 'button', 'data-floor': k, class: k === this.floor ? 'on' : '' }, text);
      b.onclick = () => {
        this.floor = k;
        v.setFloor(k);
        this.sun?.setFloor(k);
        this.viewRows();
        for (const x of el.querySelectorAll('button')) {
          x.classList.toggle('on', x === b);
          if (x.hasAttribute('aria-pressed')) x.setAttribute('aria-pressed', String(x === b));
        }
      };
      to.append(b);
      return b;
    };
    button('outdoor', t('Whole house'));
    button('all', t('All floors'));
    // with detached buildings (#598), each one's floors under its name; which building a floor is, the house says
    const own = new Map((this.drawn?.floors ?? []).map((f) => [f.id, f]));
    const list = Object.keys(floors).map((id) => ({ id, z: own.get(id)?.z ?? 0, building: own.get(id)?.building ?? null }));
    const groups = floorGroups(list);
    if (groups.length < 2) for (const { id } of list) button(id, floors[id]?.name || id);
    else {
      for (const g of groups) {
        const name = buildingName(g.building);
        const box = h('div', { class: 'bgroup', role: 'group', 'aria-label': name }, h('span', { class: 'bname', title: name }, name));
        el.append(box);
        for (const i of g.floors) button(list[i].id, floors[list[i].id]?.name || list[i].id, box);
      }
      for (const x of el.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x.classList.contains('on')));
    }
    this.sun?.setFloor(this.floor);
    this.viewRows();
  }
}

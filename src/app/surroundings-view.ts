// Render's surroundings while editing (#743): the map ground, the neighbouring buildings and the Christmas lights,
// switched in the Show list's "Around it" (#755) and drawn without Realistic too. The choices are render-map.ts's,
// the same in Render and here, kept in this browser and never in the house.
//
// - 3D: the drawing is realistic-outside.ts's (the map from viewer/ground-map.ts, the neighbours' blocks), in an
//   Outside of its own with a clear sky. While Realistic is on, its own Outside draws them and this one is let go.
// - Decorations: the lights along the eaves (viewer/christmas.ts), in season only. The wreath and the advent stars
//   need Render's doors and windows, so they stay in Render.
// - The plan at the Site level: the neighbours' outlines, faint, and the map ground under the plot from the same
//   tiles, held in this page only (never stored, unlike Underlay ▸ From map).
import * as THREE from 'three';
import type { ContextBuilding } from '../core/geo.ts';
import type { House } from '../core/spec.ts';
import { neighbours as loadNeighbours } from '../build.ts';
import { contextReach, neighboursWithin } from '../viewer/around.ts';
import { plotRing } from '../viewer/neighbours.ts';
import { distanceRow } from './around-distance.ts';
import { eaveBulbs } from '../viewer/christmas.ts';
import type { Editor } from './editor.ts';
import { neighbourFileVersion } from './neighbour-file.ts';
import type { Viewport } from './viewport.ts';
import { Outside } from './realistic-outside.ts';
import { christmasSeason, groundHeld, lmStatus, mapCredit, onSurroundings, setChristmas, setGround, setNeighboursShown, surroundChoice, surroundingsOptions, type MapSource } from './render-map.ts';
import { stitch, type MapService } from './underlay-map.ts';
import { cutPlacement, cutSize, mapCut } from './underlay-map-logic.ts';
import { imageTransform } from './underlay.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';
import { buildingRow } from './home-building-show.ts';

type P = [number, number];

export class SurroundingsView {
  /** The rows' place in the Show list, under Garden and floors below. */
  private readonly menu = document.querySelector<HTMLElement>('#around-menu')!;
  private readonly map = box('map');
  private readonly ground = h('select', { 'data-around': 'ground', 'aria-label': t('Ground') }) as HTMLSelectElement;
  private readonly near = box('neighbours');
  private readonly xmas = box('christmas');
  /** "Building round the home" (#917): only for a home that is in one. */
  private readonly round = buildingRow();
  private readonly far: ReturnType<typeof distanceRow>;
  private readonly outside: Outside;
  /** "Line up with the map" (#763): under Map on the ground, and small over the drawing while the map shows. */
  private readonly lineUp = h('button', { type: 'button', 'data-around': 'line-up' }, t('Line up with the map…')) as HTMLButtonElement;
  private readonly chip = h('button', { type: 'button', class: 'align-chip', title: t('Slide and turn the map until the roads meet'), hidden: '' }, t('Line up with the map…')) as HTMLButtonElement;
  private live = false;
  private credit: HTMLElement | null = null;
  private creditKey = '';
  private bulbs: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial> | null = null;
  private bulbsFor = -1;
  private lm = false;
  private plan = { key: '', list: null as ContextBuilding[] | null, mapKey: '', map: '', mapUnder: '' };
  /** Times the site plan asked for its pieces (for tests). */
  stats = { plans: 0 };

  constructor(private ed: Editor, private vp: Viewport, private opts: { plan(): void; changed(): void; lineUp(): void; planUnder(): string }) {
    this.outside = new Outside(ed, vp);
    this.far = distanceRow(ed, 'data-around');
    vp.nature.setDistance(surroundChoice().distance);
    const row = (id: string, input: HTMLInputElement, text: string, title: string, ...more: HTMLElement[]) =>
      h('div', { class: 'row', 'data-show': id }, h('label', { title }, input, ' ' + text), ...more);
    this.menu.append(
      row('map', this.map, t('Map on the ground'), t('The same choice as Live\'s, kept in this browser. Shown in 3D and on the plan of the whole plot.'), this.ground),
      h('div', { class: 'row' }, this.lineUp),
      this.round.row,
      row('neighbours', this.near, t('Neighbouring buildings'), t('The buildings round the plot, as saved with the house')),
      h('div', { class: 'row', 'data-show': 'distance' }, this.far.label, this.far.select, this.far.note),
      row('christmas', this.xmas, t('Christmas decorations'), t('Here, lights along the eaves; Live also hangs the wreath and the stars and candles in the windows.')));
    // the map is on once its service's note has been answered yes, never before
    this.map.onchange = () => { if (this.map.checked) this.show(surroundChoice().source); else setGround(null); };
    this.ground.onchange = () => this.show(this.ground.value as MapSource);
    this.near.onchange = () => setNeighboursShown(this.near.checked);
    this.xmas.onchange = () => setChristmas(this.xmas.checked);
    this.lineUp.onclick = this.chip.onclick = () => this.opts.lineUp();
    vp.el.append(this.chip);
    onSurroundings(() => { vp.nature.setDistance(surroundChoice().distance); this.fill(); this.vp.requestRender(); this.opts.plan(); });
    ed.on((what) => { if (what === 'model') this.fill(); });
    void lmStatus().then((s) => { this.lm = !!s?.configured; this.fill(); });
    this.fill();
  }

  private show(source: MapSource): void {
    this.map.checked = !!surroundChoice().ground;
    setGround(source, (ok) => { if (!ok) this.fill(); }, this.menu);
  }

  /** What the Show list needs to know to grey a row (show-rows.ts). */
  state(): { placed: boolean; hasNeighbours: boolean; christmas: boolean; liningUp: boolean } {
    const site = this.ed.house?.site;
    return { placed: !!site?.geo, hasNeighbours: !!site?.context, christmas: christmasSeason(), liningUp: groundHeld() };
  }

  /** The rows, for the house and the choices as they are now. */
  private fill(): void {
    const { placed, hasNeighbours, christmas, liningUp } = this.state(), now = surroundChoice();
    const options: [string, string][] = [['osm', t('Street map (OpenStreetMap)')], ['esri', t('Aerial photo (Esri World Imagery)')]];
    if (this.lm || now.source === 'lm') options.push(['lm', t('Orthophoto (Lantmäteriet, Sweden)')]);
    if (now.source === 'custom') options.push(['custom', t('Own tile address')]);
    if ([...this.ground.options].map((o) => o.value).join() !== options.map(([v]) => v).join()) this.ground.replaceChildren(...options.map(([v, l]) => {
      const o = new Option(l, v);                               // the service's name is in the tooltip and in Search
      o.label = { osm: t('Street map'), esri: t('Aerial photo'), lm: t('Orthophoto') }[v] ?? l;
      return o;
    }));
    this.ground.value = now.source;
    this.ground.title = this.ground.selectedOptions[0]?.text ?? '';
    this.map.checked = placed && (groundHeld() || !!now.ground);
    this.near.checked = hasNeighbours && (groundHeld() || now.neighbours);
    this.xmas.checked = christmas && now.christmas;
    this.lineUp.disabled = liningUp;
    this.far.fill();
    this.round.fill(!!this.ed.house?.site.within);
    this.opts.changed();
  }

  // --- 3D ----------------------------------------------------------------------------------------

  /** Before each frame of the editor's view. `real`: Realistic draws this frame and has its own surroundings. */
  frame(real: boolean): void {
    const vp = this.vp, outdoors = vp.mode !== 'plan' && (vp.site || vp.roof || vp.showContext);
    this.lights(outdoors);
    this.chip.hidden = groundHeld() || !surroundChoice().ground || !this.ed.house?.site.geo || this.ed.alternative !== null || !!this.ed.designs || !(vp.mode === 'plan' ? vp.site && vp.drafting : outdoors);
    if (real || vp.mode === 'plan') {
      if (real && this.live) { this.outside.dispose(); this.live = false; }
      else if (this.live) this.outside.hide();
      if (this.credit) this.credit.hidden = true;
      return;
    }
    const house = this.ed.house ?? null;
    const around = surroundingsOptions(house ?? undefined);
    if (!around.map && (around.neighbours === false || !house?.site.context)) {     // nothing to show: hold nothing
      if (this.live) { this.outside.dispose(); this.live = false; }
      this.credit?.remove();
      this.credit = null;
      this.creditKey = '';
      return;
    }
    this.outside.update({ weather: 'clear', season: null, at: null, day: 1, sky: SKY, house, rooms: new Map() });
    this.outside.apply();                         // shown; a clear sky puts nothing on the house's own surfaces
    this.live = true;
    const key = `${JSON.stringify(surroundChoice())}|${!!house?.site.geo}`;
    if (key !== this.creditKey) {
      this.creditKey = key;
      this.credit?.remove();
      this.credit = mapCredit(house ?? undefined);
      this.credit?.classList.add('around-credit');
      if (this.credit) vp.el.append(this.credit);
    }
    if (this.credit) this.credit.hidden = !outdoors;
  }

  /** The Christmas lights along the eaves, in season, from outside. */
  private lights(outdoors: boolean): void {
    const want = outdoors && surroundChoice().christmas && christmasSeason() && !!this.ed.house;
    if (this.bulbs && (!want || this.bulbsFor !== this.vp.modelVersion)) {
      this.bulbs.removeFromParent();
      this.bulbs.geometry.dispose();
      this.bulbs.material.map?.dispose();
      this.bulbs.material.dispose();
      this.bulbs = null;
      this.bulbsFor = -1;
    }
    if (!want || this.bulbsFor === this.vp.modelVersion) return;
    this.bulbsFor = this.vp.modelVersion;
    const p = eaveBulbs(this.vp.model) as THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial> | null;
    if (!p) return;
    p.layers.set(0);
    p.visible = true;
    p.name = 'Christmas lights';
    this.vp.scene.add(p);
    this.bulbs = p;
  }

  /** What is held now (for tests). */
  held(): { map: boolean; neighbours: number; lights: number; live: boolean } {
    const o = this.outside.held();
    return { map: o.map, neighbours: o.neighbours, lights: this.bulbs?.geometry.attributes.position!.count ?? 0, live: this.live };
  }

  // --- the site plan -----------------------------------------------------------------------------

  /** The site plan's view-only pieces: neighbours' outlines and the map ground, as far as they have arrived. */
  planExtras(house: House): { neighbours?: P[][]; under?: string } {
    if (groundHeld()) { const under = this.opts.planUnder(); return under ? { under } : {}; }
    const s = house.site, now = surroundChoice();
    const key = s.context && s.geo ? JSON.stringify([s.context, s.geo, s.plot, this.ed.source?.label, neighbourFileVersion(), now.distance]) : '';
    if (key !== this.plan.key) {
      this.plan.key = key;
      this.plan.list = null;
      const read = this.ed.source?.readFile;
      if (key && read) void loadNeighbours(house, read, contextReach(now.distance, s.geo!.anchor, s.plot)).then((list) => {
        if (this.plan.key !== key) return;
        this.plan.list = list && now.distance !== null ? neighboursWithin(list, plotRing({ parcel: s.parcel?.outline, plot: s.plot, footprint: s.footprint }), now.distance).shown.map((x) => x.b) : list;
        this.opts.plan();
      });
    }
    const service = now.ground && now.ground !== 'custom' ? now.ground as MapService : null;
    const mapKey = service && s.geo ? JSON.stringify([service, s.geo, s.plot, now.distance]) : '';
    if (mapKey !== this.plan.mapKey) {
      if (this.plan.map.startsWith('blob:')) URL.revokeObjectURL(this.plan.map);
      this.plan.mapKey = mapKey;
      this.plan.map = '';
      this.plan.mapUnder = '';
      if (mapKey) {
        const geo = s.geo!, cut = mapCut(geo, s.plot, now.distance ?? undefined);
        void stitch(service!, cut).then((bytes) => {
          if (this.plan.mapKey !== mapKey) return;
          const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: service === 'osm' ? 'image/png' : 'image/jpeg' }));
          const at = cutPlacement(geo, cut), size = cutSize(cut), w = at.width, hgt = w * size.h / size.w;
          this.plan.map = url;
          this.plan.mapUnder = `<g class="plan-map-ground" pointer-events="none" transform="${imageTransform(at)}"><image href="${url}" x="${-w / 2}" y="${-hgt / 2}" width="${w}" height="${hgt}" preserveAspectRatio="none" opacity="0.85"/></g>`;
          this.opts.plan();
        }, (e) => console.warn(`map ground: ${(e as Error).message}`));
      }
    }
    this.stats.plans++;
    return {
      ...(now.neighbours && this.plan.list?.length && { neighbours: this.plan.list.map((b) => b.p.map((q) => [q[0], q[1]] as P)) }),
      ...(this.plan.mapUnder && { under: this.plan.mapUnder }),
    };
  }
}

const SKY = new THREE.Color(0xbfd4e6);

function box(id: string): HTMLInputElement {
  return h('input', { type: 'checkbox', 'data-around': id }) as HTMLInputElement;
}

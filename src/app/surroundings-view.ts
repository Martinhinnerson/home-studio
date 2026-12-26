// Render's surroundings while editing (#743): the map ground, the neighbouring buildings and the Christmas lights,
// switched in the 3D view's display options (the "Around" menu) and drawn without Realistic too. The choices are
// render-map.ts's, the same in Render, the Realistic panel and here, kept in this browser and never in the house.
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
import { eaveBulbs } from '../viewer/christmas.ts';
import type { Editor } from './editor.ts';
import type { Viewport } from './viewport.ts';
import { Outside } from './realistic-outside.ts';
import { christmasSeason, lmStatus, mapCredit, onSurroundings, setChristmas, setGround, setNeighboursShown, surroundChoice, surroundingsOptions, type MapSource } from './render-map.ts';
import { stitch, type MapService } from './underlay-map.ts';
import { cutPlacement, cutSize, mapCut } from './underlay-map-logic.ts';
import { imageTransform } from './underlay.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';

type P = [number, number];

export class SurroundingsView {
  readonly menu: HTMLDetailsElement;
  private readonly body: HTMLElement;
  private readonly outside: Outside;
  private live = false;
  private credit: HTMLElement | null = null;
  private creditKey = '';
  private bulbs: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial> | null = null;
  private bulbsFor = -1;
  private lm = false;
  private plan = { key: '', list: null as ContextBuilding[] | null, mapKey: '', map: '', mapUnder: '' };
  /** Times the site plan asked for its pieces (for tests). */
  stats = { plans: 0 };

  constructor(private ed: Editor, private vp: Viewport, private opts: { place(): void; plan(): void }) {
    this.outside = new Outside(ed, vp);
    this.body = h('div', { class: 'show-menu', role: 'group', 'aria-label': t('Map, neighbours and decorations') });
    const summary = h('summary', { 'aria-label': t('Map, neighbours and decorations'), title: t('Map, neighbours and decorations: also while editing') },
      svgIcon(), h('span', { class: 'txt' }, t('Around|surroundings menu')));
    this.menu = h('details', { id: 'around-menu' }, summary, this.body) as HTMLDetailsElement;
    this.menu.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.menu.open || document.querySelector('dialog[open]')) return;
      this.menu.open = false;
      summary.focus();
      e.stopPropagation();
    });
    onSurroundings(() => { this.fill(); this.vp.requestRender(); this.opts.plan(); });
    ed.on((what) => { if (what === 'model') this.fill(); });
    void lmStatus().then((s) => { this.lm = !!s?.configured; this.fill(); });
    this.fill();
  }

  /** The menu's rows, again for the house and the choices as they are now. */
  private fill(): void {
    const house = this.ed.house, placed = !!house?.site.geo, now = surroundChoice();
    const focused = (document.activeElement as HTMLElement | null)?.dataset.around;
    const rows: HTMLElement[] = [h('h5', {}, t('Surroundings'))];
    const ground = h('select', { 'data-around': 'ground', 'aria-label': t('Ground') }) as HTMLSelectElement;
    const options: [string, string][] = [['', t('Off|ground')], ['osm', t('Street map (OpenStreetMap)')], ['esri', t('Aerial photo (Esri World Imagery)')]];
    if (this.lm || now.source === 'lm') options.push(['lm', t('Orthophoto (Lantmäteriet, Sweden)')]);
    if (now.source === 'custom') options.push(['custom', t('Own tile address')]);
    ground.replaceChildren(...options.map(([v, l]) => new Option(l, v)));
    ground.value = placed ? now.ground ?? '' : '';
    ground.disabled = !placed;
    ground.onchange = () => setGround((ground.value || null) as MapSource | null, (ok) => { if (!ok) ground.value = surroundChoice().ground ?? ''; }, this.body);
    rows.push(h('label', { class: 'r' }, t('Ground'), ground));
    if (house?.site.context) {
      const n = h('input', { type: 'checkbox', role: 'switch', 'data-around': 'neighbours' }) as HTMLInputElement;
      n.checked = now.neighbours;
      n.disabled = !placed;
      n.onchange = () => setNeighboursShown(n.checked);
      rows.push(h('label', { class: 'r' }, n, t('Neighbouring buildings')));
    }
    if (christmasSeason()) {
      const x = h('input', { type: 'checkbox', role: 'switch', 'data-around': 'christmas' }) as HTMLInputElement;
      x.checked = now.christmas;
      x.onchange = () => setChristmas(x.checked);
      rows.push(h('label', { class: 'r' }, x, t('Christmas decorations')),
        h('p', { class: 'muted' }, t('Here, lights along the eaves; Render also hangs the wreath and the stars and candles in the windows.')));
    }
    if (!placed) {
      const link = h('button', { type: 'button', class: 'link', 'data-around': 'place' }, t('Place the house on the map'));
      link.onclick = () => { this.menu.open = false; this.opts.place(); };
      rows.push(h('p', { class: 'muted' }, t('A map needs to know where the house is.'), ' ', link));
    }
    rows.push(h('p', { class: 'muted' }, t('The same choice as Render\'s, kept in this browser. Shown in 3D and on the plan\'s Site level.')));
    this.body.replaceChildren(...rows);
    if (focused) this.body.querySelector<HTMLElement>(`[data-around=${focused}]`)?.focus({ preventScroll: true });
  }

  // --- 3D ----------------------------------------------------------------------------------------

  /** Before each frame of the editor's view. `real`: Realistic draws this frame and has its own surroundings. */
  frame(real: boolean): void {
    const vp = this.vp, outdoors = vp.mode !== 'plan' && (vp.site || vp.roof || vp.showContext);
    this.lights(outdoors);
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
    const s = house.site, now = surroundChoice();
    const key = s.context && s.geo ? JSON.stringify([s.context, s.geo, s.plot, this.ed.source?.label]) : '';
    if (key !== this.plan.key) {
      this.plan.key = key;
      this.plan.list = null;
      const read = this.ed.source?.readFile;
      if (key && read) void loadNeighbours(house, read).then((list) => {
        if (this.plan.key !== key) return;
        this.plan.list = list;
        this.opts.plan();
      });
    }
    const service = now.ground && now.ground !== 'custom' ? now.ground as MapService : null;
    const mapKey = service && s.geo ? JSON.stringify([service, s.geo, s.plot]) : '';
    if (mapKey !== this.plan.mapKey) {
      if (this.plan.map.startsWith('blob:')) URL.revokeObjectURL(this.plan.map);
      this.plan.mapKey = mapKey;
      this.plan.map = '';
      this.plan.mapUnder = '';
      if (mapKey) {
        const geo = s.geo!, cut = mapCut(geo, s.plot);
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

function svgIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'i');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14');      // a folded map
  svg.append(path);
  return svg;
}

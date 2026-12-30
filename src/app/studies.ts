// Studies (#756): one button and one list for what the editor can work out about a house without changing it. Each row
// drives the switch that is there (light levels, coverage, runoff, the Audio layer) or a card of its own
// (study-cards.ts), goes to the level and view it needs, and says how it is doing. One study is on at a time.
import { coverageView } from './coverage-overlay.ts';
import { isSource, radioNodes } from '../core/radio.ts';
import type { House } from '../core/spec.ts';
import { audioOf } from './audio-overlay.ts';
import { openSection } from './command-panels.ts';
import { goAndRun, missingFor, type Going, type Needs } from './command-go.ts';
import type { Editor } from './editor.ts';
import { t, tn } from './i18n.ts';
import { AreasStudy } from './panel-areas.ts';
import { checkCount, checkHouse, checkStale, CheckStudy } from './house-check.ts';
import { lightingView } from './lighting-overlay.ts';
import { runoffView } from './runoff-overlay.ts';
import { located, SectionStudy, SoundStudy, SunStudy, type SunDate } from './study-cards.ts';
import { EarthStudy, HeatStudy, RadioStudy } from './study-estimates.ts';
import { meshOf } from './mesh-data.ts';
import { MeshStudy } from './study-mesh.ts';
import { el, studied } from './study-view.ts';
import { SolarStudyCard, type SunTime } from './solar-study.ts';

export interface StudiesDeps extends Going {
  setTool: (name: string) => void;
  /** something is being drawn or dragged */
  busy: () => boolean;
  /** the Realistic view: its date is the sun study's date, and its time the solar panels' */
  realistic: { date: string; minutes: number };
}

interface Study {
  id: string;
  /** its row in the Ctrl/⌘+K box */
  command: string;
  name: string;
  needs: Needs;
  icon: string;
  /** the row is this button of the page (#studies-actions), which opens something */
  button?: string;
  /** none: the row only opens something */
  view?: { readonly on: boolean; readonly visible: boolean };
  set: (on: boolean) => void;
  /** where it shows while it is on */
  where: () => string;
  /** a few words when there is nothing to work it out from */
  lacks?: () => string;
  state?: () => string;
}

const PLAN: Needs = { level: 'floor', view: 'plan' };
const all = new WeakMap<Editor, Studies>();
/** The editor's studies, once main.ts has made them. */
export const studiesOf = (ed: Editor): Studies | undefined => all.get(ed);

const radios = new WeakMap<House, boolean>();
/** Something in the house sends Wi-Fi, Zigbee or Thread. */
function hasRadio(house: House | null): boolean {
  if (!house) return false;
  let has = radios.get(house);
  if (has === undefined) radios.set(house, has = radioNodes(house).nodes.some(isSource));
  return has;
}

/** One of the display lists has opened: the others close (#755, #756). */
const OPENED = 'display-list-open';

export class Studies {
  readonly list: Study[];
  private button = el('button');
  private menu = el('div', '', 'display-list');
  private was = new Set<string>();
  private drawn = '';

  constructor(private deps: StudiesDeps) {
    const { ed } = deps;
    all.set(ed, this);
    const dateBox = () => document.querySelector<HTMLInputElement>('#realistic-bar [data-real=date]');
    const date: SunDate = { get: () => deps.realistic.date, set: (d) => {
      deps.realistic.date = d;
      const box = dateBox();
      if (box) { box.value = d; box.dispatchEvent(new Event('change')); }
    } };
    const time: SunTime = { get: () => deps.realistic.minutes, set: (m) => {
      deps.realistic.minutes = m;
      const box = document.querySelector<HTMLInputElement>('#realistic-bar [data-real=time]');
      if (box) { box.value = String(m); box.dispatchEvent(new Event('input')); }
    } };
    const audioBox = () => document.querySelector<HTMLInputElement>('[data-audio-layer]');
    const toMap = () => openSection(deps, 'place-on-map'), sun = new SunStudy(ed, date, toMap), solar = new SolarStudyCard(ed, date, time, toMap), light = lightingView(ed), coverage = coverageView(ed), runoff = runoffView(ed);
    const sound = new SoundStudy(ed, { on: () => !!audioBox()?.checked, set: () => audioBox()?.click() });
    const heat = new HeatStudy(ed), radio = new RadioStudy(ed), earth = new EarthStudy(ed), mesh = new MeshStudy(ed);
    const sections = new SectionStudy(ed, deps.setTool);
    const check = new CheckStudy(ed), areas = new AreasStudy(ed), pages = (id: string) => () => document.getElementById(id)!.click();
    const plan = () => t('shown on the plan'), house = () => studied(ed), floor = () => house()?.floors[ed.vp.floor];
    const sensors = () => { const f = floor(); return f ? f.motion.length + f.devices.filter((d) => d.kind === 'camera').length : 0; };
    const design = () => (ed.alternative ? t('not for an alternative') : '');
    const found = () => { const n = checkCount(ed); return n === null ? '' : checkStale(ed) ? t('changed since the last check') : n ? tn(n, '{n} to look at', '{n} to look at') : t('nothing found'); };
    this.list = [
      // runs whenever it is asked for (#827); its results stay on the card until the next check
      { id: 'checks', command: 'check-house', name: t('Check the house'), needs: {}, icon: 'check', view: check, set: (on) => { if (!on) check.set(false); else if (!ed.lookOnly()) { check.set(true); void checkHouse(ed); } }, where: () => found() || t('shown'), lacks: design, state: found },
      { id: 'quantities', command: 'menu-quantities', button: 'menu-quantities', name: t('Quantities'), needs: {}, icon: 'list', set: pages('menu-quantities'), where: () => '' },
      { id: 'areas', command: 'areas', name: t('Areas|house'), needs: {}, icon: 'rooms', view: areas, set: (on) => areas.set(on), where: () => t('shown'), lacks: () => (house()?.floors.some((f) => f.rooms.length) ? '' : t('no rooms yet')) },
      { id: 'renovation', command: 'menu-renovation', button: 'menu-renovation', name: t('Renovation and timeline'), needs: {}, icon: 'plan', set: pages('menu-renovation'), where: () => '' },
      { id: 'garden-year', command: 'menu-garden-year', button: 'menu-garden-year', name: t('Garden year'), needs: {}, icon: 'tree', set: pages('menu-garden-year'), where: () => '' },      // #1014
      { id: 'sun', command: 'sun-hours', name: t('Sun hours by window'), needs: {}, icon: 'sun', view: sun, set: (on) => sun.set(on), where: () => t('shown'), lacks: () => (located(house()) ? '' : t('no place on the map')) },
      { id: 'solar', command: 'solar-yield', name: t('Solar panels: shade and yield'), needs: {}, icon: 'solar', view: solar, set: (on) => solar.set(on), where: () => t('shown'), lacks: () => (!house()?.site.roofs.some((r) => r.solar?.length) ? t('no solar panels yet') : located(house()) ? '' : t('no place on the map')) },
      { id: 'light', command: 'light-levels', name: t('Light levels'), needs: PLAN, icon: 'devices', view: light, set: (on) => light.set(on), where: plan, lacks: () => (floor()?.lamps.length ? '' : t('no lamps here')) },
      { id: 'coverage', command: 'coverage', name: t('What sensors and cameras see'), needs: PLAN, icon: 'eye', view: coverage, set: (on) => coverage.set(on), where: plan, lacks: () => (sensors() ? '' : t('no sensors here')) },
      { id: 'sound', command: 'layer:audio', name: t('Sound: speakers and listening places'), needs: { ...PLAN, drawn: true }, icon: 'speaker', view: sound, set: (on) => sound.set(on), where: plan,
        lacks: () => { const f = floor(), a = f && audioOf(f); return !a?.speakers.length ? t('no speakers here') : a.listening.length ? '' : t('no listening place here'); } },
      { id: 'runoff', command: 'label:terrain-runoff', name: t('Rain runoff'), needs: { level: 'site', view: 'plan' }, icon: 'rain', view: runoff, set: (on) => (on ? runoff.ask() : runoff.set(false)), where: plan, lacks: () => (house()?.site.terrain ? '' : t('no heights on the plot')) },
      { id: 'sections', command: 'sections', name: t('Section and wall front views'), needs: { ...PLAN, drawn: true }, icon: 'section', view: sections, set: (on) => { if (!on || !ed.lookOnly()) sections.set(on); }, where: () => t('shown'), lacks: design,
        state: () => { const n = house()?.sections?.length ?? 0; return n ? tn(n, '{n} section line', '{n} section lines') : ''; } },
      { id: 'heat', command: 'heat-loss', name: t('Heat loss per room'), needs: {}, icon: 'heat', view: heat, set: (on) => heat.set(on), where: () => t('shown'), lacks: () => (house()?.floors.some((f) => f.rooms.length) ? '' : t('no rooms yet')) },
      { id: 'radio', command: 'radio-reach', name: t('Wi-Fi, Zigbee and Thread reach'), needs: PLAN, icon: 'wifi', view: radio, set: (on) => radio.set(on), where: plan, lacks: () => (hasRadio(house()) ? '' : t('no radios placed')) },
      // the real links, from a map the person brings in (#968)
      { id: 'mesh', command: 'mesh-links', name: t('Zigbee links, as reported'), needs: PLAN, icon: 'mesh', view: mesh, set: (on) => mesh.set(on), where: plan, lacks: () => { const m = this.open ? meshOf(ed) : null; return m?.ready && !m.map ? t('no map yet') : ''; } },
      { id: 'earth', command: 'cut-fill', name: t('Cut and fill'), needs: { level: 'site', view: 'plan' }, icon: 'earth', view: earth, set: (on) => earth.set(on), where: plan, lacks: () => (house()?.site.terrain ? '' : t('no heights on the plot')) },
    ];
    this.build();
    ed.on(() => this.follow());
    const prev = ed.vp.onRender;
    ed.vp.onRender = () => { prev?.(); this.follow(); };
    this.follow();
  }

  /** What a press on the row does: the study comes on where it can be seen, or goes off if it is seen already. */
  press(id: string): unknown {
    const s = this.list.find((x) => x.id === id || x.command === id), { ed } = this.deps;
    if (!s) return false;
    if (!ed.doc) { ed.toast(t('Open a house first.')); return false; }
    const { vp } = ed, here = !Object.keys(missingFor(vp, s.needs)).length;
    if (s.view?.on && here) { s.set(false); this.follow(); return; }
    if (this.deps.busy()) { ed.toast(t('Finish or cancel what you are drawing first')); return false; }
    return goAndRun(this.deps, s.needs, () => { s.set(true); this.follow(s.id); });
  }

  /** As press, but a study that is on is worked out once more instead of going off: what a command or a link does. */
  start(id: string): unknown {
    const s = this.list.find((x) => x.id === id || x.command === id);
    const done = s?.view?.on ? (s.set(true), this.follow(s.id)) : this.press(id);
    (s?.view as { byCommand?: () => void } | undefined)?.byCommand?.();
    return done;
  }

  /** No room for the list beside what it shows. */
  private get narrow(): boolean { return this.deps.ed.vp.el.clientWidth < 720; }
  get open(): boolean { return !this.menu.hidden; }
  show(open: boolean, focus = true): void {
    if (open === this.open) return;
    this.menu.hidden = !open;
    this.button.setAttribute('aria-expanded', String(open));
    this.button.classList.toggle('on', open);
    this.deps.ed.vp.el.classList.toggle('studies-open', open);
    if (!open) return;
    for (const d of document.querySelectorAll<HTMLDetailsElement>('#display-options details[open]')) d.open = false;
    document.dispatchEvent(new CustomEvent(OPENED, { detail: 'studies' }));
    this.place();
    this.drawn = '';
    this.follow();
    if (focus) (this.menu.querySelector<HTMLElement>('.row[aria-pressed=true]') ?? this.menu.querySelector<HTMLElement>('.row'))?.focus();
  }

  /** Beside the column of display buttons, whatever its width. */
  private place(): void {
    const column = document.getElementById('display-options')!.getBoundingClientRect(), view = this.deps.ed.vp.el.getBoundingClientRect();
    if (column.width) this.deps.ed.vp.el.style.setProperty('--studies-right', `${Math.round(view.right - column.left + 8)}px`);
  }

  private build(): void {
    const { button: b, menu } = this, { ed } = this.deps, row = document.getElementById('display-options')!;
    b.type = 'button';
    b.id = 'studies-button';
    b.className = 'tog';
    b.innerHTML = '<svg class="i" aria-hidden="true"><use href="#i-studies"/></svg><span class="txt"></span>';
    b.querySelector('.txt')!.textContent = t('Studies');
    b.title = t('Studies: sun, light, sound, rain and more, worked out from the house. Nothing here changes it.');
    b.setAttribute('aria-label', t('Studies'));
    b.setAttribute('aria-expanded', 'false');
    b.setAttribute('aria-controls', 'studies-list');
    const show = document.getElementById('show-button');
    if (show) show.after(b); else row.prepend(b);
    b.onclick = () => this.show(!this.open);

    menu.id = 'studies-list';
    menu.hidden = true;
    menu.setAttribute('role', 'group');
    menu.setAttribute('aria-label', t('Studies'));
    menu.append(el('h5', t('Studies · nothing here changes the house')));
    for (const s of this.list) {
      const own = s.button ? document.getElementById(s.button) as HTMLButtonElement : null, r = own ?? el('button');
      r.type = 'button';
      r.classList.add('row');
      r.dataset.study = s.id;
      r.innerHTML = `<svg class="i" aria-hidden="true"><use href="#i-${s.icon}"/></svg>`;
      r.append(el('span', s.name, 'name txt'), el('small', '', 'state'));
      menu.append(r);
      if (own) {        // its own press, set in main.ts, opens it; why it cannot is said under it
        const why = document.getElementById(`${s.button}-why`);
        if (why) menu.append(why);
        r.addEventListener('click', () => { if (!why) this.show(false); });
        continue;
      }
      r.onclick = () => {
        this.press(s.id);
        if (this.narrow) this.show(false);       // no room for the list beside what it shows
      };
    }
    menu.append(el('p', t('Each study shows its result and “What this assumes”. One is on at a time.'), 'muted'));
    ed.vp.el.append(menu);

    menu.addEventListener('keydown', (e) => {
      const rows = [...menu.querySelectorAll<HTMLElement>('.row')], i = rows.indexOf(document.activeElement as HTMLElement);
      const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null;
      if (to === null) return;
      e.preventDefault();
      e.stopPropagation();
      rows[(to + rows.length) % rows.length]!.focus();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.open) return;
      const at = document.activeElement, own = at === b || menu.contains(at);
      // what is being drawn, a field, the shortcut sheet and the search box have their own Escape
      if (!own && (this.deps.busy() || at?.matches('input, select, textarea') || at?.closest('dialog, [role=dialog]') || document.querySelector('#help:not(.hidden):not([hidden])'))) return;
      e.preventDefault();
      e.stopPropagation();
      this.show(false);
      (b.getClientRects().length ? b : document.getElementById('display-toggle'))?.focus();
    }, true);
    // where it covers the drawing, a press beside it closes it, as with the other lists
    document.addEventListener('pointerdown', (e) => { if (this.open && this.narrow && !menu.contains(e.target as Node) && !b.contains(e.target as Node)) this.show(false); }, true);
    document.addEventListener(OPENED, (e) => { if ((e as CustomEvent).detail !== 'studies') this.show(false); });
    row.addEventListener('toggle', (e) => { if ((e.target as HTMLDetailsElement).open) this.show(false); }, true);
    new ResizeObserver(() => { if (this.open) this.place(); }).observe(ed.vp.el);
  }

  /** One at a time, whichever switch turned one on (the list, Properties, Layers, the palette); then the rows. */
  private follow(started?: string): void {
    const on = this.list.filter((s) => s.view?.on);
    if (on.length > 1) {
      const keep = on.find((s) => s.id === started) ?? on.find((s) => !this.was.has(s.id)) ?? on[0]!;
      for (const s of on) if (s !== keep) s.set(false);
    }
    this.was = new Set(this.list.filter((s) => s.view?.on).map((s) => s.id));
    if (!this.open) return;
    const states = this.list.map((s) => this.stateOf(s)), text = JSON.stringify([states, [...this.was]]);
    if (text === this.drawn) return;
    this.drawn = text;
    this.list.forEach((s, i) => {
      const r = this.menu.querySelector<HTMLElement>(`[data-study="${s.id}"]`)!, isOn = !!s.view?.on;
      if (s.view) r.setAttribute('aria-pressed', String(isOn));
      r.classList.toggle('on', isOn);
      r.querySelector('.state')!.textContent = states[i]!;
    });
  }

  private stateOf(s: Study): string {
    if (!studied(this.deps.ed)) return '';
    if (s.view?.on) return s.view.visible ? s.where() : s.needs.level === 'site' ? t('on, seen on the whole plot in Plan') : t('on, seen in Plan');
    return s.lacks?.() || s.state?.() || '';
  }
}

export const mountStudies = (deps: StudiesDeps): Studies => new Studies(deps);

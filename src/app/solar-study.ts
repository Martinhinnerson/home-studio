// The Solar panels study (#962): what shades each group of panels and what a clear sky would give it, at a time, over a
// day and over a year. The sums are core/solar-yield.ts's: the day and the year beside the page (study-work.ts), the
// moment here, so that it follows the time slider. In 3D each panel is darkened by how much of it is in shade then.
import * as THREE from 'three';
import { neighbours } from '../build.ts';
import { frameKey, toOwn } from '../core/frame.ts';
import { about, EFFICIENCY, shareText, solarMoment, solarSetup, wattText, type SolarMonth, type SolarSetup, type SolarStudy, type SolarStudyGroup } from '../core/solar-yield.ts';
import { sunPosition, zonedTime } from '../core/solar.ts';
import type { House } from '../core/spec.ts';
import { displayUnits } from '../core/display-units.ts';
import { perAreaText } from '../core/heatloss.ts';
import type { Editor } from './editor.ts';
import { lang, t, tn } from './i18n.ts';
import { neighbourFileVersion } from './neighbour-file.ts';
import { hhmm, sunPlace, sunText } from './render-sun.ts';
import { groupNames, shadersText } from './solar-words.ts';
import { located, type SunDate } from './study-cards.ts';
import { WorkedOut } from './study-estimates.ts';
import { button, el, houseNumber, table } from './study-view.ts';

/** The time of day the Realistic view shows, minutes after midnight, so that both speak of the same moment. */
export interface SunTime { get: () => number; set: (minutes: number) => void }

const LAYER = 'solar-shade';
const kwh = (v: number) => `${about(v)} kWh`;
const pad = (n: number) => String(n).padStart(2, '0');

export class SolarStudyCard extends WorkedOut<'solar'> {
  private ready: { key: string; setup: SolarSetup; study: SolarStudy } | null = null;
  private group = '';
  private moment = '';
  private marked = false;
  private open = new Set<string>();
  private readonly now = el('div', '', 'solar-now');
  private readonly slider = el('input');
  private readonly readout = el('span', '', 'muted');

  constructor(ed: Editor, private date: SunDate, private time: SunTime, private place: () => void) {
    super(ed, 'solar', t('Solar panels: shade and yield'));
    Object.assign(this.slider, { type: 'range', min: '0', max: '1435', step: '5' });
    this.slider.dataset.solar = 'time';
    this.slider.setAttribute('aria-label', t('Time of day'));
    this.slider.oninput = () => { this.time.set(Number(this.slider.value)); this.update(); };
  }

  protected key(house: House): string { return `${houseNumber(house)}/${this.date.get()}/${neighbourFileVersion()}`; }

  protected draw(house: House, key: string): void {
    if (!house.site.roofs.some((r) => r.solar?.length)) {
      this.wipe();
      this.fill([el('p', t('There are no solar panels on the roofs. Add them with the Roof tool: + Solar panels.'))], []);
      return;
    }
    if (!located(house)) {
      this.wipe();
      this.fill([el('p', t('The house has no place on the map, so the way of the sun is not known. Give its latitude and longitude in House settings ▸ Place on map.')),
        button(t('Place on map'), this.place)], []);
      return;
    }
    const { latitude, longitude, timeZone } = sunPlace(house.site), place = { latitude, longitude, north: house.site.geo?.north ?? 0, tz: timeZone }, source = this.ed.source;
    void (house.site.context && source ? neighbours(house, (p) => source.readFile(p)) : Promise.resolve(null)).then((found) => {
      if (this.current() !== key) return;
      const near = found ?? [];
      this.work({ kind: 'solar', units: displayUnits(), house, place, dates: [this.date.get()], neighbours: near }, (a) => {
        this.ready = { key, setup: solarSetup(house, place, near), study: a.solar };
        this.show();
      });
    }).catch((e) => { if (this.current() === key) this.failed(e); });
  }
  protected override clear(): void { super.clear(); this.wipe(); }
  private wipe(): void { this.ready = null; this.moment = ''; this.put(null); }
  private put(marks: THREE.Group | null): void { if (!marks && !this.marked) return; this.marked = !!marks; this.ed.overlay.set(LAYER, marks); }

  override update(): void {
    super.update();
    const { vp } = this.ed;
    if (!this.ready || this.ready.key !== this.shown) return;
    const moment = [this.time.get(), vp.modelVersion, vp.mode, frameKey({ frame: vp.placedAs })].join('/');
    if (moment !== this.moment) { this.moment = moment; this.showMoment(); }
  }

  // --- the moment -------------------------------------------------------------------------------------------------------

  private showMoment(): void {
    const { setup } = this.ready!, { place } = setup, minutes = this.time.get(), at = zonedTime(this.date.get(), minutes, place.tz);
    const sun = sunPosition(new Date(at), place.latitude, place.longitude), names = groupNames(setup.groups), all = setup.groups.map((g) => solarMoment(setup, g, at));
    const text = `${hhmm(minutes)} · ${sunText(sun.elevation, sun.azimuth)}`;
    this.slider.value = String(minutes);
    this.slider.setAttribute('aria-valuetext', text);
    this.readout.textContent = text;
    const lit = (x: number | null) => (x !== null ? shareText(x) : sun.elevation <= 0 ? '–' : t('sun behind the roof'));
    const rows = setup.groups.map((g, i) => ({ cells: [names.get(g.id)!, lit(all[i]!.lit), wattText(all[i]!.w)], data: { group: g.id } as Record<string, string>, total: false }));
    if (rows.length > 1) rows.push({ cells: [t('Together|solar'), '', wattText(all.reduce((n, m) => n + m.w, 0))], data: { total: '' }, total: true });
    this.now.replaceChildren(table([t('Panels|solar'), t('In sun'), t('Gives')], rows));
    this.mark(all.map((m) => m.shade));
  }

  /** A dark sheet on each panel, as dark as much of it is in shade; only on panels that can be seen. */
  private mark(shade: number[][]): void {
    const { vp } = this.ed, { groups } = this.ready!.setup, seen = new Set<string>(), marks = new THREE.Group();
    const walk = (o: THREE.Object3D) => { if (!o.visible) return; if (o.userData.part === 'solar') seen.add(String(o.userData.src)); o.children.forEach(walk); };
    if (vp.mode !== 'plan') walk(vp.model);
    groups.forEach((g, i) => {
      if (!seen.has(g.id)) return;
      const by = new Map<number, number[]>();
      g.panels.forEach((p, k) => {
        if (!shade[i]![k]) return;
        const [a, b, c, d] = p.corners.map((q) => { const n = q.map((v, j) => v + g.normal[j]! * 0.012); return [...toOwn(vp.placedAs, n), n[2]!]; }) as [number[], number[], number[], number[]];
        by.set(shade[i]![k]!, [...(by.get(shade[i]![k]!) ?? []), ...a, ...b, ...c, ...a, ...c, ...d]);
      });
      for (const [part, points] of by) {
        const shape = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
        marks.add(new THREE.Mesh(shape, new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.8 * part, side: THREE.DoubleSide, depthWrite: false })));
      }
    });
    this.put(marks.children.length ? marks : null);
  }

  // --- the card ---------------------------------------------------------------------------------------------------------

  /** A part that is folded until asked for, and stays as it was left. */
  private fold(id: string, title: string, ...parts: Node[]): HTMLElement {
    const d = el('details');
    d.dataset.solar = id;
    d.open = this.open.has(id);
    d.ontoggle = () => { if (d.open) this.open.add(id); else this.open.delete(id); };
    d.append(el('summary', title), ...parts);
    return d;
  }

  private show(): void {
    const { study } = this.ready!, names = groupNames(study.groups), had = this.card.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.solar : undefined;
    if (!study.groups.length) { this.fill([el('p', t('The solar panels cannot be drawn as they lie now, so there is nothing to work out.'))], []); return; }
    const g = study.groups.find((x) => x.id === this.group) ?? study.groups[0]!, day = g.days[0]!, { year } = g;
    const dateRow = el('label', t('Date') + ' ', 'study-field'), date = el('input');
    date.type = 'date';
    date.value = this.date.get();
    date.dataset.solar = 'date';
    date.onchange = () => { if (date.value) { this.date.set(date.value); this.update(); } };
    dateRow.append(date);
    const parts: Node[] = [el('p', t('Modelled for a clear sky. Weather, dirt and string effects are not included, so a real year gives clearly less.'), 'muted'), dateRow, this.slider, this.readout, this.now];
    if (study.groups.length > 1) {
      const label = el('label', t('Panels|solar') + ' ', 'study-field'), pick = el('select');
      for (const x of study.groups) pick.append(new Option(names.get(x.id)!, x.id, false, x === g));
      pick.dataset.solar = 'group';
      pick.onchange = () => { this.group = pick.value; this.show(); };
      label.append(pick);
      parts.push(label);
    }
    const lost = (own: number, free: number) => (free - own > free * 0.005 ? shareText(1 - own / free) : '–');
    parts.push(el('h5', t('This day')), el('p', matters(day) ? t('About {kwh}, {free} without shade.', { kwh: kwh(day.kwh), free: kwh(day.free) }) : t('About {kwh}.', { kwh: kwh(day.kwh) })));
    parts.push(day.shaded.length ? list(day.shaded.map((s) => t('Shade {from}–{to}: {what}', { from: s.from, to: s.to, what: shadersText(s.by) }))) : el('p', t('Nothing shades them this day.')));
    parts.push(this.fold('hours', t('Hour by hour'), table([t('From|hour'), t('In sun'), t('Gives')], day.hours.map((h) => ({ cells: [h.hour, h.lit === null ? '–' : shareText(h.lit), wattText(h.w)], data: { hour: h.hour } })))));
    parts.push(el('h5', t('A year of clear days')), el('p', year.by.length && matters(year) ? t('About {kwh}. Shade takes about {part}: {what}.', { kwh: kwh(year.kwh), part: shareText(1 - year.kwh / year.free), what: shadersText(year.by.map((b) => b.what)) })
      : t('About {kwh}. Hardly anything shades them.', { kwh: kwh(year.kwh) })));
    parts.push(...yearGrid(year.months));
    const month = monthNames();
    parts.push(this.fold('months', t('Month by month'), table([t('Month'), 'kWh', t('Lost to shade')], year.months.map((m) => ({ cells: [month[m.month - 1]!, String(about(m.kwh)), lost(m.kwh, m.free)], data: { month: String(m.month) } })))));
    const worst = year.panels.filter((p) => p.lost >= 0.01).slice(0, 5);
    if (worst.length) parts.push(this.fold('panels', t('Panels that lose most'), list(worst.map((p) => t('Row {row}, number {column}: {part}', { row: p.row, column: p.column, part: shareText(p.lost) }))),
      el('p', t('Rows from the eaves up, numbers from the left as you stand outside and look at the roof.'), 'muted')));
    this.fill(parts, assumes(study, g, this.ready!.setup));
    this.moment = '';
    this.update();
    if (had) this.card.querySelector<HTMLElement>(`[data-solar="${had}"]`)?.focus({ preventScroll: true });
  }
}

/** Whether shade takes enough to speak of. */
const matters = (x: { kwh: number; free: number }) => about(x.kwh) !== about(x.free) && x.free - x.kwh > x.free * 0.005;
const list = (lines: string[]): HTMLElement => { const ul = el('ul'); for (const l of lines) ul.append(el('li', l)); return ul; };
const monthNames = (): string[] => { const f = new Intl.DateTimeFormat(lang, { month: 'short', timeZone: 'UTC' }); return [...Array(12).keys()].map((m) => f.format(Date.UTC(2026, m, 15)).replace('.', '')); };

/** Month by hour, a square for each: bright in the sun, dark in shade, none where the sun is not on the slope. */
function yearGrid(months: SolarMonth[]): Node[] {
  const hours = [...Array(24).keys()].filter((h) => months.some((m) => m.lit[h] !== null)), names = monthNames();
  if (!hours.length) return [];
  const all = [...Array(hours.at(-1)! - hours[0]! + 1).keys()].map((i) => i + hours[0]!), out = el('table', '', 'solar-year'), head = el('tr'), body = el('tbody'), top = el('thead');
  const said = el('p', t('Point at a square for its share in the sun.'), 'muted solar-said');
  out.append(el('caption', t('How much of the panels is in the sun, by month and hour'), 'sr-only'));
  head.append(el('td'));
  for (const h of all) { const th = el('th', (h - all[0]!) % 3 ? '' : pad(h)); th.scope = 'col'; if (!th.textContent) th.setAttribute('aria-label', pad(h)); head.append(th); }
  top.append(head);
  for (const m of months) {
    const tr = el('tr'), th = el('th', names[m.month - 1]!);
    th.scope = 'row';
    tr.append(th);
    for (const h of all) {
      const td = el('td'), lit = m.lit[h] ?? null;
      if (lit !== null) {
        td.append(el('span', shareText(lit), 'sr-only'));
        td.className = 'lit';
        td.style.setProperty('--lit', `${Math.round(lit * 100)}%`);
        td.dataset.said = t('{month}, {from}–{to}: {part} in the sun', { month: names[m.month - 1]!, from: pad(h), to: pad((h + 1) % 24), part: shareText(lit) });
      }
      tr.append(td);
    }
    body.append(tr);
  }
  out.append(top, body);
  out.onpointerover = out.onclick = (e) => { const td = (e.target as HTMLElement).closest<HTMLElement>('[data-said]'); if (td) said.textContent = td.dataset.said!; };
  const scale = el('div', '', 'study-scale solar-scale');
  scale.append(el('span', t('shade')), el('i'), el('span', t('sun')));
  return [out, scale, said];
}

function assumes(study: SolarStudy, g: SolarStudyGroup, { place }: SolarSetup): string[] {
  const can = study.counted;
  return [
    t('The clear sky is a published model (simplified Solis, Ineichen 2008): direct sun, light from the sky and a little from the ground.'),
    g.assumed ? tn(g.count, '{n} panel of {peak} in all, taken from its area: {rate}. Write the watts of a panel in Properties to use their own.', '{n} panels of {peak} in all, taken from their area: {rate}. Write the watts of a panel in Properties to use their own.', { peak: wattText(g.peak), rate: perAreaText(EFFICIENCY * 1000) })
      : tn(g.count, '{n} panel of {peak} in all.', '{n} panels of {peak} in all.', { peak: wattText(g.peak) }),
    t('14 % is lost in the inverter, the cables and the like.'),
    t('Left out: clouds, dirt, snow, heat, and what one shaded panel does to the others in its string.'),
    t('Each panel is judged at nine points. A shaded point loses the direct sun and keeps the light from the sky.'),
    t('What can shade them here: {what}.', { what: shadersText(can) }),
    ...(can.includes('tree') ? [t('Trees and bushes are solid, also in winter, and as large as they are in the house file.')] : []),
    t('Hedges, fences, balconies and other garden things do not shade.'),
    t('The year is one day for each month, times the days of the month.'),
    t('Times in {timeZone}.', { timeZone: String(place.tz) }),
  ];
}

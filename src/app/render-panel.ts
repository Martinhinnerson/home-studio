// Render (#79): the Simulated panel. Sun and time of day, weather, wind, lamps, doors and windows,
// room occupancy and sensors (the sun's controls: render-sun.ts), each driving the SimulatedStates source (render-sim.ts). Nothing here
// talks to Home Assistant. Every control carries data-sim="..." so tests can find it.

import { h } from './panel.ts';
import type { SimulatedStates } from './render-sim.ts';
import { WEATHERS, type Weather } from './sim-weather.ts';
import { lightRow } from './render-sim-light.ts';
import { t } from './i18n.ts';

const WEATHER_LABEL: Record<Weather, string> = { clear: t('Clear'), cloudy: t('Cloudy'), rain: t('Rain'), snow: t('Snow') };
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

function section(title: string, ...kids: (string | Node)[]): HTMLElement {
  return h('section', { class: 'render-sec' }, h('h5', {}, title), ...kids);
}

function check(label: string, sim: string, on: boolean, change: (on: boolean) => void): HTMLElement {
  const box = h('input', { type: 'checkbox', 'data-sim': sim }) as HTMLInputElement;
  box.checked = on;
  box.onchange = () => change(box.checked);
  return h('label', { class: 'r' }, box, ' ', label);
}

/** The panel's element (`sun`: the Sun and time section, render-sun.ts; `season`: render-season.ts); rebuild it when the
 *  source changes (a new build of the draft). The rest sits in .render-states, which a season
 *  turns off. */
/** The boxes follow states something else changed (an automation try-out, render-automation.ts). */
export function syncBoxes(panel: HTMLElement, src: SimulatedStates): void {
  for (const box of panel.querySelectorAll<HTMLInputElement>('.render-states input[type=checkbox]')) {
    const entity = box.dataset.sim?.replace(/^[a-z]+:/, '');
    if (entity) box.checked = src.isOn(entity);
  }
  for (const slider of panel.querySelectorAll<HTMLInputElement>('.render-states input[type=range][data-sim^="cover:"]')) {
    const at = String(src.state(slider.dataset.sim!.slice('cover:'.length))?.attributes?.current_position ?? 100);
    slider.value = at;
    if (slider.nextElementSibling) slider.nextElementSibling.textContent = `${at} %`;
  }
}

export function simPanel(src: SimulatedStates, sun: HTMLElement, season: HTMLElement, automation: HTMLElement): HTMLElement {
  const s = src.settings, e = src.entities;
  const isOn = (id: string) => src.isOn(id);
  const root = h('fieldset', { class: 'render-states' });

  // weather
  const wx = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': t('Weather') });
  for (const w of WEATHERS) {
    const b = h('button', { type: 'button', role: 'radio', 'data-sim': `weather:${w}`, 'aria-checked': String(w === s.weather) }, WEATHER_LABEL[w]);
    b.onclick = () => {
      src.update({ weather: w });
      for (const x of wx.children) x.setAttribute('aria-checked', String(x === b));
    };
    wx.append(b);
  }
  const wind = h('input', { type: 'range', min: '0', max: '25', step: '1', 'data-sim': 'wind', 'aria-label': t('Wind speed') }) as HTMLInputElement;
  wind.value = String(s.wind);
  const windOut = h('span', { class: 'muted' }, `${s.wind} m/s`);
  wind.oninput = () => { src.update({ wind: Number(wind.value) }); windOut.textContent = `${wind.value} m/s`; };
  const bearing = h('select', { 'data-sim': 'bearing', 'aria-label': t('Wind from') }) as HTMLSelectElement;
  COMPASS.forEach((c, i) => bearing.add(new Option(t('from {direction}', { direction: t(c) }), String(i * 45), false, i * 45 === Math.round(s.bearing / 45) * 45 % 360)));
  bearing.onchange = () => src.update({ bearing: Number(bearing.value) });
  root.append(section(t('Weather'), wx, h('div', { class: 'row' }, h('span', {}, t('Wind')), wind, windOut, bearing)));

  // lamps
  if (e.lamps.length) {
    const boxes: HTMLInputElement[] = [];
    const all = (on: boolean) => { src.setAll(e.lamps, on); for (const b of boxes) b.checked = on; };
    const allOn = h('button', { type: 'button', 'data-sim': 'lamps-on' }, t('All on')), allOff = h('button', { type: 'button', 'data-sim': 'lamps-off' }, t('All off'));
    allOn.onclick = () => all(true);
    allOff.onclick = () => all(false);
    const list = h('div', { class: 'render-list' });
    for (const l of e.lamps) {
      const row = check(l.label, `lamp:${l.entity}`, isOn(l.entity), (on) => src.toggle(l.entity, on));
      row.title = l.entity;
      boxes.push(row.querySelector('input')!);
      list.append(row);
    }
    root.append(section(t('Lamps ({length})', { length: e.lamps.length }), h('div', { class: 'row' }, allOn, allOff), list, lightRow(src, () => boxes.forEach((b, i) => { b.checked = isOn(e.lamps[i]!.entity); }))));
  }

  // doors and windows
  if (e.openings.length) {
    const boxes: HTMLInputElement[] = [];
    const all = (on: boolean) => { src.setAll(e.openings, on); for (const b of boxes) b.checked = on; };
    const open = h('button', { type: 'button', 'data-sim': 'openings-open' }, t('Open all')), shut = h('button', { type: 'button', 'data-sim': 'openings-close' }, t('Close all'));
    open.onclick = () => all(true);
    shut.onclick = () => all(false);
    const list = h('div', { class: 'render-list' });
    for (const o of e.openings) {
      const row = check(t('{name} open|sensor', { name: o.label }), `opening:${o.entity}`, isOn(o.entity), (on) => src.toggle(o.entity, on));
      row.title = `${o.kind} · ${o.entity}`;
      boxes.push(row.querySelector('input')!);
      list.append(row);
    }
    root.append(section(t('Doors and windows'), h('div', { class: 'row' }, open, shut), list));
  } else root.append(section(t('Doors and windows'), h('p', { class: 'muted' }, t('No door or window has a sensor bound.'))));

  // window coverings (#479): closed ones keep the sun out
  if (e.covers.length) {
    const sliders: { entity: string; input: HTMLInputElement; out: HTMLElement }[] = [];
    const list = h('div', { class: 'render-list' });
    for (const c of e.covers) {
      const at = Number(src.state(c.entity)?.attributes?.current_position ?? 100);
      const input = h('input', { type: 'range', min: '0', max: '100', step: '5', 'data-sim': `cover:${c.entity}`, 'aria-label': t('{name}: how far open', { name: c.label }) }) as HTMLInputElement;
      input.value = String(at);
      const out = h('span', { class: 'muted' }, `${at} %`);
      input.oninput = () => { src.setCover(c.entity, Number(input.value)); out.textContent = `${input.value} %`; };
      sliders.push({ entity: c.entity, input, out });
      list.append(h('label', { class: 'r num', title: c.entity }, h('span', {}, c.label), input, out));
    }
    const all = (to: number) => { for (const s of sliders) { src.setCover(s.entity, to); s.input.value = String(to); s.out.textContent = `${to} %`; } };
    const open = h('button', { type: 'button', 'data-sim': 'covers-open' }, t('Open all')), shut = h('button', { type: 'button', 'data-sim': 'covers-close' }, t('Close all'));
    open.onclick = () => all(100);
    shut.onclick = () => all(0);
    root.append(section(t('Blinds and curtains'), h('div', { class: 'row' }, open, shut), list));
  }

  // TVs, speakers and machines (#836): the same things a tap in the picture switches
  if (e.devices.length) {
    const list = h('div', { class: 'render-list' });
    for (const d of e.devices) {
      const row = check(d.label, `device:${d.entity}`, src.isOn(d.entity), (on) => src.turn(d.entity, on));
      row.title = d.entity;
      list.append(row);
    }
    root.append(section(t('TVs and other devices'), list));
  }

  // what the cameras see (#969)
  if (e.sees.length) {
    const list = h('div', { class: 'render-list' });
    for (const c of e.sees) {
      const row = check(`${c.label}: ${c.text || t('Motion')}`, `sees:${c.entity}`, isOn(c.entity), (on) => src.toggle(c.entity, on));
      row.title = c.entity;
      list.append(row);
    }
    root.append(section(t('Cameras see'), list));
  }

  // rooms: occupancy and sensors
  const rooms = h('div', { class: 'render-list' });
  for (const m of e.motion) rooms.append(check(t('{name} occupied', { name: m.label }), `motion:${m.entity}`, isOn(m.entity), (on) => src.toggle(m.entity, on)));
  for (const temp of e.temperatures) {
    const n = h('input', { type: 'number', step: '0.5', min: '-30', max: '45', 'data-sim': `temp:${temp.entity}`, 'aria-label': t('{name} temperature', { name: temp.label }) }) as HTMLInputElement;
    n.value = src.state(temp.entity)?.state ?? '21';
    n.onchange = () => { const v = Number(n.value); if (Number.isFinite(v)) src.setNumber(temp.entity, v); };
    rooms.append(h('label', { class: 'r num', title: temp.entity }, h('span', {}, temp.label), n, h('span', { class: 'muted' }, '°C')));
  }
  for (const l of e.leaks) rooms.append(check(`${l.label}: water`, `leak:${l.entity}`, isOn(l.entity), (on) => src.toggle(l.entity, on)));
  if (rooms.children.length) root.append(section(t('Rooms and sensors'), rooms));
  const hint = h('p', { class: 'muted render-tap-hint' }, t('Click or tap a lamp, TV, blind or door in the picture to switch it. The house file is not changed.'));
  return h('div', { class: 'render-sim' }, hint, season, sun, automation, root);
}

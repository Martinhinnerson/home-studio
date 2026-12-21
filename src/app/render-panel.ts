// Render (#79): the Simulated panel. Sun and time of day, weather, wind, lamps, doors and windows,
// room occupancy and sensors, each driving the SimulatedStates source (render-sim.ts). Nothing here
// talks to Home Assistant. Every control carries data-sim="..." so tests can find it.

import { h } from './panel.ts';
import { WEATHERS, SUN, type SimulatedStates, type Weather } from './render-sim.ts';

const WEATHER_LABEL: Record<Weather, string> = { clear: 'Clear', cloudy: 'Cloudy', rain: 'Rain', snow: 'Snow' };
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

function section(title: string, ...kids: (string | Node)[]): HTMLElement {
  return h('section', { class: 'render-sec' }, h('h5', {}, title), ...kids);
}

function check(label: string, sim: string, on: boolean, change: (on: boolean) => void): HTMLElement {
  const box = h('input', { type: 'checkbox', 'data-sim': sim }) as HTMLInputElement;
  box.checked = on;
  box.onchange = () => change(box.checked);
  return h('label', { class: 'r' }, box, ' ', label);
}

/** The panel's element; rebuild it when the source changes (a new build of the draft). */
export function simPanel(src: SimulatedStates): HTMLElement {
  const s = src.settings, e = src.entities;
  const isOn = (id: string) => src.state(id)?.state === 'on';
  const root = h('div', { class: 'render-sim' });

  // sun and time of day
  const time = h('input', { type: 'range', min: '0', max: '1435', step: '5', 'data-sim': 'time', 'aria-label': 'Time of day' }) as HTMLInputElement;
  time.value = String(s.minutes);
  const date = h('input', { type: 'date', 'data-sim': 'date', 'aria-label': 'Date' }) as HTMLInputElement;
  date.value = s.date;
  const readout = h('span', { class: 'muted sun-readout' });
  const showSun = () => {
    const a = src.state(SUN)?.attributes ?? {};
    const el = Number(a.elevation), az = Number(a.azimuth);
    readout.textContent = `${hhmm(src.settings.minutes)} · sun ${el > 0 ? `${Math.round(el)}° up` : 'down'}, ${COMPASS[Math.round(az / 45) % 8]}`;
  };
  time.oninput = () => { src.update({ minutes: Number(time.value) }); showSun(); };
  date.onchange = () => { if (date.value) { src.update({ date: date.value }); showSun(); } };
  showSun();
  root.append(section('Sun and time', h('div', { class: 'row' }, date, readout), time));

  // weather
  const wx = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Weather' });
  for (const w of WEATHERS) {
    const b = h('button', { type: 'button', role: 'radio', 'data-sim': `weather:${w}`, 'aria-checked': String(w === s.weather) }, WEATHER_LABEL[w]);
    b.onclick = () => {
      src.update({ weather: w });
      for (const x of wx.children) x.setAttribute('aria-checked', String(x === b));
      showSun();
    };
    wx.append(b);
  }
  const wind = h('input', { type: 'range', min: '0', max: '25', step: '1', 'data-sim': 'wind', 'aria-label': 'Wind speed' }) as HTMLInputElement;
  wind.value = String(s.wind);
  const windOut = h('span', { class: 'muted' }, `${s.wind} m/s`);
  wind.oninput = () => { src.update({ wind: Number(wind.value) }); windOut.textContent = `${wind.value} m/s`; };
  const bearing = h('select', { 'data-sim': 'bearing', 'aria-label': 'Wind from' }) as HTMLSelectElement;
  COMPASS.forEach((c, i) => bearing.add(new Option(`from ${c}`, String(i * 45), false, i * 45 === Math.round(s.bearing / 45) * 45 % 360)));
  bearing.onchange = () => src.update({ bearing: Number(bearing.value) });
  root.append(section('Weather', wx, h('div', { class: 'row' }, h('span', {}, 'Wind'), wind, windOut, bearing)));

  // lamps
  if (e.lamps.length) {
    const boxes: HTMLInputElement[] = [];
    const all = (on: boolean) => { src.setAll(e.lamps, on); for (const b of boxes) b.checked = on; };
    const allOn = h('button', { type: 'button', 'data-sim': 'lamps-on' }, 'All on'), allOff = h('button', { type: 'button', 'data-sim': 'lamps-off' }, 'All off');
    allOn.onclick = () => all(true);
    allOff.onclick = () => all(false);
    const list = h('div', { class: 'render-list' });
    for (const l of e.lamps) {
      const row = check(l.label, `lamp:${l.entity}`, isOn(l.entity), (on) => src.toggle(l.entity, on));
      row.title = l.entity;
      boxes.push(row.querySelector('input')!);
      list.append(row);
    }
    root.append(section(`Lamps (${e.lamps.length})`, h('div', { class: 'row' }, allOn, allOff), list));
  }

  // doors and windows
  if (e.openings.length) {
    const boxes: HTMLInputElement[] = [];
    const all = (on: boolean) => { src.setAll(e.openings, on); for (const b of boxes) b.checked = on; };
    const open = h('button', { type: 'button', 'data-sim': 'openings-open' }, 'Open all'), shut = h('button', { type: 'button', 'data-sim': 'openings-close' }, 'Close all');
    open.onclick = () => all(true);
    shut.onclick = () => all(false);
    const list = h('div', { class: 'render-list' });
    for (const o of e.openings) {
      const row = check(`${o.label} open`, `opening:${o.entity}`, isOn(o.entity), (on) => src.toggle(o.entity, on));
      row.title = `${o.kind} · ${o.entity}`;
      boxes.push(row.querySelector('input')!);
      list.append(row);
    }
    root.append(section('Doors and windows', h('div', { class: 'row' }, open, shut), list));
  } else root.append(section('Doors and windows', h('p', { class: 'muted' }, 'No door or window has a sensor bound.')));

  // rooms: occupancy and sensors
  const rooms = h('div', { class: 'render-list' });
  for (const m of e.motion) rooms.append(check(`${m.label} occupied`, `motion:${m.entity}`, isOn(m.entity), (on) => src.toggle(m.entity, on)));
  for (const t of e.temperatures) {
    const n = h('input', { type: 'number', step: '0.5', min: '-30', max: '45', 'data-sim': `temp:${t.entity}`, 'aria-label': `${t.label} temperature` }) as HTMLInputElement;
    n.value = src.state(t.entity)?.state ?? '21';
    n.onchange = () => { const v = Number(n.value); if (Number.isFinite(v)) src.setNumber(t.entity, v); };
    rooms.append(h('label', { class: 'r num', title: t.entity }, h('span', {}, t.label), n, h('span', { class: 'muted' }, '°C')));
  }
  for (const l of e.leaks) rooms.append(check(`${l.label}: water`, `leak:${l.entity}`, isOn(l.entity), (on) => src.toggle(l.entity, on)));
  if (rooms.children.length) root.append(section('Rooms and sensors', rooms));
  return root;
}

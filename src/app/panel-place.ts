// "Place on map" in the House settings window (#406, #868): where the house is on the earth, which way is north and which
// point of the house the coordinates belong to. Every change is one `site.set` with `geo`, so one undo step.
// Coordinates go nowhere from here: they are not logged, put in addresses or quoted in errors.
import { fetchFeatures } from './hosted.ts';
import type { Editor } from './editor.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, numberField, readNumber, textField, type Field, type Refusal } from './controls.ts';
import { cancelPick, pickOnPlan } from './geo-pick.ts';
import { openPlaceMap } from './place-map.ts';
import { onHaEntities } from './ha-data.ts';
import { haAvailability } from './ha-availability.ts';
import { h } from './panel.ts';
import { bearing, geoProblem } from '../core/geo.ts';
import { surveyPlace } from './survey-place.ts';
import { startLineUp } from './align-map.ts';
import { followedRobots, startAlignRobot } from './align-robot-open.ts';
import { placeLinks, roadLines } from '../core/place-links.ts';
import { leaveHouseSettings } from './house-settings-ways.ts';
import { gardenRows } from './panel-garden-later.ts';
import { t } from './i18n.ts';

/** "59.32507, 18.07078" (also with ; or spaces) as [lat, lon]; null for anything else, "59,3" (a decimal comma) too. */
export function readPair(text: string): [number, number] | null {
  const s = text.trim().replace(/^\(|\)$/g, '').replace(/°/g, '').replace(/−/g, '-');
  const m = /^(-?\d+(?:\.\d+)?)(?:\s*;\s*|\s*,\s+|\s+)(-?\d+(?:\.\d+)?)$/.exec(s)
    ?? /^(-?\d+\.\d+),(-?\d+\.\d+)$/.exec(s)
    ?? /^(-?\d+,\d+)(?:\s*;\s*|\s+)(-?\d+,\d+)$/.exec(s);
  return m ? [Number(m[1]!.replace(',', '.')), Number(m[2]!.replace(',', '.'))] : null;
}

const WINDS = () => [t('north'), t('north-east'), t('east'), t('south-east'), t('south'), t('south-west'), t('west'), t('north-west')];
/** What the number means: the compass direction that is up on the plan. */
export const upFaces = (north: number): string => t('Up on the plan faces {direction}.', { direction: WINDS()[Math.round(bearing(north) / 45) % 8]! });

/** The plan (a square with its up arrow) and a needle towards true north, turned by -north. */
function compass(north: number): { el: SVGSVGElement; set(n: number): void } {
  const box = document.createElement('div');
  box.innerHTML = `<svg class="place-compass" viewBox="-48 -48 96 96" width="96" height="96" role="img">
<circle r="46" class="ring"/><rect x="-17" y="-17" width="34" height="34" rx="3" class="house"/>
<path d="M0 9 V-9 M-5 -4 L0 -10 L5 -4" class="up"/>
<g class="needle"><path d="M0 -37 L6 -22 H-6 Z" class="head"/><text y="-37.5" text-anchor="middle">N</text></g></svg>`;
  const el = box.firstElementChild as SVGSVGElement;
  const needle = el.querySelector<SVGGElement>('.needle')!, letter = needle.querySelector('text')!;
  const set = (n: number) => {
    needle.setAttribute('transform', `rotate(${-n})`);
    letter.setAttribute('transform', `rotate(${n} 0 -41)`);       // the letter stays upright
    el.setAttribute('aria-label', upFaces(n));
  };
  set(north);
  return { el, set };
}

/** The position as the file has it now (the built house follows a moment later), the old latitude/longitude too. */
export function fileGeo(site: Record<string, any>): { lat: number; lon: number; north: number; anchor: [number, number] } | null {
  const g = site.geo ?? { lat: site.latitude, lon: site.longitude };
  if (typeof g.lat !== 'number' || typeof g.lon !== 'number') return null;
  return { lat: g.lat, lon: g.lon, north: Number(g.north_deg) || 0, anchor: Array.isArray(g.anchor) ? [Number(g.anchor[0]), Number(g.anchor[1])] : [0, 0] };
}

interface Found { from: string; lat: number; lon: number; north?: number; anchor?: [number, number] }

/** Is Home Assistant set up on this server? Asked once, not at every redraw of the panel; again after new settings.
 *  The server's features come first, so a server without Home Assistant is never asked for it. */
let known: Promise<boolean> | null = null;
onHaEntities(() => { known = null; });
export const connected = () => known ??= fetchFeatures().then((r) => r.ok ? r.json() : null)
  .then(async (f) => f?.ha === true && (await haAvailability()).ok).catch(() => false);

export function placeSection(ed: Editor): HTMLElement {
  const site = ed.raw?.site && typeof ed.raw.site === 'object' ? ed.raw.site : {};
  const geo = fileGeo(site);
  const set = (change: Record<string, unknown> | null): Refusal | undefined =>
    editRefusal(ed, ed.edit((d) => { applyCommands(d, [{ op: 'site.set', geo: change } as EditCommand]); }));
  const root = h('fieldset', { class: 'place-map', 'data-place-map': '' }, h('legend', {}, t('Place on map')),
    h('div', { class: 'place-note' }, t('Where the house is on the earth. The sun, the shadows and the map use it.')),
    h('button', { type: 'button', class: 'primary place-open', 'data-place': 'map' }, t('Place on the map…')),
    h('div', { class: 'place-note' }, t('See the house over a map and click its building, or drag and turn it.')),
    h('button', { type: 'button', class: 'place-line-up', 'data-place': 'line-up' }, t('Line up with the map…')),
    h('div', { class: 'place-note' }, t('In the drawing itself: slide and turn the map until the roads meet.')));
  root.querySelector<HTMLButtonElement>('.place-open')!.onclick = () => openPlaceMap(ed);
  root.querySelector<HTMLButtonElement>('.place-line-up')!.onclick = () => { leaveHouseSettings(); startLineUp(ed); };
  if (followedRobots(ed).some((r) => r.track.source !== 'sensors')) {      // #953
    const b = h('button', { type: 'button', class: 'place-line-up', 'data-place': 'robot' }, t('Line up the robot\'s map…')) as HTMLButtonElement;
    b.onclick = () => { leaveHouseSettings(); startAlignRobot(ed); };
    root.append(b, h('div', { class: 'place-note' }, t('When the mower is shown beside where it really is. Only the robot\'s map moves.')));
  }
  const row = (label: string, id: string, ...nodes: Node[]) => h('div', { class: 'row' }, h('label', { for: id }, label), h('div', { class: 'vals' }, ...nodes));
  const note = (text: string) => h('div', { class: 'place-note' }, text);
  const button = (text: string, fn: () => void, attrs: Record<string, string> = {}) => {
    const b = h('button', { type: 'button', ...attrs }, text) as HTMLButtonElement;
    b.onclick = fn;
    return b;
  };
  const status = h('div', { class: 'place-note', role: 'status' });

  // --- latitude and longitude: either field also takes the pair -------------------------------------
  const inputs: Partial<Record<'lat' | 'lon', HTMLInputElement>> = {};
  const coordinate = (key: 'lat' | 'lon', label: string, name: string, placeholder: string) => {
    const range = key === 'lat' ? 85 : 180;
    const f: Field = numberFieldOrPair(key, {
      id: `hs-${name}`, name, label, placeholder, unit: '°', value: geo ? geo[key] : undefined,
      commit: (v) => {
        if (Array.isArray(v)) return set({ lat: v[0], lon: v[1] });
        if (v === null) return geo ? { message: t('Use “Remove position” to take the house off the map.'), revert: true } : void (status.textContent = '');
        if (geo) return set({ [key]: v });
        const other = readNumber(inputs[key === 'lat' ? 'lon' : 'lat']!.value, { unit: '°' });
        if (other.ok && other.value !== null) return set({ lat: key === 'lat' ? v : other.value, lon: key === 'lat' ? other.value : v });
        status.textContent = key === 'lat' ? t('Add the longitude too.') : t('Add the latitude too.');
      },
    }, range);
    inputs[key] = f.input;
    return row(label, f.input.id, ...f.nodes);
  };
  root.append(coordinate('lat', t('Latitude'), 'site-latitude', '°N'), coordinate('lon', t('Longitude'), 'site-longitude', '°E'),
    note(t('Paste “59.32507, 18.07078” into either field to fill both.')), status);

  // --- from Home Assistant or the survey: shown first, written when the person says so -----------------
  const found = h('div', { class: 'place-found', hidden: '', role: 'group', 'aria-label': t('Found position') });
  const offer = (f: Found) => {
    const use = button(t('Use this position'), () => {
      const refused = set({ lat: f.lat, lon: f.lon, ...(f.north !== undefined && { north_deg: f.north }), ...(f.anchor && { anchor: f.anchor }) });
      if (refused) status.textContent = typeof refused === 'string' ? refused : refused.message;
    }, { 'data-place': 'use' });
    const no = button(t('Cancel'), () => { found.hidden = true; });
    found.replaceChildren(h('p', {}, f.from), h('p', { class: 'place-value' }, `${f.lat}, ${f.lon}` + (f.north === undefined ? '' : ` · ${t('North')} ${f.north}°`)),
      h('div', { class: 'actions' }, use, no));
    found.hidden = false;
    use.focus();
  };
  const actions = h('div', { class: 'actions' });
  const ha = button(t('Use Home Assistant\'s location'), async () => {
    status.textContent = '';
    ha.disabled = true;
    try {
      const r = await fetch('/api/ha/location', { cache: 'no-store' });
      const d: any = await r.json();
      if (!r.ok || geoProblem(d.latitude, d.longitude)) status.textContent = t('Home Assistant gave no location: {why}', { why: String(d.error ?? '') });
      else offer({ from: t('Home Assistant says:'), lat: d.latitude, lon: d.longitude });
    } catch { status.textContent = t('Could not reach the dev server.'); }
    ha.disabled = false;
  }, { 'data-place': 'ha', hidden: '' });
  actions.append(ha);
  void connected().then((ok) => { ha.hidden = !ok; });
  const registration = ed.house?.site.registration;
  if (registration) actions.append(button(t('From the survey'), () => {
    try {
      const found = surveyPlace(registration, geo?.anchor ?? [0, 0]);
      if (!found) { status.textContent = t('The survey coordinates are not SWEREF 99 TM. Use “home-studio geo from-registration” with --crs.'); return; }
      const g = found.geo;
      offer({ from: t('From the survey ({system}):', { system: found.system }), lat: g.lat, lon: g.lon, north: g.north, anchor: g.anchor });
    } catch { status.textContent = t('The survey could not be read.'); }
  }, { 'data-place': 'survey' }));
  if (site.geo !== undefined || site.latitude !== undefined || site.longitude !== undefined) {
    actions.append(button(t('Remove position'), () => { cancelPick(); set(null); }, { 'data-place': 'remove' }));
  }
  root.append(actions, found);

  // --- north ----------------------------------------------------------------------------------------
  const rose = compass(geo?.north ?? 0);
  const faces = h('div', { class: 'place-faces' }, upFaces(geo?.north ?? 0));
  const north = numberField({
    id: 'hs-geo-north', name: 'geo-north', label: t('North'), unit: '°', value: site.geo?.north_deg ?? (geo ? 0 : undefined), placeholder: '0',
    commit: (v) => set({ north_deg: v }),
  });
  north.input.addEventListener('input', () => {
    const r = readNumber(north.input.value, { unit: '°' });
    if (!r.ok) return;
    rose.set(r.value ?? 0);
    faces.textContent = upFaces(r.value ?? 0);
  });
  root.append(row(t('North'), north.input.id, ...north.nodes),
    h('div', { class: 'place-north' }, rose.el, h('div', {}, faces,
      note(t('The number is the compass direction that is up on the plan: 0 north, 90 east, 180 south, 270 west.')))));

  // --- the point the coordinates belong to ------------------------------------------------------------
  const anchor = geo?.anchor ?? [0, 0];
  const axis = (i: 0 | 1, label: string) => {
    const f = numberField({
      id: `hs-geo-anchor-${i ? 'y' : 'x'}`, label, unit: 'm', value: geo ? anchor[i] : undefined, placeholder: '0',
      commit: (v) => { const next = [anchor[0], anchor[1]]; next[i] = v ?? 0; return set({ anchor: next }); },
    });
    return row(label, f.input.id, ...f.nodes);
  };
  const pick = button(t('Pick on the plan'), () => pickOnPlan(ed, (p) => { set({ anchor: p }); }), { 'data-place': 'pick' });
  const reset = button(t('Reset to the origin'), () => { set({ anchor: null }); }, { 'data-place': 'reset' });
  root.append(h('h5', {}, t('Point on the house')), note(t('The latitude and longitude belong to this point, such as a corner of the house.')),
    axis(0, t('Point x')), axis(1, t('Point y')), h('div', { class: 'actions' }, pick, reset));
  if (!geo) {
    for (const el of [north.input, pick, reset, ...root.querySelectorAll<HTMLInputElement>('input[id^=hs-geo-anchor]')]) (el as HTMLInputElement).disabled = true;
    root.append(note(t('Give latitude and longitude first.')));
  }
  root.append(gardenRows((m) => [m.climateSection(ed)]), lookSection(geo, site));
  return root;
}

/** "Look at the real place" (#695): links that open the spot in other maps in a new tab. Nothing is fetched here. */
function lookSection(geo: ReturnType<typeof fileGeo>, site: Record<string, any>): HTMLElement {
  const root = h('details', { class: 'place-look', 'data-place-look': '' }, h('summary', {}, t('Look at the real place')));
  const links = placeLinks(geo, roadLines(site));
  if (!links.length) {
    root.append(h('div', { class: 'place-note' }, t('Give latitude and longitude above to open this spot in Google Maps, Street View, Mapillary and OpenStreetMap.')));
    return root;
  }
  const names: Record<string, string> = { 'google-maps': t('Google Maps (satellite)'), 'street-view': t('Google Street View'), mapillary: t('Mapillary (open street photos)'), osm: t('OpenStreetMap') };
  root.append(h('div', { class: 'actions' }, ...links.map((l) => h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer', 'data-place-link': l.id }, names[l.id]!))),
    h('div', { class: 'place-note' }, t('Google’s imagery may be looked at, not traced or copied into the house: their terms do not allow it.')));
  return root;
}

/** A coordinate field that also takes a pasted or typed pair, which fills both. */
function numberFieldOrPair(key: 'lat' | 'lon', o: { id: string; name: string; label: string; placeholder: string; unit: string; value: number | undefined; commit: (v: number | [number, number] | null) => Refusal | void }, range: number): Field {
  const f = textField<number | [number, number] | null>({
    ...o, inputMode: 'text',
    parse: (text) => {
      const pair = readPair(text);
      if (pair) return geoProblem(pair[0], pair[1]) ? { ok: false, message: t('Latitude runs from -85 to 85, longitude from -180 to 180') } : { ok: true, value: pair };
      return readNumber(text, { unit: '°', min: -range, max: range });
    },
  });
  f.input.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text') ?? '';
    if (!readPair(text)) return;
    e.preventDefault();
    f.input.value = text.trim();
    f.input.dispatchEvent(new Event('change'));
  });
  return f;
}

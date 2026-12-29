// House settings ▸ Place on map: the neighbouring buildings (#794). Fetched from OpenStreetMap after a yes, saved beside the
// house as `geo fetch-context` saves them, and named by `site.context` (one `site.set`, one undo step). Nothing is
// sent before the yes, and no coordinate is logged or put in a message.
import { lenText } from '../core/display-units.ts';
import { changedByHand, mergeFetched, reachOf, stamped, type Collection } from '../core/neighbour-merge.ts';
import { contextFile } from '../io/project-deps.ts';
import { askOffer } from './ask-dialog.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal } from './controls.ts';
import { lockedWords } from './design-session.ts';
import type { Editor } from './editor.ts';
import type { Source } from './files.ts';
import { keep } from './house-files.ts';
import { t, tn } from './i18n.ts';
import { serverHandle } from './server-house.ts';
import { contextName, fileBytes, neighbourCount, neighbourFileChanged, neighbourFileVersion, originOf } from './neighbour-file.ts';
import { h } from './panel.ts';
import { fileGeo } from './panel-place.ts';
import { fetchBuildings, MOST_RADIUS, OVERPASS_HOST, RADIUS } from './place-map-data.ts';
import { agreeTo, setNeighboursShown, surroundChoice } from './render-map.ts';

const busy = new WeakSet<Editor>();
/** Why the last try did nothing, kept while the panel is drawn again. */
const failed = new WeakMap<Source, string>();

const contextOf = (ed: Editor) => contextFile(ed.raw);

export function neighbourRows(ed: Editor): HTMLElement {
  const source = ed.source, has = contextOf(ed), placed = !!fileGeo(ed.raw?.site ?? {});
  const count = h('div', { class: 'place-note', 'data-neighbours-count': '' });
  const fetchIt = h('button', { type: 'button', 'data-neighbours': 'fetch' }, has ? t('Fetch again…') : t('Fetch neighbouring houses…')) as HTMLButtonElement;
  const status = h('div', { class: 'place-note', role: 'status', 'data-neighbours-status': '' }, (source && failed.get(source)) ?? '');
  fetchIt.disabled = !placed || busy.has(ed);
  if (busy.has(ed)) fetchIt.textContent = t('Getting building outlines…');
  fetchIt.onclick = () => void fetchNeighbours(ed, status);
  const actions = h('div', { class: 'actions' }, fetchIt);
  if (has) {
    const remove = h('button', { type: 'button', 'data-neighbours': 'remove' }, t('Remove')) as HTMLButtonElement;
    remove.onclick = () => {
      const refused = editRefusal(ed, ed.edit((d) => { applyCommands(d, [{ op: 'site.set', context: null } as EditCommand]); }));
      if (refused) status.textContent = typeof refused === 'string' ? refused : refused.message;
      else ed.toast(t('The house no longer shows neighbouring buildings. The file stays; Undo brings them back.'));
    };
    actions.append(remove);
    void describe(ed, has.path, count);
  }
  const why = !placed ? t('Place the house on the map first: the buildings near that place are fetched.')
    : has ? '' : t('The buildings round the house, from OpenStreetMap, shown by Show ▸ Neighbouring buildings.');
  return h('div', { class: 'place-neighbours', 'data-neighbour-rows': '' }, count, actions, h('div', { class: 'place-note' }, why), status);
}

/** The file last read for the panel, which is drawn again after every edit: read once per name and writing. */
const read = new WeakMap<Source, { key: string; file: Promise<any> }>();
export function contents(source: Source, path: string): Promise<any> {
  const key = `${neighbourFileVersion()} ${path}`;
  let last = read.get(source);
  if (last?.key !== key) {
    read.set(source, last = { key, file: source.readFile(path).then((b) => JSON.parse(new TextDecoder().decode(b))) });
    last.file.catch(() => read.delete(source));
  }
  return last.file;
}

/** How many there are and from where, once the file has been read. */
async function describe(ed: Editor, path: string, into: HTMLElement): Promise<void> {
  try {
    const file = await contents(ed.source!, path);
    const geo = fileGeo(ed.raw?.site ?? {});
    const n = geo ? neighbourCount(file, geo, ed.house?.site.plot, 2000) : (file.features as unknown[]).length;
    const origin = originOf(file), from = origin === 'osm' ? 'OpenStreetMap' : origin === 'lm' ? (String(file.attribution ?? '').includes('OpenStreetMap') ? t('Lantmäteriet and OpenStreetMap') : 'Lantmäteriet') : path;
    into.textContent = tn(n, '{n} neighbouring building, from {from}.', '{n} neighbouring buildings, from {from}.', { from });
  } catch { into.textContent = t('The neighbouring buildings kept with the house could not be read.'); }
}

function failureWords(e: unknown): string {
  const { name, message } = e as Error;
  if (/^\d+$/.test(message)) return t('{host} refused the request ({status}). Try again in a moment. Nothing was changed.', { host: OVERPASS_HOST, status: message });
  if (name === 'TimeoutError') return t('{host} did not answer in time. Try again in a moment. Nothing was changed.', { host: OVERPASS_HOST });
  return t('Could not get an answer from {host}. Check that you are online and try again. Nothing was changed.', { host: OVERPASS_HOST });
}

/** How far to ask: as far as the house's surroundings are shown (#894), and never less than what is there already. */
const radiusFor = (old: Collection | null, geo: Parameters<typeof reachOf>[1]): number =>
  Math.min(MOST_RADIUS, Math.max(RADIUS, surroundChoice().distance ?? 0, old ? Math.ceil(reachOf(old, geo)) : 0));

/** Ask, fetch and save; `status`: where a refusal is written besides the message. Resolves true when there is a new file. */
export async function fetchNeighbours(ed: Editor, status?: HTMLElement): Promise<boolean> {
  const source = ed.source, doc = ed.doc, geo = fileGeo(ed.raw?.site ?? {});
  if (!source || !doc || !geo || busy.has(ed) || ed.lookOnly()) return false;
  if (ed.designs) { ed.toast(lockedWords(ed.designs.buildings), { label: t('Back to present'), run: () => ed.leaveDesigns() }); return false; }
  const say = (words: string) => { failed.set(source, words); if (status) status.textContent = words; ed.toast(words); return false; };
  failed.delete(source);
  if (status) status.textContent = '';
  if (!source.writeFile || serverHandle(source)) return say(t('This house has no folder to save the neighbouring buildings in. Open the house’s folder (Open house folder, in Chrome or Edge) and fetch there. Nothing was sent.'));
  const has = contextOf(ed);
  if (has && !has.safe) return say(t('The house names a neighbours’ file outside its folder, which is not written to. Nothing was sent.'));
  const path = has?.path ?? contextName(source.name);
  const text0 = await source.readFile(path).then((b) => new TextDecoder().decode(b), () => null);
  let old: Collection | null = null;
  try { const f = text0 === null ? null : JSON.parse(text0); if (f?.type === 'FeatureCollection' && Array.isArray(f.features)) old = f; } catch { /* not JSON: said below */ }
  const away = radiusFor(old, geo), radius = lenText(away, 0);
  const text = [t('{host} (OpenStreetMap) gets the latitude and longitude of the house’s place on the map and a radius of {radius}, and sees your IP address.', { host: OVERPASS_HOST, radius })];
  if (text0 === null) text.push(t('The building outlines it answers with are saved with the house, in {file}.', { file: path }));
  else if (!old) text.push(t('The building outlines it answers with are saved with the house and replace {file}. Undo does not bring the old file back.', { file: path }), t('That file could not be read.'));
  else {
    text.push(t('The building outlines it answers with are put into {file}. Undo does not take them out again.', { file: path }));
    if (changedByHand(old) !== null) text.push(t('Buildings changed, added or taken out in that file stay as they are.'));
    else if (originOf(old) === 'lm') text.push(t('That file is from Lantmäteriet: all of it is kept, and only buildings further from the house than {reach} are added.', { reach: lenText(reachOf(old, geo), 0) }));
    else text.push(t('That file does not say what was changed in it by hand: all of it is kept, and only buildings further from the house than {reach} are added.', { reach: lenText(reachOf(old, geo), 0) }));
  }
  if (!await askOffer(t('Fetch neighbouring houses?'), text, t('Fetch'))) return false;
  const same = () => ed.source === source && ed.doc === doc && !ed.designs && ed.alternative === null;
  if (!same()) return false;
  agreeTo(OVERPASS_HOST);
  busy.add(ed);
  const buttons = () => document.querySelectorAll<HTMLButtonElement>('[data-neighbours=fetch]');
  for (const b of buttons()) { b.disabled = true; b.textContent = t('Getting building outlines…'); }
  try {
    let got;
    try { got = await fetchBuildings(geo.lat, geo.lon, true, away); } catch (e) { if (same()) say(failureWords(e)); return false; }
    if (!same()) return false;
    if (!neighbourCount(got.file, geo, ed.house?.site.plot, away * 2)) return say(t('OpenStreetMap has no neighbouring buildings within {radius}. Nothing was changed.', { radius }));
    const file = old ? mergeFetched(old, got.file, away, geo) : stamped(got.file as Collection, away);
    const n = neighbourCount(file, geo, ed.house?.site.plot, away * 2);
    const stored = await keep(source, path, fileBytes(file), 'neighbours.geojson');
    neighbourFileChanged();
    if (!same()) return false;
    if (!has) {
      const refused = editRefusal(ed, ed.edit((d) => { applyCommands(d, [{ op: 'site.set', context: path } as EditCommand]); }));
      if (refused) return say(typeof refused === 'string' ? refused : refused.message);
    }
    setNeighboursShown(true);
    // the same file name leaves the panel as it was: count it again
    if (has) for (const el of document.querySelectorAll<HTMLElement>('[data-neighbours-count]')) void describe(ed, path, el);
    const words = [tn(n, '{n} neighbouring building found and saved with the house.', '{n} neighbouring buildings found and saved with the house.'),
      ...(stored.written ? [] : [t('It could not be written beside the house: a project archive takes it along.')])].join(' ');
    const { vp } = ed, seen = vp.mode === 'plan' ? vp.site : vp.site || vp.roof || vp.showContext;
    ed.toast(words, seen ? undefined : { label: t('Show the whole plot'), run: () => document.querySelector<HTMLButtonElement>('#floors button[data-site]')?.click() });
    return true;
  } finally {
    busy.delete(ed);
    // the panel may have been drawn again meanwhile: the button that is there now
    for (const b of buttons()) {
      b.disabled = false;
      b.textContent = contextOf(ed) ? t('Fetch again…') : t('Fetch neighbouring houses…');
    }
  }
}

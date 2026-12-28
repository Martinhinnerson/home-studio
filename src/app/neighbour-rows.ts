// House ▸ Place on map: the neighbouring buildings (#794). Fetched from OpenStreetMap after a yes, saved beside the
// house as `geo fetch-context` saves them, and named by `site.context` (one `site.set`, one undo step). Nothing is
// sent before the yes, and no coordinate is logged or put in a message.
import { lenText } from '../core/display-units.ts';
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
import { asFetched, contextName, fileBytes, neighbourCount, neighbourFileChanged, neighbourFileVersion, originOf } from './neighbour-file.ts';
import { h } from './panel.ts';
import { fileGeo } from './panel-place.ts';
import { fetchBuildings, OVERPASS_HOST, RADIUS } from './place-map-data.ts';
import { agreeTo, setNeighboursShown } from './render-map.ts';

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
  fetchIt.onclick = () => void fetchNeighbours(ed, fetchIt, status);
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
function contents(source: Source, path: string): Promise<any> {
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
    const n = geo ? neighbourCount(file, geo, ed.house?.site.plot) : (file.features as unknown[]).length;
    const origin = originOf(file), from = origin === 'osm' ? 'OpenStreetMap' : origin === 'lm' ? 'Lantmäteriet' : path;
    into.textContent = tn(n, '{n} neighbouring building, from {from}.', '{n} neighbouring buildings, from {from}.', { from });
  } catch { into.textContent = t('The neighbouring buildings kept with the house could not be read.'); }
}

function failureWords(e: unknown): string {
  const { name, message } = e as Error;
  if (/^\d+$/.test(message)) return t('{host} refused the request ({status}). Try again in a moment. Nothing was changed.', { host: OVERPASS_HOST, status: message });
  if (name === 'TimeoutError') return t('{host} did not answer in time. Try again in a moment. Nothing was changed.', { host: OVERPASS_HOST });
  return t('Could not get an answer from {host}. Check that you are online and try again. Nothing was changed.', { host: OVERPASS_HOST });
}

async function fetchNeighbours(ed: Editor, button: HTMLButtonElement, status: HTMLElement): Promise<void> {
  const source = ed.source, doc = ed.doc, geo = fileGeo(ed.raw?.site ?? {});
  if (!source || !doc || !geo || busy.has(ed) || ed.lookOnly()) return;
  if (ed.designs) return ed.toast(lockedWords(ed.designs.buildings), { label: t('Back to present'), run: () => ed.leaveDesigns() });
  const say = (words: string) => { failed.set(source, words); status.textContent = words; ed.toast(words); };
  failed.delete(source);
  status.textContent = '';
  if (!source.writeFile || serverHandle(source)) return say(t('This house has no folder to save the neighbouring buildings in. Open the house’s folder (Open house folder, in Chrome or Edge) and fetch there. Nothing was sent.'));
  const has = contextOf(ed);
  if (has && !has.safe) return say(t('The house names a neighbours’ file outside its folder, which is not written to. Nothing was sent.'));
  const path = has?.path ?? contextName(source.name);
  const old = await source.readFile(path).then((b) => new TextDecoder().decode(b), () => null);
  const radius = lenText(RADIUS, 0);
  const text = [
    t('{host} (OpenStreetMap) gets the latitude and longitude of the house’s place on the map and a radius of {radius}, and sees your IP address.', { host: OVERPASS_HOST, radius }),
    old === null ? t('The building outlines it answers with are saved with the house, in {file}.', { file: path })
      : t('The building outlines it answers with are saved with the house and replace {file}. Undo does not bring the old file back.', { file: path }),
  ];
  if (old !== null && !asFetched(old)) {
    let lm = false;
    try { lm = originOf(JSON.parse(old)) === 'lm'; } catch { /* not JSON */ }
    text.push(lm ? t('That file is from Lantmäteriet. Its outlines are lost.')
      : t('That file was not left as it is by fetching here: it may have been made or changed by hand. That work is lost.'));
  }
  if (!await askOffer(t('Fetch neighbouring houses?'), text, t('Fetch'))) return;
  const same = () => ed.source === source && ed.doc === doc && !ed.designs && ed.alternative === null;
  if (!same()) return;
  agreeTo(OVERPASS_HOST);
  busy.add(ed);
  button.disabled = true;
  button.textContent = t('Getting building outlines…');
  try {
    let got;
    try { got = await fetchBuildings(geo.lat, geo.lon, true); } catch (e) { if (same()) say(failureWords(e)); return; }
    if (!same()) return;
    const n = neighbourCount(got.file, geo, ed.house?.site.plot);
    if (!n) return say(t('OpenStreetMap has no neighbouring buildings within {radius}. Nothing was changed.', { radius }));
    const stored = await keep(source, path, fileBytes(got.file), 'neighbours.geojson');
    neighbourFileChanged();
    if (!same()) return;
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
  } finally {
    busy.delete(ed);
    // the panel may have been drawn again meanwhile: the button that is there now
    for (const b of [button, ...document.querySelectorAll<HTMLButtonElement>('[data-neighbours=fetch]')]) {
      b.disabled = false;
      b.textContent = contextOf(ed) ? t('Fetch again…') : t('Fetch neighbouring houses…');
    }
  }
}

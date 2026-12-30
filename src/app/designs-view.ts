// Building designs shown in the editor (#688): which are shown, the line over the drawing that says so, keeping what is
// changed in them in their files, and going back to the present before anything that sends the house somewhere. What a
// design may hold and what is refused is design-session.ts; the list of designs is designs-panel.ts.
import type { Editor } from './editor.ts';
import { alternativesOf, type AltEntry, type Alternatives } from './alternatives-store.ts';
import { altTitle } from './alternatives-logic.ts';
import { DesignSession } from './design-session.ts';
import { readShown, shownKey } from './designs-logic.ts';
import { siteBuildings } from './site-building.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';

export interface DesignsHost {
  /** a design is about to be shown: put to rest what is half done */
  ready(): void;
  redraw(): void;
  /** show the House tab, with this building's designs in view */
  open(building: string): void;
}
let host: DesignsHost | null = null;
export const designsHost = (): DesignsHost | null => host;

interface Cache { session: number; source: unknown; list: Alternatives | null; reading: Promise<Alternatives | null> | null; error: string }
let cache: Cache | null = null;
const cacheOf = (ed: Editor): Cache => (cache?.session === ed.session && cache.source === ed.source ? cache : (cache = { session: ed.session, source: ed.source, list: null, reading: null, error: '' }));

/** The designs as last read; reads them the first time and draws the panel again. */
export function designList(ed: Editor): { list: Alternatives | null; error: string } {
  const c = cacheOf(ed);
  if (!c.list && !c.reading && !c.error) void readDesigns(ed);
  return c;
}

/** Writes of changed designs, one after the other. */
let writing: Promise<void> = Promise.resolve();
let pending = 0;
/** what each design's file holds, by file name, as far as this editor knows */
const raws = new Map<string, string>();
/** Told each time the files were read, so the list of all alternatives (alternatives-panel.ts) holds the same (#855). */
export const listRead = new Set<(ed: Editor, list: Alternatives) => void>();

export function readDesigns(ed: Editor): Promise<Alternatives | null> {
  const c = cacheOf(ed), source = ed.source;
  if (!source) return Promise.resolve(null);
  return (c.reading ??= writing.then(() => alternativesOf(source)).then((list) => {
    for (const e of list.entries) raws.set(e.file, e.raw);
    c.list = list;
    c.error = '';
    for (const tell of listRead) tell(ed, list);
    return list;
  }, (e) => { c.error = (e as Error).message; return null; }).finally(() => { c.reading = null; host?.redraw(); }));
}

/** A design an edit changed, to its file. When that cannot be done, the editor goes back to the present and says so. */
function keep(ed: Editor, d: AltEntry): void {
  const c = cacheOf(ed), write = c.list?.write;
  pending++;
  writing = writing.then(async () => {
    try {
      if (!write) throw new Error(c.list?.why ?? '');
      const next = await write.put({ ...d, raw: raws.get(d.file) ?? d.raw }, d.alt);
      raws.set(d.file, next.raw);
      const i = c.list!.entries.findIndex((e) => e.file === d.file);
      if (i >= 0) c.list!.entries[i] = next;
    } catch (e) {
      console.error('The design was not kept:', e);
      c.list = null;
      ed.leaveDesigns();
      ed.toast(t('The last change could not be kept in “{name}”: {n}', { name: altTitle(d.alt), n: (e as Error).message }));
    } finally { pending--; }
  });
}
/** Resolves when every changed design is in its file. */
export const designsKept = (): Promise<void> => writing;

/** The files of the designs shown, by building. */
export const shownFiles = (ed: Editor): Record<string, string> => Object.fromEntries([...(ed.designs?.shown ?? [])].map(([b, d]) => [b, d.file]));

function apply(ed: Editor, entries: AltEntry[]): boolean {
  if (!entries.length) { ed.leaveDesigns(); return true; }
  const writable = !!cacheOf(ed).list?.write, why = cacheOf(ed).list?.why ?? '';
  host?.ready();
  const session = ed.showDesigns((house) => new DesignSession(house, entries, (d) => keep(ed, d), writable ? '' : why));
  const left = session?.left ?? [];
  if (left.length) ed.toast(t('Cannot be shown, the house has changed in the same places: {names}', { names: left.map((d) => altTitle(d.alt)).join(', ') }));
  return !left.length;
}

/** Show this design of a building (null: the present), with the other buildings' shown designs as they are. */
export async function showDesign(ed: Editor, building: string, file: string | null): Promise<boolean> {
  if (!ed.doc || !ed.source) return false;
  const session = ed.session;
  const list = await readDesigns(ed);
  if (!list || ed.session !== session) return false;
  const want = shownFiles(ed);
  if (file === null) delete want[building]; else want[building] = file;
  return showFiles(ed, list, want);
}
function showFiles(ed: Editor, list: Alternatives, want: Record<string, string>): boolean {
  const entries = Object.entries(want).flatMap(([b, file]) => list.entries.filter((e) => e.file === file && e.alt.building === b));
  return apply(ed, entries);
}

export const designNames = (ed: Editor): string => [...(ed.designs?.shown ?? [])].map(([b, d]) => `${b}: ${altTitle(d.alt)}`).join(', ');

/** The line over the drawing while designs are shown, with the way back. */
function banner(ed: Editor, place: HTMLElement): void {
  let el: HTMLElement | null = null, said = '';
  const sync = () => {
    const now = designNames(ed);
    if (now === said) return;
    said = now;
    el?.remove();
    el = null;
    if (!now) return;
    const back = h('button', { type: 'button', 'data-act': 'present', class: 'primary' }, t('Back to present'));
    back.onclick = () => ed.leaveDesigns();
    el = h('div', { id: 'design-shown', role: 'region', 'aria-labelledby': 'design-shown-title' },
      h('div', {}, h('strong', { id: 'design-shown-title', role: 'status' }, t('Designs shown: {list}', { list: now })),
        h('p', {}, t('What you change goes into the design. Saving, drawings and publishing use the present house.'))),
      back);
    place.prepend(el);
  };
  ed.on((what) => { if (what === 'status' || what === 'doc') sync(); });
}

/** What uses the house itself is done with the present on screen. Save and Save as take it without leaving; Export for
 *  other programs takes what is shown, and says so (#716). */
const USES_HOUSE = '#file-menu button:not(#menu-save):not(#save-as):not(#export-model):not(#menu-history), #menu-alternatives, #menu-styles, #menu-renovation, #menu-measure, #menu-walk, #menu-wishes, #menu-assets, #undo-list :is(.hl-saving, .hl-versions) button, .ha-publish, .ha-versions, #export-drawing, #new-house';

export function mountDesigns(ed: Editor, place: HTMLElement, h_: DesignsHost): void {
  host = h_;
  banner(ed, place);
  siteBuildings(ed).openDesigns = (name) => host?.open(name);
  document.addEventListener('click', (e) => {
    if (!ed.designs || !(e.target as Element | null)?.closest?.(USES_HOUSE)) return;
    ed.leaveDesigns();
    ed.toast(t('Back to the present: this uses the house as it is.'));
  }, true);
  addEventListener('beforeunload', (e) => { if (pending) e.preventDefault(); });
  // which designs are shown is view state, kept in this browser for the house; never in the house file
  let seen = -1;
  ed.on((what) => {
    if ((what !== 'doc' && what !== 'status') || !ed.source || !ed.doc) return;
    const key = shownKey(ed.source);
    if (ed.session !== seen) {
      seen = ed.session;
      let want: Record<string, string> = {};
      try { want = readShown(localStorage.getItem(key)); } catch { /* private window: nothing is remembered */ }
      if (!Object.keys(want).length) return;
      const session = ed.session;
      void readDesigns(ed).then((list) => { if (list && ed.session === session && !ed.designs) showFiles(ed, list, want); });
      restoring = session;
      return;
    }
    if (restoring === ed.session && !ed.designs && what === 'doc' && cacheOf(ed).reading) return;
    if (restoring === ed.session) restoring = -1;
    try {
      const now = shownFiles(ed);
      if (Object.keys(now).length) localStorage.setItem(key, JSON.stringify(now)); else localStorage.removeItem(key);
    } catch { /* not remembered */ }
  });
  // an agent or the command line may have made one meanwhile
  addEventListener('focus', () => { if (ed.doc && !pending && document.querySelector('#properties details.designs[open]')) void readDesigns(ed); });
}
/** the session whose remembered designs are still being read */
let restoring = -1;

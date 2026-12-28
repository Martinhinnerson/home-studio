// Loading the page again keeps the house open (#821). The tab remembers ids (tab-note.ts); here the house behind them is
// followed while one works, and opened again after a reload: from its folder or file where the browser still allows it,
// without a question (that needs a click: then it opens as "Not connected", home-ui.ts), else from its draft. A house
// that lives nowhere yet has a copy with its pictures in the browser for this. Not in Home Assistant, whose panel opens
// the draft kept there.
import { filesId } from './archive-origin.ts';
import { baseHash } from './draft-match.ts';
import type { Editor } from './editor.ts';
import { autosave, type Autosave, type HomeAt, type Source } from './files.ts';
import { allowed, openAt, placeOf, type Opened } from './home-find.ts';
import { inHomeAssistant } from './hosted.ts';
import { filesOf, openKept, readerOf } from './kept.ts';
import { listRecent } from './recent.ts';
import { servedName } from './server-house.ts';
import { addressFor, cameBack, dropNote, newId, readNote, TRIES, writeNote, type TabNote } from './tab-note.ts';

export type Place = Pick<TabNote, 'view' | 'level' | 'whole' | 'alt'>;
export interface TabHost {
  /** Open a house in the state it was left in: `dirty` when the text was never saved, `lost` ones are in the source. */
  open(r: Opened, dirty: boolean): boolean;
  /** Restore a draft without asking the browser for anything. `own`: go on writing that draft, else a new one. */
  restore(a: Autosave, own: boolean, into?: Source): Promise<boolean>;
  example(name: string): Promise<Opened>;
  /** Where in the house one is, and going there again. */
  place(): Place;
  goTo(place: Place): void;
  failed(name: string, e: unknown): void;
  /** It failed to open too often: the start page, and why. */
  gaveUp(): void;
}

const homeless = (s: Source) => !s.handle && !s.kept && !s.lost && !servedName(s) && s.home?.kind !== 'server';
const copyId = (draft: string) => `tab-${draft}`;
const OLD = 14 * 24 * 3600_000;

export function mountTabHouse(ed: Editor, host: TabHost) {
  const off = inHomeAssistant();
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  const back = !off && cameBack(nav?.type, (document as any).wasDiscarded) ? readNote(sessionStorage) : null;
  let note: TabNote = back ?? { tab: newId() }, session = -1, copied = -1, failed = false, leaving = false;
  if (!off && !back) dropNote(sessionStorage);

  /** False in a copy of a tab that is still open: the other one goes on writing its draft. */
  const mine = (async () => {
    if (off || !navigator.locks) return true;
    const hold = (id: string) => new Promise<boolean>((got) => {
      navigator.locks.request(`home-studio:${id}`, { ifAvailable: true }, (lock) => { got(!!lock); return lock ? new Promise(() => {}) : undefined; }).catch(() => got(true));
    });
    if (await hold(note.tab)) return true;
    note.tab = newId();
    await hold(note.tab);
    return false;
  })();

  const write = () => { if (!off && !leaving && ed.doc) writeNote(sessionStorage, note); };

  /** With every change of the editor: which house it is now. */
  function follow(): void {
    const { source } = ed;
    if (off || leaving || !ed.doc || !source) return;
    let old: string | undefined;      // the house that was open before
    if (session !== ed.session) {
      session = ed.session;
      old = note.draft;
      note = { tab: note.tab, ...(note.tries ? { tries: note.tries } : {}) };
      if (old === ed.drafts.currentId) old = undefined;
    }
    if (note.draft !== ed.drafts.currentId || note.kept !== source.kept?.id) {
      note.draft = ed.drafts.currentId;
      note.kept = source.kept?.id;
      write();
    }
    const to = addressFor(location.search, servedName(source) || source.lost?.served?.house || '');
    if (to !== null) history.replaceState(history.state, '', `${location.pathname}${to}${location.hash}`);
    let made: Promise<void> | undefined;
    if (homeless(source)) {
      if (copied !== session) { copied = session; made = copy(source); }
    } else if (copied === session) {
      copied = -1;
      void autosave.clear(copyId(ed.drafts.currentId)).catch(() => {});
    }
    if (old) { const id = copyId(old); void Promise.resolve(made).then(() => autosave.clear(id)).catch(() => {}); }      // not before the new one is there
  }

  /** The house as it was opened, with its pictures and models: its draft has only what was changed. */
  async function copy(source: Source): Promise<void> {
    const id = ed.drafts.currentId, text = ed.fileDoc!.toString(), dirty = ed.dirty, of = session;
    const { files } = await filesOf(source, text);
    const record: Autosave = { id: copyId(id), tab: dirty ? 'unsaved' : 'opened', text, name: source.name, label: source.label, time: Date.now(), home: source.home ?? null, ...(source.archive ? { archive: source.archive } : {}),
      ...(source.project ? { projectId: source.project.id, house: source.project.house, project: source.project.text } : {}) };
    // a full browser: the text alone
    await autosave.write(files ? { ...record, files } : record).catch(() => autosave.write(record)).catch(() => {});
    if (copied !== of) await autosave.clear(record.id).catch(() => {});      // saved, or another house, meanwhile
  }
  async function fromCopy(a: Autosave): Promise<Opened> {
    return { text: a.text, source: { name: a.name, label: a.label, handle: null, ...await readerOf(a.files), ...(a.archive ? { archive: a.archive } : {}), ...(a.home ? { home: a.home } : {}),
      ...(a.projectId ? { project: { id: a.projectId, name: a.label, house: a.house ?? a.name, ...(a.project ? { text: a.project } : {}) } } : {}) } };
  }

  /** Its file, when the browser lets it be read without a question; else its text as it was last read here. */
  async function fromRecent(id: string): Promise<Opened | null> {
    const entry = (await listRecent()).find((e) => e.id === id);
    if (!entry) return null;
    const { home, ...at } = placeOf(entry);
    const lost = (why: 'refused' | 'gone'): Opened | null => (entry.text === undefined ? null : { text: entry.text,
      source: { name: entry.file, label: entry.kind === 'folder' && !entry.projectId ? `${entry.folder}/${entry.file}` : entry.name, handle: null, home, lost: { why, at: at as HomeAt },
        readFile: async (p) => { throw new Error(`no file ${p}`); }, ...(entry.projectId ? { project: { id: entry.projectId, name: entry.name, house: entry.file } } : {}) } });
    try { return await allowed(at, false) ? await openAt(at) : lost('refused'); } catch (e) {
      const { name } = e as Error;
      const was = ['NotFoundError', 'TypeMismatchError'].includes(name) ? lost('gone') : name === 'NotAllowedError' ? lost('refused') : null;
      if (was) return was;
      throw e;
    }
  }

  /** After a reload: the house of this tab. False: there is none, so the page starts as always. */
  async function start(): Promise<boolean> {
    if (off) return false;
    void sweep();
    if (!back) return false;
    const was = { ...back }, example = new URLSearchParams(location.search).get('example') ?? '';
    if ((was.tries ?? 0) >= TRIES) { forget(); host.gaveUp(); return true; }
    if (!was.draft && !was.recent && !was.kept) return false;
    note.tries = (was.tries ?? 0) + 1;
    writeNote(sessionStorage, note);
    try {
      const own = await mine, stored = await autosave.list(true);
      const draft = stored.find((a) => a.id === was.draft && !a.tab), kept = was.draft && stored.find((a) => a.id === copyId(was.draft!));
      let open = false;
      if (draft) {
        const into = example && !draft.served ? (await host.example(example)).source : kept ? (await fromCopy(kept)).source : undefined;
        open = await host.restore(draft, own, into);
        if (!open) throw new Error(ed.error ?? '');
      } else {
        const r = example ? await host.example(example) : was.kept ? await openKept(was.kept) : was.recent ? await fromRecent(was.recent) : kept ? await fromCopy(kept) : null;
        if (!r) { forget(); return false; }
        open = host.open(r, !!kept && kept.tab === 'unsaved' && !example && !was.kept && !was.recent);
        if (!open) { fail(); return true; }      // said by whoever opened it
      }
      follow();
      if (was.recent) note.recent = was.recent;
      write();
      host.goTo(was);
      return true;
    } catch (e) {
      host.failed(example || '', e);
      fail();
      return true;
    }
  }
  function fail(): void {
    failed = true;
    if ((note.tries ?? 0) >= TRIES) forget();
  }
  function forget(): void {
    dropNote(sessionStorage);
    note = { tab: note.tab };
    const to = addressFor(location.search, '');
    if (to !== null) history.replaceState(history.state, '', `${location.pathname}${to}${location.hash}`);
  }
  /** Copies whose tab was closed long ago. */
  async function sweep(): Promise<void> {
    try { const all = await autosave.list(true); for (const a of all) if (a.tab && Date.now() - a.time > OLD && !(a.tab === 'files' && all.some((d) => filesId(d.id) === a.id))) await autosave.clear(a.id); } catch { /* next time */ }
  }

  ed.on((what) => {
    if (what === 'doc' || what === 'status') follow();
    if ((what === 'model' || ed.error) && note.tries && ed.doc) { delete note.tries; write(); }      // it is on screen
  });
  addEventListener('pagehide', () => {
    if (off || leaving || failed && !ed.doc) return;
    delete note.tries;                  // left in order, not stuck
    if (!ed.doc) { if (back?.draft || back?.recent || back?.kept) writeNote(sessionStorage, { ...back, tries: undefined }); return; }
    Object.assign(note, { alt: undefined }, host.place());
    write();
  });

  return {
    start,
    /** A house is about to come back: `start` will try to open one. */
    coming: !!back && (back.tries ?? 0) < TRIES && !!(back.draft || back.recent || back.kept),
    /** The house is in Open recent under this id. */
    recent(source: Source, id: string | null): void { if (ed.source === source) { note.recent = id ?? undefined; write(); } },
    /** The start page: nothing is thrown away, an unsaved house stays under Unsaved drafts. */
    forgetOnLeave(): void { leaving = true; dropNote(sessionStorage); },
    altId: (file: string) => baseHash(file),
  };
}

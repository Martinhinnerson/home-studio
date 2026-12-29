// Notices when the open house file is changed by something else, such as an agent's `home-studio edit --write` (#473),
// instead of only when saving. Without edits of one's own the new text is taken in place (view, floor and selection
// stay) as one undo step, and when it replaces what was saved here a card offers that back (#896); with edits a card
// asks, and nothing is replaced until one is chosen. Looks at the file every
// few seconds while the page is visible, and when it is returned to. Merging: disk-merge.ts.
import { fetchFeatures } from './hosted.ts';
import { combine, changesOnDisk, readable, type Combined } from './disk-merge.ts';
import type { Editor } from './editor.ts';
import { baseHash } from './draft-match.ts';
import { download, lastText, markOutside, readHouse, save, type Source } from './files.ts';
import { t, tn } from './i18n.ts';
import { h } from './panel.ts';
import { hasHistory, keepMine, savedWhen } from './versions-store.ts';
import { describeDiff, shortTime } from './versions-words.ts';

const EVERY = 4000, SETTLED = 250;
const none = { added: [], removed: [], changed: [] };

export interface DiskWatch {
  /** The house was opened from `source` with this text (null: a draft, not the file's own text). */
  opened(source: Source, text: string | null): void;
  /** Ask about this text now (a save found it). `base`: what this page saw last, for a house kept in the browser (#714). */
  ask(disk: string, base?: string): void;
  check(): Promise<void>;
}

/** busy: something is under way that a new text would break (a drag, a drawing, a dialog, a field being typed in). */
export function watchDisk(ed: Editor, host: HTMLElement, busy: () => boolean): DiskWatch {
  const seen = new WeakMap<Source, string>();                 // houses of the dev server; files keep theirs in files.ts
  const stamps = new WeakMap<Source, string>();
  let served: Promise<boolean> | null = null, checking = false, kept: string | null = null;
  let card: { el: HTMLElement; disk: string; session: number } | null = null;
  // the file's text was taken in over one that was saved here (#896): says so, and offers that one until it is dealt with
  let told: { el: HTMLElement; session: number; savedAt: unknown } | null = null;

  const baseOf = (s: Source): string | undefined => (s.handle ? lastText(s.handle) : seen.get(s));
  const hide = () => { card?.el.remove(); card = null; };
  const untell = () => { told?.el.remove(); told = null; };
  const button = (label: string, act: string, run: () => void, primary = false) => {
    const b = h('button', { type: 'button', 'data-act': act, ...(primary ? { class: 'primary' } : {}) }, label);
    b.onclick = run;
    return b;
  };
  const ul = (items: string[]) => h('ul', {}, ...items.slice(0, 12).map((x) => h('li', {}, x)), ...(items.length > 12 ? [h('li', {}, t('and {n} more', { n: items.length - 12 }))] : []));

  /** Into a file of its own; the open house stays as it is. */
  async function saveCopy(source: Source, text: string, at: number): Promise<void> {
    const stem = source.name.replace(/\.ya?ml$/i, ''), name = `${stem} ${shortTime(at).replace(/[^\p{L}\p{N}]+/gu, '.')}.yaml`;
    try {
      const done = await save({ ...source, name }, text, true, { pick: (window as any).showSaveFilePicker?.bind(window), download });
      if (done.kind === 'written') ed.toast(t('Saved a copy as {name}.', { name: done.handle.name }));
      if (done.kind === 'downloaded') ed.toast(t('Download requested. Check your downloads before closing.'));
    } catch (e) { ed.toast((e as Error).message); }
  }

  /** The file's text is shown now in place of `mine`, which was saved here at `at`. `held`: that one is in History. */
  function tell(source: Source, mine: string, at: number, held: boolean, list: string[]): void {
    untell();
    const time = shortTime(at);
    const open = async () => {
      const now = ed.doc!.toString(), disk = baseOf(source);
      let ok = false;
      if (ed.dirty) await keepMine(source, now);
      try { ok = disk !== undefined && await take(source, mine, disk, now); } catch (e) { return ed.toast((e as Error).message); }
      if (!ok) { ed.toast(t('The file changed again. Look once more.')); return void check(); }
      untell();
      ed.toast(held ? t('Your version from {time} is open. Save puts it back in the file, and History keeps the file’s version.', { time }) : t('Your version from {time} is open. Save puts it back in the file.', { time }));
    };
    const el = h('div', { id: 'disk-offer', class: 'offer-card', role: 'region', 'aria-labelledby': 'disk-offer-title' },
      h('div', {}, h('strong', { id: 'disk-offer-title' }, t('The house file was changed by something else')),
        h('p', { role: 'status' }, held ? t('You see the file’s version now. Your version from {time} is kept in History.', { time }) : t('You see the file’s version now. Your version from {time} is not in the file any more.', { time })),
        h('details', {}, h('summary', {}, t('What changed in the file')), list.length ? ul(list) : h('p', {}, t('Only the writing of the file differs')))),
      h('div', { class: 'draft-acts' },
        button(t('Keep the file’s version'), 'theirs', untell, true),
        button(t('Open your version from {time}', { time }), 'mine', () => void open()),
        button(t('Save yours as a copy'), 'mine-copy', () => void saveCopy(source, mine, at))));
    told = { el, session: ed.session, savedAt: ed.savedAt };
    host.prepend(el);
  }

  /** The file's text now; null when there is nothing to watch, or it has not been touched since the last look. */
  async function read(s: Source, again = false): Promise<string | null> {
    if (s.handle) {
      if (s.label === 'Home Assistant') return null;           // a draft kept there, not a file
      const file = await s.handle.getFile(), stamp = `${file.lastModified} ${file.size}`;
      if (!again && stamps.get(s) === stamp) return null;
      const text = await file.text();
      if (!again && text === baseOf(s)) stamps.set(s, stamp);  // only once it is dealt with
      return text;
    }
    if (!s.example) return null;
    served ??= fetchFeatures().then((r) => (r.ok ? r.json() : null)).then((f) => !!f?.versions).catch(() => false);
    if (!await served) return null;
    const r = await fetch(`examples/${encodeURIComponent(s.example)}/${encodeURIComponent(s.name)}`, { cache: 'no-store' });
    return r.ok ? r.text() : null;
  }

  /** Put `text` in place of the open house; `disk` is what the file holds and what saving compares with. */
  async function take(source: Source, text: string, disk: string, mine: string): Promise<boolean> {
    let done = false;
    const apply = (): boolean => {
      if (ed.source !== source || ed.doc?.toString() !== mine) return false;
      try { ed.takeFromDisk(text, disk); } catch (e) { console.warn(e); return false; }
      return done = true;
    };
    if (source.handle) await readHouse(source.handle, (now) => now === disk && apply());
    else if (apply()) {
      seen.set(source, disk);
      if (source.kept) source.kept.seen = baseHash(disk);
    }
    if (done) markOutside(source);
    return done;
  }

  const words = (base: string, disk: string, keys?: Set<string>): string[] => {
    const changes = changesOnDisk(base, disk).filter((c) => !keys || keys.has(c.key));
    const d = describeDiff({ changes, added: 0, changed: 0, removed: 0, alts: none, assets: none }, base, disk);
    return [...d.added.map((what) => t('Added: {what}', { what })), ...d.changed.map((what) => t('Changed: {what}', { what })), ...d.removed.map((what) => t('Removed: {what}', { what }))];
  };

  async function offer(disk: string): Promise<void> {
    const source = ed.source!, base = baseOf(source);
    if (base === undefined || !ed.doc) return;
    hide();
    untell();
    const tab = !!source.kept, session = ed.session;      // tab: another tab of a house kept in the browser (#714)
    const [history, saved] = tab ? [false, undefined] : await Promise.all([hasHistory(source), savedWhen(source, base)]);
    if (ed.session !== session || ed.source !== source || !ed.doc || baseOf(source) !== base) return;
    hide();
    const both: Combined = combine(base, ed.doc.toString(), disk), list = words(base, disk);
    const choose = async (pick: (c: Combined) => string | null) => {
      const mine = ed.doc!.toString(), now = combine(base, mine, disk);
      // edits made since the card was drawn may meet the file's changes: ask again with those
      if (JSON.stringify(now.kind === 'conflict' ? now.keys : now.kind) !== JSON.stringify(both.kind === 'conflict' ? both.keys : both.kind)) return offer(disk);
      const text = pick(now);
      let ok = false;
      // what the file's version takes the place of: the unsaved edits, and what was saved here before them (#896)
      const kept = text !== null && now.kind !== 'ok' || text === disk ? history && await keepMine(source, mine) && (saved === undefined || await keepMine(source, base)) : null;
      try { ok = text !== null && await take(source, text, disk, mine); } catch (e) { return ed.toast((e as Error).message); }
      if (!ok) { ed.toast(t('The file changed again. Look once more.')); return void check(); }
      hide();
      ed.toast(kept ? t('Done. Your version is kept in History, and Undo takes this back.') : source.kept ? t('Done. Undo takes it back. Save to keep it.') : t('Done. Undo takes it back. Save to keep it in the file.'));
    };
    const review = h('details', {}, h('summary', {}, tab ? t('What changed in the other tab') : t('What changed in the file')), list.length ? ul(list) : h('p', {}, t('Only the writing of the file differs')));
    const el = h('div', { id: 'disk-offer', class: 'offer-card', role: 'region', 'aria-labelledby': 'disk-offer-title' },
      h('div', {}, h('strong', { id: 'disk-offer-title' }, tab ? t('This house was saved in another tab') : t('The house file was changed by something else')),
        h('p', { role: 'status' }, both.kind === 'ok' ? t('You also have unsaved edits. The two can be combined.')
          : both.kind === 'conflict' ? t('You also have unsaved edits, and these were changed in both places:') : t('You also have unsaved edits, and the two cannot be combined.')),
        ...(both.kind === 'conflict' ? [ul(words(base, disk, new Set(both.keys)))] : []),
        ...(history ? [h('p', {}, saved === undefined ? t('Your version goes to History if you use the file’s.') : t('What you saved at {time} and your edits go to History if you use the file’s version.', { time: shortTime(saved) }))] : []), review),
      h('div', { class: 'draft-acts' },
        ...(both.kind === 'ok' ? [button(t('Combine both'), 'combine', () => void choose((c) => (c.kind === 'ok' ? c.text : null)), true)] : []),
        ...(both.kind === 'conflict' ? [
          button(t('Combine, mine for these'), 'mine-wins', () => void choose((c) => (c.kind === 'conflict' ? c.mineWins : null))),
          button(tab ? t('Combine, the other tab’s for these') : t('Combine, the file’s for these'), 'disk-wins', () => void choose((c) => (c.kind === 'conflict' ? c.diskWins : null)))] : []),
        button(tab ? t('Use the other one') : t('Use the file'), 'disk', () => void choose(() => disk)),
        ...(tab ? [] : [button(t('Save mine as a copy'), 'mine-copy', () => void saveCopy(source, ed.doc!.toString(), Date.now()))]),
        button(t('Keep mine for now'), 'keep', () => { kept = disk; hide(); ed.toast(tab ? t('Nothing was changed. Saving will ask before it replaces the other one.') : t('Nothing was changed. Saving will ask before it replaces the file.')); })));
    card = { el, disk, session: ed.session };
    host.prepend(el);
  }

  async function check(): Promise<void> {
    const source = ed.source;
    if (checking || !source || !ed.doc || document.visibilityState === 'hidden') return;
    checking = true;
    try {
      const disk = await read(source);
      if (disk === null || ed.source !== source) return;
      const base = baseOf(source);
      if (base === undefined) { seen.set(source, disk); return; }
      if (disk === base) { kept = null; if (card) hide(); return; }
      if (disk === kept || (card?.disk === disk && ed.dirty) || busy()) return;
      // another program may be in the middle of writing it
      await new Promise((r) => setTimeout(r, SETTLED));
      if (await read(source, true) !== disk || !readable(disk) || ed.source !== source || !ed.doc || busy() || baseOf(source) !== base) return;
      if (ed.dirty) return await offer(disk);
      const n = changesOnDisk(base, disk).length, mine = ed.doc.toString();
      const saved = await savedWhen(source, base), held = saved !== undefined && await keepMine(source, base);
      if (await take(source, disk, disk, mine)) {
        hide();
        if (saved !== undefined) return tell(source, base, saved, held, words(base, disk));
        ed.toast(n ? tn(n, 'Updated from the file: {n} change. Undo takes it back.', 'Updated from the file: {n} changes. Undo takes them back.') : t('Updated from the file.'));
      }
    } catch { /* not readable now (moved, permission, server away): saving says why */ } finally { checking = false; }
  }

  ed.on((what) => {
    if (card && (ed.session !== card.session || (what === 'status' && ed.source && baseOf(ed.source) === card.disk))) hide();
    // another house, or the person has saved: it is dealt with
    if (told && (ed.session !== told.session || ed.savedAt !== told.savedAt)) untell();
  });
  setInterval(() => void check(), EVERY);
  addEventListener('focus', () => void check());
  document.addEventListener('visibilitychange', () => void check());
  return {
    opened: (source, text) => { kept = null; hide(); untell(); if (!source.handle && source.example && text !== null) seen.set(source, text); },
    ask: (disk, base) => {
      kept = null;
      if (base !== undefined && ed.source) seen.set(ed.source, base);
      void offer(disk);
    },
    check,
  };
}

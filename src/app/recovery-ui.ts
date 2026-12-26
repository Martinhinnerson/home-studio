// Recovery (#305): the unsaved drafts on the start screen, each with what differs from the file, a look at it before
// choosing, restore and discard; and the bar that says which files of an open house are missing. Nothing here deletes
// a draft without being asked, and looking opens nothing.

import { askYes } from './ask-dialog.ts';
import { canImportFolder } from './folder-import.ts';
import type { Editor } from './editor.ts';
import { autosave, canPickDir, folderReader, openRecentFile, openRecentFolder, type Autosave, type Source } from './files.ts';
import { baseHash } from './draft-match.ts';
import { draftDiff, houseName, isModelFile, missingFiles } from './home-logic.ts';
import { t, tn } from './i18n.ts';
import { sourceLabel } from './lesson-steps.ts';
import { canSaveFile, openKept } from './kept.ts';
import { storageNote } from './storage-problem.ts';
import { h } from './panel.ts';
import { listRecent } from './recent.ts';
import { when } from './recent-ui.ts';
import { picture } from './versions.ts';
import { describeDiff } from './versions-words.ts';

type Opened = { text: string; source: Source };
/** Drafts before "Show all". */
const SHOWN = 3;
const w = globalThis as any;
const button = (text: string, act: () => void, attrs: Record<string, string> = {}) => {
  const b = h('button', { type: 'button', ...attrs }, text);
  b.onclick = act;
  return b;
};

/** The file a draft started from, when one of the recent projects holds exactly that text. Only an entry of the same
 *  project is asked for permission (`ask`, from a click); the others are read only if the browser already allows it. */
async function fileOf(draft: Autosave, ask: boolean): Promise<Opened | null> {
  if (!draft.base) return null;
  try {
    for (const e of await listRecent()) {
      if (draft.projectId ? e.projectId !== draft.projectId : e.projectId || e.file !== draft.name) continue;
      const handle = e.handle as any, access = { mode: e.kind === 'folder' ? 'readwrite' : 'read' };
      if (handle.queryPermission && await handle.queryPermission(access) !== 'granted'
        && !(ask && draft.projectId && await handle.requestPermission(access) === 'granted')) continue;
      const r = await (e.kind === 'folder' ? openRecentFolder(handle, e.file) : openRecentFile(handle)).catch(() => null);
      if (r && baseHash(r.text) === draft.base) return r;
    }
  } catch { /* no storage or no access: restored without its file */ }
  return null;
}

export interface DraftHost {
  /** Open a draft; `into`: the file it started from, so that Save writes there; `relink`: pick its folder. */
  restore(a: Autosave, relink: boolean, into?: Source): Promise<boolean>;
  busy(): boolean;                  // a house is open
  toast(message: string): void;
}

export function mountDrafts(host: DraftHost, el: HTMLElement) {
  let all = false;

  async function words(a: Autosave): Promise<{ head: string; groups: [string, string[]][] }> {
    const house = a.kept && a.baseText === undefined ? (await openKept(a.kept))?.text : undefined;
    const base = a.baseText ?? (house !== undefined && baseHash(house) === a.base ? house : (await fileOf(a, false))?.text);
    if (base === undefined) {
      return { head: a.base ? t('The saved file cannot be read from here, so the differences are not listed.') : canSaveFile ? t('This house was never saved to a file.') : t('This house was never saved.'), groups: [] };
    }
    const diff = draftDiff(base, a.text);
    if (!diff) return { head: t('The differences cannot be listed: the drawing cannot be read.'), groups: [] };
    const d = describeDiff(diff, base, a.text);
    const groups = ([[t('Added'), d.added], [t('Changed'), d.changed], [t('Removed'), d.removed]] as [string, string[]][]).filter(([, items]) => items.length);
    const n = diff.changes.length;
    const since = a.kept ? tn(n, '{n} change since you saved', '{n} changes since you saved') : tn(n, '{n} change since the saved file', '{n} changes since the saved file');
    return { head: n ? since : t('Only the writing of the file differs'), groups };
  }

  const title = (a: Autosave) => houseName(a.text) || a.label || a.name;

  async function restore(a: Autosave, relink: boolean): Promise<void> {
    if (host.busy()) return;
    const file = relink ? null : await fileOf(a, true);
    if (await host.restore(a, relink, file?.source)) el.classList.add('hidden');
  }

  async function discard(a: Autosave): Promise<boolean> {
    if (!await askYes(t('Discard the unsaved draft of {n}?', { n: `${title(a)} (${when(a.time)})` }), t('Discard'), true)) return false;
    try {
      await autosave.clear(a.id);
      await show();
      (el.querySelector<HTMLElement>('button') ?? document.querySelector<HTMLElement>('#new-house'))?.focus();
      return true;
    } catch (e) {
      host.toast(String(e));
      return false;
    }
  }

  /** The draft's plan and differences. Nothing is opened or changed by looking. */
  async function look(a: Autosave): Promise<void> {
    const found = await words(a);
    const dialog = h('dialog', { class: 'sheet-dialog draft-look', 'aria-labelledby': 'draft-look-title' }) as HTMLDialogElement;
    const close = () => dialog.close();
    const choose = (relink: boolean) => () => { close(); void restore(a, relink); };
    dialog.append(h('header', {}, h('h2', { id: 'draft-look-title' }, title(a)), button(t('Close'), close, { autofocus: '' })),
      h('p', { class: 'ver-when' }, when(a.time, 'medium')), ...picture(a.text), h('p', {}, found.head),
      ...found.groups.flatMap(([head, items]) => [h('h4', {}, head), h('ul', {}, ...items.map((x) => h('li', {}, x)))]),
      h('div', { class: 'recent-acts' }, button(t('Discard'), () => void discard(a).then((done) => { if (done) close(); })),
        ...(canPickDir ? [button(t('Restore with folder'), choose(true))] : []), button(t('Restore'), choose(false), { class: 'primary' })));
    dialog.onkeydown = (event) => event.stopPropagation();
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
  }

  async function show(): Promise<void> {
    try {
      const drafts = await autosave.list();
      if (host.busy() || !drafts.length) { el.replaceChildren(); el.classList.add('hidden'); return; }
      const rows = (all ? drafts : drafts.slice(0, SHOWN)).map((a) => {
        const summary = h('p', { class: 'draft-diff' });
        const name = `${title(a)}, ${when(a.time)}`;
        void words(a).then(({ head, groups }) => {
          summary.textContent = [head, ...groups.map(([kind, items]) => `${kind}: ${items.join(', ')}`)].join(' · ');
        });
        return h('li', { 'data-draft': a.id },
          h('strong', {}, title(a)), h('small', {}, [a.label && a.label !== title(a) ? sourceLabel(a.label) : '', when(a.time)].filter(Boolean).join(' · ')), summary,
          h('div', { class: 'draft-row' },
            button(t('Look|draft'), () => void look(a), { 'data-act': 'look', 'aria-label': t('Look at {name}', { name }) }),
            button(t('Restore'), () => void restore(a, false), { 'data-act': 'restore', 'aria-label': t('Restore {name}', { name }) }),
            button(t('Discard'), () => void discard(a), { 'data-act': 'discard', 'aria-label': t('Discard {name}', { name }) })));
      });
      el.replaceChildren(h('h4', { id: 'start-drafts-head' }, t('Unsaved drafts')), h('ul', { class: 'draft-list', 'aria-labelledby': 'start-drafts-head' }, ...rows));
      if (rows.length < drafts.length) {
        el.append(button(tn(drafts.length, 'Show {n} draft', 'Show all {n} drafts'), () => { all = true; void show(); }, { class: 'start-more' }));
      }
      el.classList.remove('hidden');
    } catch (e) {
      if (host.busy()) return;
      el.replaceChildren(storageNote(e));
      el.classList.remove('hidden');
    }
  }

  return { show };
}

export function mountMissing(ed: Editor, host: HTMLElement, open: (r: Opened) => void) {
  let bar: HTMLElement | null = null;
  const hide = () => { bar?.remove(); bar = null; };
  ed.on((what) => { if (bar && what === 'doc' && bar.dataset.session !== String(ed.session)) hide(); });

  function show(head: string, paths: string[], ...acts: HTMLElement[]): void {
    hide();
    const names = paths.slice(0, 4).map((p) => h('li', {}, p));
    if (paths.length > 4) names.push(h('li', {}, tn(paths.length - 4, 'and {n} more', 'and {n} more')));
    bar = h('div', { id: 'missing-files', role: 'region', 'aria-labelledby': 'missing-files-title', 'data-session': String(ed.session) },
      h('div', {}, h('strong', { id: 'missing-files-title', role: 'status' }, head), h('ul', {}, ...names)),
      h('div', { class: 'draft-acts' }, ...acts, button(t('Close'), hide)));
    host.prepend(bar);
  }

  async function chooseFolder(): Promise<void> {
    const source = ed.source, session = ed.session;
    if (!source) return;
    if (!canPickDir) return document.querySelector<HTMLElement>('#open-folder')!.click();
    try {
      const dir = await w.showDirectoryPicker({ mode: 'readwrite' });
      if (ed.session !== session) return;
      // the house's own folder: open it as one, so that it is remembered with its files
      if (!ed.dirty && source.handle && (await dir.resolve(source.handle))?.length === 1) return open(await openRecentFolder(dir, source.handle.name));
      source.readFile = await folderReader(dir);      // elsewhere, or with edits: only read the files from there
      ed.skipModels = new Set();
      ed.builder.reset();
      ed.builder.newFiles();
      ed.rebuild(true);
      void check();
    } catch (e) {
      if ((e as Error).name !== 'AbortError') ed.toast((e as Error).message);
    }
  }

  /** After a house of the person's is opened: say what it names and cannot read. */
  async function check(): Promise<void> {
    const source = ed.source, session = ed.session;
    hide();
    if (!source || !ed.doc || source.example) return;
    const missing = await missingFiles(ed.doc.toString(), source.readFile);
    if (ed.session !== session || !missing.length) return;
    const models = missing.filter(isModelFile);
    const acts: HTMLElement[] = [];
    if (canPickDir || canImportFolder) acts.push(button(t('Choose the house’s folder…'), () => void chooseFolder(), { class: 'primary' }));
    if (models.length) {
      acts.push(button(t('Show without the missing models'), () => {
        ed.skipModels = new Set(models);
        ed.builder.reset();
        ed.rebuild(true);
        show(tn(models.length, 'Shown without {n} missing model. The house file is not changed.', 'Shown without {n} missing models. The house file is not changed.'), models);
      }));
    }
    show(tn(missing.length, '{n} file this house uses cannot be found', '{n} files this house uses cannot be found'), missing, ...acts);
  }

  return { check, hide };
}

// "Earlier versions…" (#424): the versions of this house (versions-store.ts) with their time, name and what has
// happened since, a look at one (its plan and the differences to the open house), and "Restore as a copy", which opens
// it as unsaved work. Nothing here writes the house file or changes an earlier version.

import { HouseDocument } from '../core/document.ts';
import { mainFloors } from '../core/outbuild.ts';
import { diffSnapshots, restoredName, type SnapshotDiff, type SnapshotEntry } from '../core/snapshots.ts';
import { PROJECT_DIRS } from '../io/project-deps.ts';
import type { Editor } from './editor.ts';
import type { Source } from './files.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';
import { planSvg } from './plan.ts';
import { KEEP_HERE } from './versions-here.ts';
import { versionProblem, versionsFor, type Version, type VersionStore } from './versions-store.ts';
import { describeDiff, shortDiff, versionTime as when, versionTitle as title } from './versions-words.ts';

const diffOf = (v: Version, open: string): SnapshotDiff =>
  diffSnapshots({ text: v.text, manifest: v.manifest }, { text: open, manifest: { house: '', ...v.now } });

/** The copy a version is restored as: its files held in memory, no file to save over, the core's restored name. */
async function copyOf(store: VersionStore, v: Version, from: Source, at = new Date()): Promise<{ text: string; source: Source }> {
  const held = new Map<string, Uint8Array>();      // read everything first: a damaged version fails before anything opens
  for (const [path, hash] of Object.entries(v.manifest.assets)) held.set(path, await store.object(v.entry.id, hash));
  for (const [name, hash] of Object.entries(v.manifest.alts)) held.set(`alts/${name}`, await store.object(v.entry.id, hash));
  // named as the CLI names a restored copy: the project, else the house file (house.yaml: its folder)
  const stem = from.name.replace(/\.ya?ml$/i, '');
  const house = from.project?.name ?? from.example ?? (stem === 'house' ? from.dir?.name ?? stem : stem);
  const name = restoredName(house, at).replace(/\.hstudio$/, '');
  const others = (await from.list?.().catch(() => []) ?? []).filter((p) => (PROJECT_DIRS as readonly string[]).includes(p.split('/')[0]!));
  const read = from.readFile;
  return {
    text: v.text,
    source: {
      name: `${name.replace(/[/\\:*?"<>|]/g, '-')}.yaml`, label: name, handle: null, restored: true,
      readFile: async (p) => held.get(p) ?? read(p),
      list: async () => [...new Set([...others, ...held.keys()])],
    },
  };
}

let open = false;

/** `restore` opens the copy, after asking about unsaved changes; false when it did not. `of` is a house that is not
 *  open, from its card on the start screen (#305): its source and the file's text. `at`: the version to show first. */
export async function versionsDialog(ed: Editor, restore: (text: string, source: Source) => boolean | Promise<boolean>, of?: { text: string; source: Source }, at?: string): Promise<void> {
  const source = of?.source ?? ed.source;
  if (open || !(of || ed.doc) || !source) return;
  open = true;
  const session = ed.session;
  const current = () => (of ? of.text : ed.fileDoc!.toString());
  const close = h('button', { type: 'button' }, t('Close'));
  const body = h('div', { class: 'ver-body' });
  const alert = h('p', { role: 'alert' });
  const dialog = h('dialog', { class: 'sheet-dialog versions-dialog', 'aria-labelledby': 'versions-title' },
    h('header', {}, h('h2', { id: 'versions-title' }, t('Earlier versions')), close), alert, body) as HTMLDialogElement;
  close.onclick = () => dialog.close();
  dialog.onkeydown = (event) => event.stopPropagation();      // the editor's shortcuts stay out
  dialog.onclose = () => { open = false; dialog.remove(); };
  document.body.append(dialog);
  dialog.showModal();
  const fail = (e: unknown) => { alert.textContent = t('Could not read the versions: {n}', { n: (e as Error).message }); };

  try {
    const found = await versionsFor(source);
    if ('why' in found) { body.replaceChildren(h('p', { class: 'ver-why' }, found.why)); return; }
    const store = found.store;
    const name = h('input', { type: 'text', maxlength: '120', autocomplete: 'off', 'aria-label': t('Name of the version'), placeholder: t('Name of the version') }) as HTMLInputElement;
    const keep = h('button', { type: 'submit', class: 'on', disabled: '' }, t('Save a version'));
    const form = h('form', { class: 'ver-save' }, name, keep) as HTMLFormElement;
    const list = h('ul', { class: 'ver-list' });
    const look = h('section', { class: 'ver-look', 'aria-live': 'polite' });
    const problem = versionProblem();
    body.replaceChildren(form,
      // the dev server never saves an example, so nothing is kept by itself there
      ...(source.example && !source.handle ? [] : [h('p', { class: 'ver-note' }, t('What you save is kept here each time. When the house saves automatically, a version is kept at most every 10 minutes.')
        + (found.here ? ' ' + t('This house has no folder, so its versions are only in this browser, the newest {n}, without its pictures and models.', { n: KEEP_HERE }) : ''))]),
      ...(problem ? [h('p', { role: 'alert' }, t('The last automatic version could not be kept: {n}', { n: problem }))] : []),
      h('div', { class: 'ver-cols' }, list, look));

    name.oninput = () => { keep.toggleAttribute('disabled', !name.value.trim()); };
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (!name.value.trim() || keep.hasAttribute('disabled')) return;
      if (ed.session !== session) return dialog.close();
      keep.setAttribute('disabled', '');
      alert.textContent = '';
      try {
        const entry = await store.create(current(), { name: name.value.trim(), reason: 'manual' });
        name.value = '';
        await refresh(entry?.id);
      } catch (e) {
        alert.textContent = t('Could not save the version: {n}', { n: (e as Error).message });
        keep.removeAttribute('disabled');
      }
    };

    let wanted = '', entries: SnapshotEntry[] = [];
    async function show(entry: SnapshotEntry, row: HTMLElement, loaded?: Version): Promise<void> {
      wanted = entry.id;
      for (const b of list.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === row));
      look.replaceChildren(h('p', {}, t('Reading…')));
      let v: Version;
      try { v = loaded ?? await store.load(entry.id, current()); } catch (e) { if (wanted === entry.id) look.replaceChildren(); return fail(e); }
      if (wanted !== entry.id) return;
      alert.textContent = '';
      const words = describeDiff(diffOf(v, current()), v.text, current());
      const groups = ([[t('Added since this version'), words.added], [t('Changed since this version'), words.changed], [t('Removed since this version'), words.removed], [t('Also'), words.other]] as const)
        .filter(([, items]) => items.length)
        .flatMap(([head, items]) => [h('h4', {}, head), h('ul', {}, ...items.map((x) => h('li', {}, x)))]);
      const go = h('button', { type: 'button', class: 'on' }, t('Restore as a copy'));
      go.onclick = async () => {
        go.setAttribute('disabled', '');
        try {
          const copy = await copyOf(store, v, source!);
          if (ed.session !== session) return dialog.close();
          if (await restore(copy.text, copy.source)) {
            dialog.close();
            ed.toast(t('Opened {name} as a copy. Save it to keep it; the house file was not changed.', { name: copy.source.label }));
          } else go.removeAttribute('disabled');
        } catch (e) {
          alert.textContent = t('Could not restore the version: {n}', { n: (e as Error).message });
          go.removeAttribute('disabled');
        }
      };
      const onPlan = h('button', { type: 'button', class: 'ver-on-plan' }, t('Show on the plan'));     // #585
      // its code comes with the first click (#910); by then the dialog may be closed
      onPlan.onclick = () => void import('./version-plan.ts').then((m) => { if (dialog.isConnected && !document.querySelector('dialog.version-plan[open]')) m.versionPlan({
        entries, from: entry.id, title, load: (id) => store.load(id, current()),
        now: { label: of ? t('The saved house') : ed.dirty ? t('Unsaved draft') : t('The open house'), text: current() },
      }); }, (e) => { alert.textContent = (e as Error).message; });
      look.replaceChildren(h('h3', {}, title(entry)), h('p', { class: 'ver-when' }, when(entry.at)), ...picture(v.text),
        ...(groups.length ? groups : [h('p', {}, shortDiff(diffOf(v, current()), v.text === current()))]), h('div', { class: 'ver-acts' }, onPlan, go));
    }

    async function refresh(select?: string): Promise<void> {
      entries = await store.list();
      if (!entries.length) {
        list.replaceChildren(h('li', {}, t('No versions yet.')));
        look.replaceChildren();
        return;
      }
      const rows = entries.map((entry) => {
        const since = h('small', { class: 'ver-since' });
        const row = h('button', { type: 'button', 'aria-pressed': 'false', 'data-id': entry.id }, h('strong', {}, title(entry)), h('small', {}, when(entry.at)), since);
        return { entry, row, since };
      });
      list.replaceChildren(...rows.map((r) => h('li', {}, r.row)));
      const loaded = new Map<string, Version>();
      for (const r of rows) r.row.onclick = () => void show(r.entry, r.row, loaded.get(r.entry.id));
      const first = rows.find((r) => r.entry.id === select) ?? rows[0]!;
      void show(first.entry, first.row);
      // what happened since each one, filled in one at a time; of many, the older ones say it when they are chosen
      for (const r of rows.slice(0, 40)) {
        if (!dialog.open) return;
        try {
          const v = await store.load(r.entry.id, current());
          loaded.set(r.entry.id, v);
          r.since.textContent = shortDiff(diffOf(v, current()), v.text === current());
        } catch { r.since.textContent = t('Cannot be read'); }
      }
    }
    await refresh(at);
  } catch (e) { fail(e); }
}

/** A house text's plan, a tab per floor that has something drawn. */
export function picture(text: string): HTMLElement[] {
  try {
    const floors = mainFloors(HouseDocument.parse(text).house({ dir: '.' }).floors).filter((f) => f.walls.length || f.rooms.length);
    if (!floors.length) return [h('p', {}, t('Nothing is drawn in this version.'))];
    const image = h('img', { alt: t('Plan of this version') }) as HTMLImageElement;
    const tabs = floors.map((f) => h('button', { type: 'button', 'aria-pressed': 'false' }, f.name || f.id));
    const show = (i: number) => {
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(planSvg(floors[i]!))}`;
      tabs.forEach((b, j) => { b.setAttribute('aria-pressed', String(i === j)); b.classList.toggle('on', i === j); });
    };
    tabs.forEach((b, i) => { b.onclick = () => show(i); });
    show(0);
    return [...(floors.length > 1 ? [h('div', { class: 'ver-tabs', role: 'group', 'aria-label': t('Plan shown') }, ...tabs)] : []), h('div', { class: 'ver-picture' }, image)];
  } catch { return [h('p', {}, t('The plan of this version cannot be drawn.'))]; }
}

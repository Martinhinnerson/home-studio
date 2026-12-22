// The assets dialog (File > Assets…, #350): what the house refers to and what it costs, plus a bulk relink with a preview.
// The numbers come from io/asset-inventory.ts (shared with the `assets` and `relink` commands). Applying a relink is
// one undo step; Cancel, a failed check or an unreadable preview change nothing.
import { parse } from 'yaml';
import modelIndex from '../../library/models/index.json';
import { applyRelink, inventory, planRelink, type Inventory, type LibraryEntry, type RelinkPlan } from '../io/asset-inventory.ts';
import type { Editor } from './editor.ts';

const READ = /\.(glb|gltf|png|jpe?g|webp|svg|ktx2|hdr|exr|pdf|json|csv|bin)$/i;
const MAX_FILES = 300;

const LIBRARY: LibraryEntry[] = (modelIndex.models as { id: string; name: string; model: string; licence?: string }[])
  .map((m) => ({ id: m.id, model: m.model, name: m.name, licence: m.licence ?? 'CC0-1.0' }));

export const fmtBytes = (n: number): string => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} kB` : `${n} B`;

/** Reads the project's files through the editor's source and builds the inventory of the current text. */
export async function loadInventory(ed: Editor): Promise<{ inv: Inventory; names: string[] }> {
  const raw = (ed.doc ? parse(ed.doc.toString()) : null) ?? {};
  const src = ed.source;
  let names: string[] = [];
  try { names = (await src?.list?.()) ?? []; } catch { /* no listing: only the named files */ }
  const files = new Map<string, Uint8Array>();
  const probe = inventory(raw, new Map(), LIBRARY, names).assets.map((a) => a.path);
  const wanted = [...new Set([...probe, ...names.filter((p) => READ.test(p))])].slice(0, MAX_FILES);
  await Promise.all(wanted.map(async (p) => { try { if (src) files.set(p, await src.readFile(p)); } catch { /* missing */ } }));
  return { inv: inventory(raw, files, LIBRARY, names), names };
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}

/** Applies a plan as one undo step. Returns an error text, or null when applied (or when there was nothing to do). */
export function applyPlan(ed: Editor, plan: RelinkPlan): string | null {
  if (!ed.doc || !plan.changes.length) return null;
  const checked = applyRelink(ed.doc.toString(), plan);
  if (checked.error) return checked.error;
  return ed.edit((d) => { for (const c of plan.changes) d.set(c.path, c.to); }) ? null : 'The relink could not be applied.';
}

export async function showAssets(ed: Editor): Promise<void> {
  const dialog = el('dialog', { className: 'sheet-dialog assets' });
  dialog.setAttribute('aria-label', 'Assets');
  const close = el('button', { textContent: 'Close', onclick: () => dialog.close() });
  const body = el('div', { className: 'assets-body' }, 'Reading files…');
  dialog.append(el('header', {}, el('strong', {}, 'Assets'), close), body);
  dialog.onkeydown = (e) => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();

  const render = async () => {
    let data;
    try { data = await loadInventory(ed); } catch (e) { body.textContent = `Could not read the project: ${(e as Error).message}`; return; }
    const { inv } = data, t = inv.totals;
    body.replaceChildren();
    if (!inv.assets.length && !inv.library.length) body.append(el('p', { className: 'assets-empty' }, 'This house refers to no model or texture files.'));
    else {
      body.append(el('p', { className: 'assets-sum' },
        `${t.files} file${t.files === 1 ? '' : 's'}, ${t.missing} missing, ${fmtBytes(t.bytes)}, ${t.triangles.toLocaleString('en')} triangles, ${fmtBytes(t.textureBytes)} texture memory` +
        (t.duplicateBytes ? `, ${fmtBytes(t.duplicateBytes)} in duplicates` : '')));
      const rows = inv.assets.map((a) => {
        const notes = [a.status !== 'ok' ? a.status : '', a.duplicateOf ? `same as ${a.duplicateOf.join(', ')}` : '',
          a.replacement ? `library: ${a.replacement.model} (${a.replacement.licence}${a.replacement.why === 'identical' ? ', identical' : ''})` : ''].filter(Boolean).join('; ');
        const tr = el('tr', { className: a.status !== 'ok' ? 'bad' : '' },
          el('td', { className: 'path', title: a.usedAt.join('\n') }, a.path),
          el('td', {}, String(a.usedAt.length)),
          el('td', {}, a.bytes !== undefined ? fmtBytes(a.bytes) : '–'),
          el('td', {}, a.triangles !== undefined ? a.triangles.toLocaleString('en') : '–'),
          el('td', {}, a.textureBytes ? fmtBytes(a.textureBytes) : '–'),
          el('td', {}, a.licence ?? '–'),
          el('td', { className: 'notes' }, notes));
        const use = el('button', { textContent: 'Relink…', className: 'assets-pick', onclick: () => { from.value = a.path; to.focus(); void preview(); } });
        tr.append(el('td', {}, use));
        return tr;
      });
      const head = el('tr', {}, ...['File', 'Uses', 'Size', 'Triangles', 'Textures', 'Licence', 'Notes', ''].map((h) => el('th', {}, h)));
      body.append(el('div', { className: 'assets-scroll' }, el('table', {}, el('thead', {}, head), el('tbody', {}, ...rows))));
      if (inv.library.length) body.append(el('p', { className: 'assets-lib' }, 'Library models: ' + inv.library.map((l) => `${l.model}${l.found ? ` (${l.licence})` : ' (not in library)'} ×${l.usedAt.length}`).join(', ')));
      if (inv.unused.length) body.append(el('p', { className: 'assets-unused' }, 'Unused files: ' + inv.unused.join(', ')));
    }
    body.append(relinkForm);
  };

  // ---- bulk relink ----
  const from = el('input', { type: 'text', placeholder: 'From: models/old.glb or folder/', ariaLabel: 'Relink from' } as Partial<HTMLInputElement>);
  const to = el('input', { type: 'text', placeholder: 'To: models/new.glb, lib:id or folder/', ariaLabel: 'Relink to' } as Partial<HTMLInputElement>);
  const out = el('div', { className: 'assets-preview', role: 'status' } as Partial<HTMLDivElement>);
  const apply = el('button', { textContent: 'Apply relink', disabled: true, className: 'assets-apply' });
  const cancel = el('button', { textContent: 'Cancel', className: 'assets-cancel' });
  const relinkForm = el('section', { className: 'assets-relink' }, el('h4', {}, 'Bulk relink'), el('div', { className: 'assets-fields' }, from, to), el('div', { className: 'assets-actions' }, apply, cancel), out);
  let plan: RelinkPlan | null = null;
  const reset = () => { plan = null; apply.disabled = true; out.replaceChildren(); };
  const preview = async () => {
    reset();
    if (!from.value.trim() || !to.value.trim()) return;
    let p: RelinkPlan;
    try {
      const known = new Set((await (ed.source?.list?.() ?? Promise.resolve([] as string[]))));
      p = planRelink(parse(ed.doc!.toString()) ?? {}, from.value.trim(), to.value.trim(), (f) => known.has(f));
    } catch (e) { out.append(el('p', { className: 'err' }, (e as Error).message)); return; }
    plan = p;
    out.append(el('p', {}, p.changes.length ? `${p.changes.length} reference${p.changes.length === 1 ? '' : 's'} would change:` : 'Nothing would change.'));
    if (p.changes.length) out.append(el('ul', {}, ...p.changes.map((c) => el('li', {}, `${c.at}: ${c.from} → ${c.to}`))));
    for (const w of p.warnings) out.append(el('p', { className: 'warn' }, w));
    apply.disabled = !p.changes.length;
  };
  from.oninput = to.oninput = () => void preview();
  cancel.onclick = () => { from.value = to.value = ''; reset(); };
  apply.onclick = () => {
    if (!plan) return;
    const err = applyPlan(ed, plan);
    if (err) { out.replaceChildren(el('p', { className: 'err' }, `Cancelled, nothing changed: ${err}`)); return; }
    ed.toast(`Relinked ${plan.changes.length} reference${plan.changes.length === 1 ? '' : 's'}`);
    from.value = to.value = '';
    reset();
    void render();
  };
  await render();
}

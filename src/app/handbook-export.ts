// The "House handbook..." dialog (File menu, #329). Built in the page from the house as it is now (unsaved changes
// included), so it needs no server and works in the static demo. The content: handbook-logic.ts.
import type { House } from '../core/spec.ts';
import type { Alternative } from '../core/alternatives.ts';
import type { Records } from '../core/records.ts';
import type { Renovation } from '../core/renovation.ts';
import { parseManifest } from '../io/project-format.ts';
import { SECTION_IDS, type Copy, type SectionId } from '../export/handbook.ts';
import { handbookBundle, leftOut, type Format } from './handbook-logic.ts';
import { downloadBytes, type Source } from './files.ts';
import { recordsFor } from './records-store.ts';
import { phasePlan } from './renovation-logic.ts';
import { readAlternatives } from './renovation-source.ts';
import { h } from './panel.ts';
import { lang, msg, t } from './i18n.ts';

const KEY = 'home-studio.handbook';
const NAMES: Record<SectionId, string> = {
  plans: msg('Plans'), rooms: msg('Rooms and finishes'), devices: msg('Devices and lamps'), maintenance: msg('Maintenance'),
  renovation: msg('Renovation'), electrical: msg('Electrical'), materials: msg('Materials and paint'), photos: msg('Photos'),
};

/** The address the project's manifest gives, when the house file has none (as the command reads it). */
async function projectAddress(source: Source | null | undefined): Promise<string | undefined> {
  if (!source) return undefined;
  try {
    let text = source.project?.text;
    if (!text && source.project?.root) text = await (await (await source.project.root.getFileHandle('project.yaml')).getFile()).text();
    if (!text && source.example) text = new TextDecoder().decode(await source.readFile('project.yaml'));
    const address = text ? parseManifest(text, source.name).manifest.address : undefined;
    return typeof address === 'string' ? address : undefined;
  } catch { return undefined; }
}

/** `draft` gives the house, its raw data and its text as the document is now; it is asked again on every export. */
export function handbookDialog(draft: () => { house: House; raw: any; text?: string }, done: (message: string) => void, source?: Source | null): void {
  try { draft(); } catch (e) { done(t('Could not export: {n}', { n: (e as Error).message })); return; }
  // which copy is never remembered: it starts at the one that shares least
  let saved: { sections?: string[]; format?: Format } = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { /* none saved */ }

  const radio = (value: Copy, label: string, checked: boolean) => {
    const box = h('input', { type: 'radio', name: 'copy', value }) as HTMLInputElement;
    box.checked = checked;
    return { box, row: h('label', {}, h('span', {}, label), box) };
  };
  const contractor = radio('contractor', t('For a contractor'), true), owner = radio('owner', t('For yourself'), false);
  contractor.box.setAttribute('autofocus', '');
  const secret = h('input', { type: 'checkbox', name: 'include-private' }) as HTMLInputElement;
  const secretRow = h('label', { class: 'sub' }, h('span', {}, t('Include private details: serial numbers, prices, warranty and notes')), secret);
  const omitted = h('p', { class: 'note left-out' }, t('A contractor copy leaves out: {list}.', { list: leftOut(t) }));
  const boxes = SECTION_IDS.map((id) => {
    const box = h('input', { type: 'checkbox', name: 'section', value: id }) as HTMLInputElement;
    box.checked = saved.sections?.includes(id) ?? true;
    return { id, box, row: h('label', {}, h('span', {}, t(NAMES[id])), box) };
  });
  const format = h('select', { name: 'format' }, h('option', { value: 'pdf' }, t('PDF')), h('option', { value: 'html' }, t('Web pages (zip)'))) as HTMLSelectElement;
  format.value = saved.format === 'html' ? 'html' : 'pdf';
  const formatNote = h('p', { class: 'note format-note' });
  const alert = h('p', { role: 'alert' });
  const status = h('div', { role: 'status' });
  const cancel = h('button', { type: 'button' }, t('Cancel'));
  const go = h('button', { type: 'submit', class: 'on' }, t('Export')) as HTMLButtonElement;
  const form = h('form', {},
    h('h2', { id: 'handbook-title' }, t('House handbook')),
    h('p', {}, t('Made from the house as it is now, unsaved changes included.') + (lang === 'en' ? '' : ' ' + t('The handbook itself is written in English.'))),
    h('fieldset', {}, h('legend', {}, t('Which copy')), contractor.row, owner.row, secretRow, omitted),
    h('fieldset', {}, h('legend', {}, t('Sections')), ...boxes.map((b) => b.row)),
    h('label', {}, t('Format'), format), formatNote,
    status, alert,
    h('div', { class: 'acts' }, cancel, go)) as HTMLFormElement;
  const dialog = h('dialog', { class: 'sheet-dialog drawing-set-dialog handbook-dialog', 'aria-labelledby': 'handbook-title' }, form) as HTMLDialogElement;

  const show = () => {
    secretRow.hidden = !owner.box.checked;
    omitted.hidden = !contractor.box.checked;
    formatNote.textContent = format.value === 'pdf' ? t('One file with the plans and tables. Photos and manuals are only in the web pages.')
      : t('Unzip and open index.html. Works without a connection.');
  };
  // a changed choice makes the last export's messages stale
  const stale = () => { alert.textContent = ''; status.replaceChildren(); cancel.textContent = t('Cancel'); show(); };
  form.onchange = stale;
  show();

  form.onsubmit = async (event) => {
    event.preventDefault();
    stale();
    const sections = boxes.filter((b) => b.box.checked).map((b) => b.id);
    if (!sections.length) { alert.textContent = t('Choose at least one section.'); return; }
    const copy: Copy = owner.box.checked ? 'owner' : 'contractor', includePrivate = copy === 'owner' && secret.checked;
    const kind = format.value as Format;
    try { localStorage.setItem(KEY, JSON.stringify({ sections, format: kind })); } catch { /* private mode */ }
    go.disabled = true;
    status.append(h('p', {}, t('Making the handbook…')));
    try {
      const notes: string[] = [];
      let records: Records = {};
      if (source) {
        // a file that cannot be read stops the export: a handbook without them would look complete
        const found = await recordsFor(source);
        if (found && 'store' in found) records = await found.store.load();
        else if (found) notes.push(t('Notes about your things are not in it: open the house’s folder to include them.'));
      }
      const now = draft();
      const renovations: { name: string; r: Renovation }[] = [];
      if (sections.includes('renovation') && source) {
        const alts: Alternative[] = await readAlternatives(source).then((r) => r.alts).catch(() => []);
        for (const alt of alts) {
          if (alt.adopted) continue;
          const plan = phasePlan(now.text ?? '', alt);
          if ('renovation' in plan) renovations.push({ name: alt.name, r: plan.renovation });
          else notes.push(t('Renovation {name} cannot be shown and is left out.', { name: alt.name }));
        }
      }
      const address = typeof now.raw?._address === 'string' ? now.raw._address : await projectAddress(source);
      const out = await handbookBundle({ house: now.house, raw: now.raw, records, renovations, sections, copy, format: kind, includePrivate, address,
        readFile: source?.readFile ?? (async (p) => { throw new Error(p); }) });
      if (!dialog.isConnected) return;       // closed while it was being made: nothing is saved
      downloadBytes(out.name, out.bytes, out.type);
      const message = t('Exported {name}', { name: out.name });
      if (out.missing.length) notes.push(t('Could not read, so left out: {list}', { list: out.missing.join(', ') }));
      if (includePrivate && out.privateLeft.length) notes.push(t('The editor does not read private files, so they are not in it.'));
      if (!notes.length) { dialog.close(); done(message); return; }
      status.replaceChildren(h('p', {}, message), h('ul', {}, ...notes.map((n) => h('li', {}, n))));
      cancel.textContent = t('Close');
    } catch (e) {
      status.replaceChildren();
      alert.textContent = t('Could not export: {n}', { n: (e as Error).message });
    } finally { go.disabled = false; }
  };
  cancel.onclick = () => dialog.close();
  dialog.onkeydown = (event) => event.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

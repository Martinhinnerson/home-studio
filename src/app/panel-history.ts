// The inspector's "Installation history" and "Where the measurements come from" sections (#430), and the house's
// short summary of the latter. All folded until opened. Each change is one edit: one undo step.
import { perState } from './per-state.ts';
import { askYes } from './ask-dialog.ts';
import { confidenceReport, type Metric } from '../core/confidence.ts';
import type { ProvenanceKind } from '../core/certainty-format.ts';
import { currentIndex, isInstallDate, isOpen, pendingIndex, srcOf, UNKNOWN_DATE, type Install } from '../core/installs.ts';
import type { HouseDocument, Path } from './document.ts';
import type { Editor, Selection } from './editor.ts';
import { mountHaField } from './ha-picker.ts';
import { addEarlier, applyList, applyReplacement, cancelReplacement, checkReplacement, correct, devicePlace, entriesAt, linkChange, linkWarning, readEntry, removeAt, type Entry, type Replacement } from './install-logic.ts';
import { provenanceRows, provenanceTarget, setProvenance, type Target } from './provenance-logic.ts';
import { t, tn } from './i18n.ts';
import { h } from './panel.ts';
import { collapsible } from './panel-layout.ts';

/** A section folded until opened; how it was left is remembered (#336). */
export function folded(id: string, title: string): HTMLDetailsElement {
  const el = collapsible(h('details', { class: 'history-sec', 'data-history': id }) as HTMLDetailsElement, `history:${id}`);
  el.append(h('summary', {}, title));
  return el;
}

function button(text: string, act: string, fn: () => void): HTMLButtonElement {
  const b = h('button', { type: 'button', 'data-act': act }, text) as HTMLButtonElement;
  b.onclick = fn;
  return b;
}

// ---- installation history -----------------------------------------------------------------------------------------

type Mode = 'replace' | 'earlier' | 'edit';
/** The open form: kept here, so what is typed survives the panel being drawn again. */
let form: { doc: HouseDocument; place: string; mode: Mode; index: number; fields: Entry; linkNow: boolean; error: string } | null = null;
const blank = (): Entry => ({ entity: '', device: '', from: '', to: '', note: '' });

const day = (d: string | undefined) => (!d || d === UNKNOWN_DATE ? t('date not known') : d);
const when = (i: Install) => (isOpen(i) ? t('since {d}', { d: day(i.from) })
  : !i.from && i.to === UNKNOWN_DATE ? t('dates not known') : t('{a} to {b}', { a: day(i.from), b: day(i.to) }));
const nameOf = (i: Install) => (i.device ? `${i.device} (${i.entity})` : i.entity);

export function installSection(ed: Editor, s: Selection, redraw: () => void): HTMLElement | null {
  const doc = ed.doc!, path = devicePlace(doc, s.path, s.kind);
  if (!path) return null;
  const list = entriesAt(doc, path), now = currentIndex(list), waiting = pendingIndex(list);
  const place = srcOf(ed.raw, path);
  if (form && (form.place !== place || form.doc !== doc)) form = null;
  const el = folded('installs', t('Installation history'));

  /** Ask when the link changes, then one edit. */
  const run = async (change: (d: HouseDocument) => void): Promise<boolean> => {
    let warning: string | null;
    try { warning = linkWarning(linkChange(doc, path, change)); } catch (e) { ed.toast((e as Error).message); return false; }
    if (warning && !await askYes(warning, t('OK'))) return false;
    const was = form;
    form = null;
    if (ed.edit(change)) return true;
    form = was;
    return false;
  };
  const open = (mode: Mode, index = -1) => {
    const i = list[index];
    form = { doc, place, mode, index, linkNow: false, error: '', fields: i ? { entity: i.entity, device: i.device ?? '', from: i.from ?? '', to: i.to === UNKNOWN_DATE ? '' : i.to ?? '', note: i.note ?? '' } : blank() };
    redraw();
    document.getElementById('install-entity')?.focus();
  };
  const entry = (i: Install, k: number) => {
    const row = h('li', { 'data-entry': String(k) }, h('div', { class: 'who' }, nameOf(i)), h('div', { class: 'when' }, k === waiting ? t('replacement from {d}, not confirmed', { d: day(i.from) }) : when(i)));
    if (i.note) row.append(h('div', { class: 'when' }, i.note));
    row.append(h('div', { class: 'acts' }, button(t('Correct…'), 'correct', () => open('edit', k)),
      button(t('Remove'), 'remove', () => { run((d) => applyList(d, path, removeAt(list, k))); })));
    return row;
  };

  if (now < 0 && waiting < 0) el.append(h('p', { class: 'now' }, t('No device here now.')));
  if (now >= 0) el.append(h('h5', {}, t('There now')), h('ul', {}, entry(list[now]!, now)));
  if (waiting >= 0) {
    const w = h('ul', { 'data-waiting': '' }, entry(list[waiting]!, waiting));
    el.append(h('h5', {}, t('Waiting for confirmation')), h('p', { class: 'now' }, t('Nothing is linked here until you confirm the new device.')), w,
      h('div', { class: 'acts' },
        button(t('Confirm and link'), 'confirm', () => { run((d) => applyList(d, path, list.map((i, k) => { if (k !== waiting) return i; const { confirmed: _, ...rest } = i; return rest; }))); }),
        button(t('Cancel replacement'), 'cancel-replacement', () => { run((d) => applyList(d, path, cancelReplacement(list))); })));
  }
  const before = list.map((i, k) => [i, k] as const).filter(([, k]) => k !== now && k !== waiting).reverse();
  if (before.length) el.append(h('h5', {}, t('Before')), h('ul', {}, ...before.map(([i, k]) => entry(i, k))));

  if (!form) {
    el.append(h('div', { class: 'acts' }, button(t('Replace device…'), 'replace', () => open('replace')), button(t('Add an earlier one…'), 'earlier', () => open('earlier'))));
    return el;
  }

  const f = form, closed = f.mode === 'earlier' || (f.mode === 'edit' && !isOpen(list[f.index]!));
  const box = h('form', { 'data-install-form': f.mode }) as HTMLFormElement;
  box.noValidate = true;
  box.append(h('h5', {}, f.mode === 'replace' ? t('Replace device') : f.mode === 'earlier' ? t('An earlier device') : t('Correct an entry')));
  const field = (key: keyof Entry, label: string, placeholder = '') => {
    const input = h('input', { type: 'text', id: `install-${key}`, name: key, placeholder, value: f.fields[key], autocomplete: 'off' }) as HTMLInputElement;
    input.oninput = input.onblur = () => { f.fields[key] = input.value; };
    box.append(h('label', { for: input.id }, label), input);
    return input;
  };
  const entity = field('entity', f.mode === 'replace' ? t('New entity') : t('Entity'), t('domain') + '.…');
  entity.addEventListener('focus', () => { if (mountHaField(entity, () => ed.raw, [...path, 'entity'])) entity.dispatchEvent(new FocusEvent('focus')); }, { once: true });
  field('device', t('What it is (optional)'));
  const dates = t('2026, 2026-03 or 2026-03-02');
  field('from', f.mode === 'replace' ? t('Replaced on (empty: not known)') : t('Installed (empty: not known)'), dates);
  if (closed) field('to', t('Removed (empty: not known)'), dates);
  field('note', t('Note'));
  if (f.mode === 'replace') {
    const c = h('input', { type: 'checkbox', id: 'install-link' }) as HTMLInputElement;
    c.checked = f.linkNow;
    c.onchange = () => { f.linkNow = c.checked; };
    box.append(h('label', { class: 'check' }, c, t('It is already in place: link it now')));
  }
  const error = h('div', { class: 'err', role: 'alert' }, f.error);
  box.append(error, h('div', { class: 'acts' }, h('button', { type: 'submit' }, t('Save')), button(t('Cancel'), 'cancel', () => { form = null; redraw(); })));
  box.addEventListener('keydown', (e) => { if (e.key !== 'Escape' || e.defaultPrevented) return; e.preventDefault(); e.stopPropagation(); form = null; redraw(); });
  box.onsubmit = (e) => {
    e.preventDefault();
    for (const i of box.querySelectorAll<HTMLInputElement>('input[type=text]')) f.fields[i.name as keyof Entry] = i.value;
    const refuse = (message: string) => { error.textContent = f.error = message; };
    if (f.mode === 'replace') {
      const r: Replacement = { entity: f.fields.entity, device: f.fields.device, date: f.fields.from, note: f.fields.note, linkNow: f.linkNow };
      const why = checkReplacement(list, r);
      if (why) return refuse(why);
      run((d) => applyReplacement(d, path, r));
    } else {
      const read = readEntry(f.fields, closed);
      if (!read.ok) return refuse(read.message);
      const next = f.mode === 'earlier' ? addEarlier(list, read.value) : correct(list, f.index, read.value);
      run((d) => applyList(d, path, next));
    }
  };
  el.append(box);
  return el;
}

/** The plain Entity field cannot change a place that keeps a history (the history decides the link). */
export function historyOwns(ed: Editor, path: Path): boolean {
  if (path.at(-1) !== 'entity') return false;
  const owner: any = ed.doc?.get(path.slice(0, -1));
  return Array.isArray(owner?.installs) && owner.installs.length > 0;
}

// ---- where the measurements come from -----------------------------------------------------------------------------

const SOURCES: Record<ProvenanceKind, string> = {
  confirmed: t('Confirmed|source'), measured: t('Measured|source'), imported: t('Imported|source'), specified: t('Specified|source'),
  estimated: t('Estimated|source'), calculated: t('Calculated|source'), live: t('From Home Assistant|source'),
};
export const QUANTITY: Record<string, string> = {
  length: t('Length'), height: t('Height'), thickness: t('Thickness'), position: t('Position'), angle: t('Angle|measure'),
  width: t('Width'), sill: t('Sill'), offset: t('Place along wall'), z: t('Floor level'), size: t('Size'), area: t('Area'), rot: t('Direction|measure'),
};

function sourceRows(ed: Editor, target: Target): HTMLElement[] {
  const value = ed.doc!.get(target.path), prefix = `source-${target.path.join('-')}`;
  return provenanceRows(value, target.kind).map((r) => {
    const name = QUANTITY[r.q] ?? r.q;
    const set = (p: typeof r.source) => ed.edit((d) => setProvenance(d, target, r.q, p));
    const select = h('select', { id: `${prefix}-${r.q}`, 'aria-label': t('{q}: source', { q: name }) }) as HTMLSelectElement;
    select.append(...r.choices.map((k) => h('option', { value: k }, SOURCES[k])));
    select.value = r.source.kind;
    select.onchange = () => set({ kind: select.value as ProvenanceKind });   // the old date and source were about the old kind
    const date = h('input', { type: 'text', id: `${prefix}-${r.q}-date`, value: r.source.date ?? '', placeholder: t('date, like 2026-03-02'), 'aria-label': t('{q}: date', { q: name }) }) as HTMLInputElement;
    date.onchange = () => {
      const d = date.value.trim();
      if (d && !(d.length === 10 && isInstallDate(d))) { date.value = r.source.date ?? ''; return ed.toast(t('Write the whole date, like 2026-03-02.')); }
      set({ ...r.source, date: d || undefined });
    };
    const row = h('div', { class: 'source-row', 'data-quantity': r.q }, h('label', { for: select.id }, name), select);
    if (r.source.date || !['estimated', 'calculated'].includes(r.source.kind)) row.append(date);   // a guess has no date to ask for
    if (r.source.source) row.append(h('small', {}, r.source.source));
    if (r.confirmed) row.append(h('small', {}, t('Confirmed: the value is locked.')));
    return row;
  });
}

export function provenanceSection(ed: Editor, s: Selection): HTMLElement | null {
  const target = provenanceTarget(ed.doc!, s.path, s.kind);
  if (!target) return null;
  const el = folded('sources', t('Where the measurements come from'));
  el.append(...sourceRows(ed, target));
  return el;
}

const COUNTED: Record<Metric['id'], string> = {
  'wall-length': t('Wall lengths: {n} of {total} confirmed or measured'), 'wall-height': t('Wall heights: {n} of {total} confirmed or measured'),
  'opening-width': t('Opening widths: {n} of {total} confirmed or measured'), 'opening-height': t('Opening heights: {n} of {total} confirmed or measured'),
};

/** House settings: how much of the house is checked. */
export function houseSources(ed: Editor): HTMLElement | null {
  if (!ed.doc || !ed.raw) return null;
  const el = h('div', { class: 'history-sec', 'data-history': 'house-sources' });
  try {
    const raw = ed.raw, all = perState(raw, 'confidence', () => confidenceReport(raw)).overall;      // once per state of the file (#786)
    for (const m of all) if (m.total) el.append(h('p', { 'data-metric': m.id }, COUNTED[m.id].replace('{n}', String(m.verified)).replace('{total}', String(m.total))));
    const sourced = all.reduce((n, m) => n + m.sourced, 0);
    if (sourced) el.append(h('p', {}, tn(sourced, '{n} of these sizes comes from a drawing, a product sheet or Home Assistant and is not checked on site.', '{n} of these sizes come from a drawing, a product sheet or Home Assistant and are not checked on site.')));
  } catch { return null; }
  return el;
}

/** The House tab: where the shown floor's own measurements come from. */
export function floorSources(ed: Editor, fi: number): HTMLElement | null {
  if (!ed.doc || !ed.raw?.floors?.[fi]) return null;
  const el = folded('floor-sources', t('Where this floor\'s measurements come from'));
  el.append(...sourceRows(ed, { path: ['floors', fi], kind: 'floor' }));
  return el;
}

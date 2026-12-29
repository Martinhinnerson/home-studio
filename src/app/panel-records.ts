// The inspector's "Inventory" and the list in Contents of what is noted and what is due (#461, on core/records.ts #391).
// Everything here is read from and written to the private file beside the house, never the house file: it is not part of
// undo, drafts, exports or the chat. The one edit to the house gives a thing without an `id:` the one it already has,
// so its notes follow it when it is renamed.
import { askYes } from './ask-dialog.ts';
import { dueList, instanceInfo, type Due } from '../core/inventory.ts';
import { orphans, type ObjectRecord, type Records } from '../core/records.ts';
import type { Editor, Selection } from './editor.ts';
import type { Source } from './files.ts';
import { kindName } from './hidden-draw.ts';
import { hiddenLayer } from './hidden-layer.ts';
import { elements, showOne } from './find-select.ts';
import { t, tn } from './i18n.ts';
import { h } from './panel.ts';
import { folded } from './panel-history.ts';
import { fromFields, isEmpty, KEYS, shared, today, toFields, webLink, type Fields, type Key } from './records-form.ts';
import { Changed, recordsFor, type RecordStore } from './records-store.ts';

interface State { store?: RecordStore; why?: string; records: Records; status: 'loading' | 'ready' | 'none' | 'error'; error: string }
const states = new WeakMap<Source, State>();
interface Form { source: Source; id: string; mode: 'edit' | 'service'; base: ObjectRecord | null; fields: Fields; secret: boolean; date: string; note: string; error: string; busy: boolean }
let form: Form | null = null;

const button = (text: string, act: string, fn: () => void) => { const b = h('button', { type: 'button', 'data-act': act }, text) as HTMLButtonElement; b.onclick = fn; return b; };
const none: Source = { name: '', label: '', readFile: async () => { throw new Error('no file'); } };

function stateOf(ed: Editor, redraw: () => void): State {
  const source = ed.source ?? none;
  let st = states.get(source);
  if (!st) { st = { records: {}, status: 'loading', error: '' }; states.set(source, st); void load(ed, source, st, redraw); }
  return st;
}
async function load(ed: Editor, source: Source, st: State, redraw: () => void): Promise<void> {
  try {
    if (!st.store) {
      const r = await recordsFor(source);
      if (r && 'store' in r) st.store = r.store; else st.why = r?.why;
    }
    if (st.store) { st.records = await st.store.load(); st.status = 'ready'; } else st.status = 'none';
    st.error = '';
  } catch (e) { st.status = 'error'; st.error = (e as Error).message; }
  if ((ed.source ?? none) === source) redraw();
}

const NAMES: Record<Exclude<Key, 'unit'>, () => string> = {
  maker: () => t('Maker'), model: () => t('Model'), size: () => t('Size from the maker (m)'), installed: () => t('Installed on'), manuals: () => t('Manuals, one per line'),
  serial: () => t('Serial number'), date: () => t('Bought on'), shop: () => t('Bought from'), price: () => t('Price'), currency: () => t('Currency'),
  warranty_until: () => t('Warranty until'), every: () => t('Service every'), spares: () => t('Spare parts, one per line'), notes: () => t('Notes'),
};
const UNITS: [string, () => string][] = [['d', () => t('days')], ['w', () => t('weeks')], ['m', () => t('months')], ['y', () => t('years')]];
const DATES: Key[] = ['installed', 'date', 'warranty_until'], LONG: Key[] = ['manuals', 'spares', 'notes'];

const dueText = (d: Due) => (d.kind === 'warranty' ? (d.days === 0 ? t('warranty ends today') : tn(d.days, 'warranty ends in 1 day', 'warranty ends in {n} days'))
  : d.days < 0 ? tn(-d.days, 'service 1 day late', 'service {n} days late') : d.days === 0 ? t('service due today') : tn(d.days, 'service in 1 day', 'service in {n} days'));
/** Each record on its own: one the file has wrong does not hide the others. */
function due(records: Records, within: string, raw?: unknown): Due[] {
  const now = today();
  return Object.entries(records).flatMap(([id, r]) => { try { return dueList({ [id]: r }, now, within, raw); } catch { return []; } }).sort((a, b) => a.date.localeCompare(b.date));
}

/** Gives the thing its present uid as `id:` when it has none. */
function pin(ed: Editor, id: string): boolean {
  const hit = ed.doc!.findItem(id);
  if (!hit || (hit.item?.id !== undefined && hit.item.id !== null && hit.item.id !== '')) return true;
  if (!ed.edit((d) => d.set([...hit.path, 'id'], id))) return false;
  if (!ed.selection) ed.select(ed.selectionFrom({ uid: id }));     // the editor lets go of a thing whose `id:` changes; this is the same one
  return true;
}

export function inventorySection(ed: Editor, s: Selection, redraw: () => void): HTMLElement | null {
  const id = s.uid, source = ed.source ?? none;
  if (!id || s.kind !== 'item') return null;
  try { if (!instanceInfo(ed.raw).has(id)) return null; } catch { return null; }
  const st = stateOf(ed, redraw);
  if (st.status === 'none' && !st.why) return null;                    // the online demo
  const rec: ObjectRecord | null = Object.hasOwn(st.records, id) ? st.records[id]! : null;
  const el = folded('inventory', rec ? t('Inventory · noted') : t('Inventory'));
  if (st.status === 'loading') { el.append(h('p', { class: 'when' }, t('Reading…'))); return el; }
  if (st.status === 'none') { el.append(h('p', { class: 'when' }, st.why!)); return el; }
  if (st.status === 'error') {
    el.append(h('div', { class: 'err', role: 'alert' }, st.error), h('div', { class: 'acts' }, button(t('Try again'), 'reload', () => { st.status = 'loading'; redraw(); void load(ed, source, st, redraw); })));
    return el;
  }
  el.append(h('p', { class: 'private-note' }, '🔒 ' + t('Kept in {file}, not in the house file. It is saved at once and is not part of undo.', { file: st.store!.where })));
  if (form && (form.source !== source || form.id !== id)) form = null;

  const start = (mode: Form['mode']) => {
    form = { source, id, mode, base: rec, fields: toFields(rec ?? {}), secret: rec?.private === true, date: today(), note: '', error: '', busy: false };
    redraw();
    document.getElementById(mode === 'edit' ? 'inv-maker' : 'inv-note')?.focus();
  };
  /** One write; the form stays, with why, when it did not work. */
  const put = async (next: ObjectRecord | null, base: ObjectRecord | null, f: Form | null) => {
    if (f?.busy) return;
    if (f) { f.busy = true; f.error = ''; }
    try {
      if (next && !pin(ed, id)) throw new Error(ed.error || t('The house could not be changed.'));
      st.records = await st.store!.put(id, next, base);
      if (form === f) form = null;
    } catch (e) {
      if (f) f.error = (e as Error).message; else ed.toast((e as Error).message);
      if (e instanceof Changed) {
        try { st.records = await st.store!.load(); } catch { /* the next try says why */ }
        if (f) f.base = Object.hasOwn(st.records, id) ? st.records[id]! : null;
        if (f?.mode === 'edit') { f.fields = toFields(f.base ?? {}); f.secret = f.base?.private === true; }
      }
    } finally { if (f) f.busy = false; }
    redraw();
  };

  if (form?.mode === 'edit') { el.append(editForm(form, redraw, put)); return el; }
  if (!rec) { el.append(h('div', { class: 'acts' }, button(t('Note maker, serial number, warranty…'), 'edit', () => start('edit')))); return el; }

  // --- what is noted ------------------------------------------------------------------------------------------------
  const f = toFields(rec), next = due({ [id]: rec }, '3650d').filter((d) => d.kind === 'service' || d.days <= 90);
  for (const d of next) el.append(h('p', { class: d.days < 0 ? 'late' : 'now', 'data-due': d.kind }, `${d.date}: ${dueText(d)}`));
  const rows = h('dl', { class: 'inv-rows' });
  const row = (k: Key, name: string, ...value: (string | Node)[]) => rows.append(h('dt', {}, name + ' ', shared(rec, k) ? '' : h('span', { class: 'lock', title: t('Private'), role: 'img', 'aria-label': t('Private') }, '🔒')), h('dd', { 'data-field': k }, ...value));
  for (const k of KEYS) {
    if (k === 'unit' || k === 'currency' || !f[k]) continue;
    if (k === 'every') row(k, NAMES.every(), `${f.every} ${UNITS.find(([u]) => u === f.unit)![1]()}`);
    else if (k === 'price') row(k, NAMES.price(), `${f.price} ${f.currency}`.trim());
    else if (k === 'manuals') row(k, t('Manuals'), ...f.manuals.split('\n').map((m) => { const url = webLink(m); return h('div', {}, url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, m) : m); }));
    else if (k === 'spares') row(k, t('Spare parts'), ...f.spares.split('\n').map((x) => h('div', {}, x)));
    else row(k, k === 'size' ? t('Size (m)') : NAMES[k](), f[k]);
  }
  if (rows.childElementCount) el.append(rows);
  if (rec.service?.length) {
    const list = h('ul', { 'data-service': '' });
    rec.service.map((x, i) => [x, i] as const).sort(([a], [b]) => String(b.date).localeCompare(String(a.date))).forEach(([x, i]) => list.append(h('li', {},
      h('div', { class: 'who' }, String(x.note ?? '')), h('div', { class: 'when' }, String(x.date ?? '')),
      h('div', { class: 'acts' }, button(t('Remove'), 'remove-service', () => {
        const { service: _, ...rest } = rec, left = rec.service!.filter((__, k) => k !== i);
        void askYes(t('Remove this service note? This cannot be undone.'), t('Remove'), true).then((ok) => { if (ok) void put({ ...rest, ...(left.length ? { service: left } : {}) }, rec, null); });
      })))));
    el.append(h('h5', {}, t('Service done')), list);
  }
  if (form?.mode === 'service') el.append(serviceForm(form, redraw, put));
  else el.append(h('div', { class: 'acts' }, button(t('Edit…'), 'edit', () => start('edit')), button(t('Service done…'), 'service', () => start('service'))));
  return el;
}

type Put = (next: ObjectRecord | null, base: ObjectRecord | null, f: Form | null) => Promise<void>;

function shell(f: Form, redraw: () => void, submit: () => void): { box: HTMLFormElement; end: (...more: Node[]) => void; refuse: (m: string) => void } {
  const box = h('form', { 'data-inventory-form': f.mode, autocomplete: 'off' }) as HTMLFormElement, error = h('div', { class: 'err', role: 'alert' }, f.error);
  box.noValidate = true;
  const close = () => { form = null; redraw(); };
  box.onsubmit = (e) => { e.preventDefault(); submit(); };
  box.addEventListener('keydown', (e) => { if (e.key !== 'Escape' || e.defaultPrevented) return; e.preventDefault(); e.stopPropagation(); close(); });
  return {
    box, refuse: (m) => { error.textContent = f.error = m; },
    end: (...more) => box.append(error, h('div', { class: 'acts' }, h('button', { type: 'submit' }, t('Save')), button(t('Cancel'), 'cancel', close), ...more)),
  };
}

function editForm(f: Form, redraw: () => void, put: Put): HTMLElement {
  const base = f.base ?? {};
  const { box, end, refuse } = shell(f, redraw, () => {
    const read = fromFields(base, f.fields);
    if (!read.ok) { refuse(read.message); if (read.key) document.getElementById(`inv-${read.key}`)?.focus(); return; }
    const next: ObjectRecord = { ...read.record };
    if (f.secret) next.private = true; else if (next.private) delete next.private;
    if (isEmpty(next) && !f.base) return refuse(t('Nothing is filled in yet.'));
    void put(isEmpty(next) ? null : next, f.base, f);
  });
  const view: ObjectRecord = { ...base, private: f.secret };
  const field = (k: Exclude<Key, 'unit'>): Node[] => {
    const input = h(LONG.includes(k) ? 'textarea' : 'input', { id: `inv-${k}`, ...(LONG.includes(k) ? { rows: '2' } : { type: DATES.includes(k) ? 'date' : 'text' }), ...(k === 'price' || k === 'every' ? { inputmode: 'decimal' } : {}), ...(k === 'size' ? { placeholder: '0.6 × 0.6 × 0.85' } : {}) }) as HTMLInputElement;
    input.value = f.fields[k];
    input.oninput = () => { f.fields[k] = input.value; };
    const label = h('label', { for: input.id }, NAMES[k]());
    if (k !== 'every') return [label, input];
    const unit = h('select', { id: 'inv-unit', 'aria-label': t('Unit of time') }, ...UNITS.map(([v, name]) => h('option', { value: v }, name()))) as HTMLSelectElement;
    unit.value = f.fields.unit;
    unit.onchange = () => { f.fields.unit = unit.value; };
    return [label, h('div', { class: 'pair' }, input, unit)];
  };
  const keys = KEYS.filter((k): k is Exclude<Key, 'unit'> => k !== 'unit'), open = keys.filter((k) => shared(view, k)), closed = keys.filter((k) => !shared(view, k));
  const group = (name: string, title: string, list: Exclude<Key, 'unit'>[]) => { if (list.length) box.append(h('fieldset', { 'data-group': name }, h('legend', {}, title), ...list.flatMap(field))); };
  group('shared', t('May be included in exports'), open);
  group('private', '🔒 ' + t('Private: not included in exports'), closed);
  const secret = h('input', { type: 'checkbox', id: 'inv-secret' }) as HTMLInputElement;
  secret.checked = f.secret;
  secret.onchange = () => { f.secret = secret.checked; redraw(); document.getElementById('inv-secret')?.focus(); };
  box.append(h('label', { class: 'check' }, secret, t('Keep everything about this private')));
  end(...(f.base ? [button(t('Remove all…'), 'remove', () => { void askYes(t('Remove everything noted about this? This cannot be undone.'), t('Remove'), true).then((ok) => { if (ok) void put(null, f.base, f); }); })] : []));
  return box;
}

function serviceForm(f: Form, redraw: () => void, put: Put): HTMLElement {
  const { box, end, refuse } = shell(f, redraw, () => {
    if (!/^\d{4}-\d\d-\d\d$/.test(f.date)) return refuse(t('Choose the date.'));
    if (!f.note.trim()) return refuse(t('Write what was done.'));
    const base = f.base ?? {};
    void put({ ...base, service: [...(base.service ?? []), { date: f.date, note: f.note.trim() }] }, f.base, f);
  });
  const date = h('input', { type: 'date', id: 'inv-service-date' }) as HTMLInputElement, note = h('input', { type: 'text', id: 'inv-note' }) as HTMLInputElement;
  date.value = f.date; note.value = f.note;
  date.oninput = () => { f.date = date.value; };
  note.oninput = () => { f.note = note.value; };
  box.append(h('label', { for: date.id }, t('Date')), date, h('label', { for: note.id }, t('What was done')), note);
  end();
  return box;
}

/** Contents: what is due within 90 days, everything noted, and notes whose thing is gone. */
export function inventoryOverview(ed: Editor, redraw: () => void): HTMLElement | null {
  const st = stateOf(ed, redraw);
  if (st.status === 'none' || st.status === 'loading') return null;
  if (st.status === 'error') { const el = folded('inventory-list', t('Inventory')); el.append(h('div', { class: 'err' }, st.error)); return el; }
  if (!Object.keys(st.records).length) return null;
  const walls = hiddenLayer(ed), inWalls = walls?.noted(st.records) ?? [];
  let info: ReturnType<typeof instanceInfo>, gone: string[];
  try { info = instanceInfo(ed.raw); gone = orphans(st.records, ed.raw); } catch { return null; }
  const soon = due(st.records, '90d', ed.raw), here = Object.keys(st.records).filter((id) => info.has(id));
  const el = folded('inventory-list', soon.length ? t('Inventory · {n} due', { n: soon.length }) : t('Inventory'));
  const row = (id: string, detail: string, late = false) => {
    const b = h('button', { type: 'button', class: 'rel-row', 'data-id': id }, h('span', {}, info.get(id)!.name), h('small', late ? { class: 'late' } : {}, detail));
    b.onclick = () => { const e = elements(ed)?.els.find((x) => x.id === id); if (e) showOne(ed, e); };
    return b;
  };
  if (soon.length) el.append(h('h5', {}, t('Due within 90 days')), ...soon.map((d) => row(d.id, `${d.date} · ${dueText(d)}`, d.days < 0)));
  if (here.length) {
    el.append(h('h5', {}, t('Noted') + ' · ' + here.length), ...here.sort((a, b) => info.get(a)!.name.localeCompare(info.get(b)!.name)).map((id) => row(id, [st.records[id]!.maker, st.records[id]!.model].filter(Boolean).join(' '))));
  }
  if (inWalls.length) {      // runs in the walls (#268): their photos and receipts
    el.append(h('h5', {}, t('In the walls') + ' · ' + inWalls.length));
    for (const r of inWalls) {
      const what = [r.photos ? tn(r.photos, '1 photo', '{n} photos') : '', r.receipts ? tn(r.receipts, '1 receipt', '{n} receipts') : ''].filter(Boolean).join(', ');
      const b = h('button', { type: 'button', class: 'rel-row', 'data-run': r.id }, h('span', {}, `${kindName(r.kind)} (${r.id})`), h('small', {}, what));
      b.onclick = () => { walls!.set(true); walls!.select(r.id); };
      el.append(b);
    }
  }
  if (gone.length) {
    el.append(h('h5', {}, t('No longer in the house') + ' · ' + gone.length));
    for (const id of gone) {
      const r = st.records[id]!;
      el.append(h('div', { class: 'missing-row', 'data-gone': id }, h('span', { class: 'who' }, [r.maker, r.model].filter(Boolean).join(' ') || id), button(t('Remove'), 'remove-gone', async () => {
        if (!await askYes(t('Remove everything noted about this? This cannot be undone.'), t('Remove'), true)) return;
        st.store!.put(id, null, r).then((all) => { st.records = all; }, async (e) => { ed.toast((e as Error).message); if (e instanceof Changed) st.records = await st.store!.load().catch(() => st.records); }).finally(redraw);
      })));
    }
  }
  return el;
}

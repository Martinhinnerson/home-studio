// The "Kitchen run" section of a selected kitchen cabinet (#945), the editor side of the kitchen builder (#939): swap
// its kind for another of its row, a standard or typed width, move it left or right along the run, add a cabinet
// beside it, take it out, and what the run consists of (core/kitchen-run.ts kitchenParts), with the worktop and plinth
// lengths. A loose cabinet can start a run. Every change is a kitchen.* command, one undo step.
import { fieldUnit, showLength } from '../core/display-units.ts';
import { kitchenParts, kitchenPartsText, kitchenRuns, rowOf, RUN_UNITS, RUN_WIDTHS, type KitchenRun } from '../core/kitchen-run.ts';
import type { KitchenUnitName } from '../geom/kitchen-unit.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, numberField, type Refusal } from './controls.ts';
import type { Editor, Selection } from './editor.ts';
import { fmt } from './inspector.ts';
import { msg, t } from './i18n.ts';
import { startRun } from './kitchen-join.ts';

/** What each kind of cabinet is called (the card names, lang/sv.ts). */
export const UNIT_LABELS: Record<string, string> = {
  base_door: msg('Base cabinet, door'), base_drawers: msg('Base cabinet, drawers'), base_oven: msg('Base cabinet, oven'),
  base_dishwasher: msg('Built-in dishwasher, cabinet front'), base_pullout: msg('Base cabinet, narrow pull-out'), base_corner: msg('Base corner cabinet'),
  base_open: msg('Base cabinet, open shelves'), wall_door: msg('Wall cabinet, door'), wall_glass: msg('Wall cabinet, glass doors'),
  wall_open: msg('Wall cabinet, open shelves'), wall_corner: msg('Wall corner cabinet'), wall_hood: msg('Wall cabinet with cooker hood'),
  tall_larder: msg('Tall cabinet, larder'), tall_fridge: msg('Tall cabinet with fridge and freezer'), tall_oven: msg('Tall cabinet with oven and microwave'),
  panel: msg('Cover panel'),
};
export const unitLabel = (unit: string) => t(UNIT_LABELS[unit] ?? unit);
/** A name given after the old kind (its card's name, in English or the user's language, and maybe a number) follows a kind swap; a name of the user's own stays. */
export function swappedName(name: unknown, from: string, to: string): { name?: string } {
  if (typeof name !== 'string' || !UNIT_LABELS[from] || !UNIT_LABELS[to]) return {};
  for (const old of new Set([UNIT_LABELS[from]!, unitLabel(from)])) {
    if (name === old || name.startsWith(old + ' ') && /^\d+$/.test(name.slice(old.length + 1))) return { name: unitLabel(to) + name.slice(old.length) };
  }
  return {};
}
/** The kinds a cabinet of `unit`'s row can become. */
export const kindsOfRow = (unit: string): KitchenUnitName[] => RUN_UNITS.filter((u) => rowOf(u) === rowOf(unit));
const cm = (m: number) => `${Math.round(m * 1000) / 10}`;

type Row = (label: string, ...controls: (Node | string)[]) => HTMLElement;
type Add = (title: string, ...rows: (HTMLElement | null | false)[]) => void;

const el = (tag: string, cls: string, text = '', data?: string): HTMLElement => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  if (data) e.dataset[data] = '';
  return e;
};
const button = (text: string, act: string, run: () => void, title = ''): HTMLButtonElement => {
  const b = el('button', '', text) as HTMLButtonElement;
  b.type = 'button';
  b.dataset.kitchen = act;
  if (title) b.title = title;
  b.onclick = run;
  return b;
};

/** Adds the section when `s` is a kitchen cabinet on a floor (not a loose worktop or plinth). */
export function kitchenRunSection(ed: Editor, s: Selection, v: any, add: Add, row: Row): void {
  const p = s.path;
  if (v?.type !== 'kitchen_unit' || !s.uid || p[0] !== 'floors' || p[2] !== 'furniture' || typeof p[1] !== 'number' || typeof p[3] !== 'number') return;
  if (!(RUN_UNITS as readonly unknown[]).includes(v.unit ?? 'base_door')) return;
  const fi = p[1], i = p[3];
  const done = (ok: boolean) => { if (!ok && ed.refusal) ed.toast(ed.refusal); return ok; };
  const command = (c: Record<string, unknown>): Refusal | undefined => editRefusal(ed, ed.edit((d) => { applyCommands(d, [c as unknown as EditCommand]); }));

  const run = typeof v.run === 'string' ? kitchenRuns(ed.raw).find((r) => r.fi === fi && r.name === v.run) : undefined;
  if (!run) {
    const start = button(t('Start a kitchen run here'), 'start', () => {
      done(ed.edit((d) => { startRun(d, fi, [s.uid!]); }));
    }, t('Make this cabinet the first of a kitchen run, against the wall behind it: cabinets added beside it stand side by side, with one worktop and plinth'));
    const a = el('div', 'actions kitchen-actions');
    a.append(start);
    add(t('Kitchen run'), el('div', 'sub', t('This cabinet stands on its own.')), a);
    return;
  }
  const u = [...run.floorRow, ...run.wallRow].find((x) => x.i === i);
  if (!u) return;
  const units = rowOf(u.unit) === 'floor' ? run.floorRow : run.wallRow, pos = units.indexOf(u);

  // kind
  const kind = document.createElement('select');
  kind.id = 'kitchen-run-kind';
  kind.append(...kindsOfRow(u.unit).map((k) => new Option(unitLabel(k), k)));
  kind.value = u.unit;
  kind.onchange = () => { if (kind.value !== u.unit) command({ op: 'kitchen.set', id: s.uid, unit: kind.value, ...swappedName(v.name, u.unit, kind.value) }); };

  // width: the standard ones, and any typed
  const seg = el('span', 'seg kitchen-widths');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', t('Standard widths'));
  for (const w of RUN_WIDTHS) {
    const on = Math.abs(w - u.w) < 0.0005, b = button(cm(w), `w-${cm(w)}`, () => { if (!on) command({ op: 'kitchen.set', id: s.uid, w }); });
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    seg.append(b);
  }
  const typed = numberField({ unit: 'm', id: 'kitchen-run-width', label: t('Other width'), value: fmt(u.w), required: true, min: 0.01, max: 1.5,
    commit: (n) => (n === null || Math.abs(n - u.w) < 5e-4 ? undefined : command({ op: 'kitchen.set', id: s.uid, w: n })) });
  const unit = el('span', 'unit');
  unit.append(typed.input, el('i', '', fieldUnit()));

  // place in the row
  const left = button(t('◀ Move left'), 'left', () => command({ op: 'kitchen.move', id: s.uid, by: -1 }), t('One place to the left, seen from the front; the others close up'));
  const right = button(t('Move right ▶'), 'right', () => command({ op: 'kitchen.move', id: s.uid, by: 1 }), t('One place to the right, seen from the front; the others close up'));
  left.disabled = pos === 0;
  right.disabled = pos === units.length - 1;
  const addAt = (place: number) => {
    let id = '';
    if (done(ed.edit((d) => { id = String(applyCommands(d, [{ op: 'kitchen.add', run: run.name, floor: run.floor, unit: rowOf(u.unit) === 'floor' ? 'base_door' : 'wall_door', w: 0.6, index: place } as unknown as EditCommand])[0]?.id ?? ''); })) && id) {
      ed.select(ed.selectionFrom({ uid: id }));
    }
  };
  const addLeft = button(t('+ Cabinet left'), 'add-left', () => addAt(pos + 1));
  const addRight = button(t('+ Cabinet right'), 'add-right', () => addAt(pos + 2));
  const next = units[pos + 1] ?? units[pos - 1];
  const remove = button(t('Remove from run'), 'remove', () => {
    if (done(ed.edit((d) => { applyCommands(d, [{ op: 'kitchen.remove', id: s.uid } as unknown as EditCommand]); }))) ed.select(next ? ed.selectionFrom({ uid: next.uid }) : null);
  }, t('Take this cabinet away; the ones to its right close the gap'));
  remove.classList.add('danger');

  const where = el('span', 'ro', t('{n} of {of}, {row}', { n: pos + 1, of: units.length, row: rowOf(u.unit) === 'floor' ? t('floor row') : t('wall row') }));
  where.id = 'kitchen-run-place';
  const actions = (...b: HTMLElement[]) => { const a = el('div', 'actions kitchen-actions'); a.append(...b); return a; };
  add(t('Kitchen run') + ` · ${run.name}`,
    row(t('Kind'), kind),
    row(t('Width'), seg),
    row(t('Other width'), unit, typed.nodes.at(-1)!),
    row(t('Place|in a row'), where),
    actions(left, right, addLeft, addRight),
    actions(remove));
  add(t('Parts list'), ...partsRows(ed, run, row));
}

/** What the run consists of: its length, the worktop and plinth, the cabinets counted and what is off. */
function partsRows(ed: Editor, run: KitchenRun, row: Row): HTMLElement[] {
  const parts = kitchenParts(ed.raw, run);
  const figure = (id: string, label: string, text: string) => { const e = el('span', 'ro', text); e.id = id; return row(label, e); };
  const pieces = (n: number, lengths: number[]) => (n > 1 ? ` (${t('{n} pieces|parts', { n })}: ${lengths.map((x) => showLength(x)).join(' + ')})` : '');
  const list = el('ul', 'kitchen-parts');
  list.id = 'kitchen-parts';
  for (const c of parts.counts) {
    const li = el('li', '', `${c.n} × ${unitLabel(c.unit)} · ${cm(c.w)} cm`);
    li.dataset.unit = c.unit;
    list.append(li);
  }
  const odd = parts.cabinets.filter((c) => !c.standard).length;
  const offLine = parts.notes.some((n) => n.includes('out of line'));
  const copy = button(t('Copy parts list'), 'copy', () => {
    void navigator.clipboard?.writeText(kitchenPartsText(parts)).then(() => ed.toast(t('Parts list copied'))).catch(() => ed.toast(t('Could not copy')));
  });
  const lineUp = button(t('Line them up'), 'layout', () => {
    if (!ed.edit((d) => { applyCommands(d, [{ op: 'kitchen.layout', run: run.name, floor: run.floor } as unknown as EditCommand]); }) && ed.refusal) ed.toast(ed.refusal);
  });
  const out: (HTMLElement | null)[] = [
    figure('kitchen-run-length', t('Length'), showLength(parts.length)),
    parts.wallLength ? figure('kitchen-run-wall-length', t('Wall cabinets'), showLength(parts.wallLength)) : null,
    figure('kitchen-run-worktop', t('Worktop'), parts.worktopLength ? showLength(parts.worktopLength) + pieces(parts.worktop.length, parts.worktop.map((x) => x.length)) : t('None')),
    figure('kitchen-run-plinth', t('Plinth'), parts.plinthLength ? showLength(parts.plinthLength) + pieces(parts.plinth.length, parts.plinth.map((x) => x.length)) : t('None')),
    list,
    odd ? el('div', 'sub', odd === 1 ? t('1 cabinet is not a standard width.') : t('{n} cabinets are not a standard width.', { n: odd }), 'kitchenNote') : null,
    offLine ? el('div', 'err', t('Some cabinets are out of line with the run.'), 'kitchenNote') : null,
    (() => { const a = el('div', 'actions kitchen-actions'); a.append(...(offLine ? [lineUp] : []), copy); return a; })(),
  ];
  return out.filter((x): x is HTMLElement => !!x);
}

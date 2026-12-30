// The "Kitchen run" section of a selected kitchen cabinet (#945), the editor side of the kitchen builder (#939): swap
// its kind for another of its row, a standard or typed width, move it left or right along the run, add a cabinet
// beside it, turn the run round a corner of the room at either end (#944), take it out, and what the run consists of (core/kitchen-run.ts kitchenParts), with the worktop and plinth
// lengths. A loose cabinet can start a run. Every change is a kitchen.* command, one undo step.
import { fieldUnit, showLength } from '../core/display-units.ts';
import { kitchenParts, kitchenPartsText, kitchenRuns, rowOf, RUN_UNITS, RUN_WIDTHS, type KitchenRun, type Stretch } from '../core/kitchen-run.ts';
import { CORNER_SIZES, cornerKind, isCorner, type CornerKind, type KitchenUnitName } from '../geom/kitchen-unit.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, numberField, type Refusal } from './controls.ts';
import type { Editor, Selection } from './editor.ts';
import { fmt } from './inspector.ts';
import { msg, t } from './i18n.ts';
import { cornerDone, cornerRefusal } from './kitchen-corner-text.ts';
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
/** The kinds a cabinet of `unit`'s row can become; a wall corner cabinet comes with the base one (#944). */
export const kindsOfRow = (unit: string): KitchenUnitName[] => (unit === 'wall_corner' ? [unit] : RUN_UNITS.filter((u) => rowOf(u) === rowOf(unit) && u !== 'wall_corner'));
export const CORNER_LABELS: Record<CornerKind, string> = { square: msg('Two fronts|corner cabinet'), diagonal: msg('One across|corner cabinet'), blind: msg('Blind|corner cabinet') };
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
  const done = (ok: boolean) => { if (!ok && ed.refusal) ed.toast(cornerRefusal(ed.refusal)); return ok; };
  const command = (c: Record<string, unknown>): Refusal | undefined => { const why = editRefusal(ed, ed.edit((d) => { applyCommands(d, [c as unknown as EditCommand]); })); return typeof why === 'string' ? cornerRefusal(why) : why; };

  /** A command that turns the run: the cabinet it is about is selected, and what else happened is said. */
  const turn = (c: Record<string, unknown>) => {
    let change: Record<string, unknown> | undefined;
    if (!done(ed.edit((d) => { change = applyCommands(d, [c as unknown as EditCommand])[0] as unknown as Record<string, unknown>; }))) return;
    if (change?.id) ed.select(ed.selectionFrom({ uid: String(change.id) }));
    const said = cornerDone(change);
    if (said) ed.toast(said);
  };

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
  kind.onchange = () => { if (kind.value !== u.unit && !done(!command({ op: 'kitchen.set', id: s.uid, unit: kind.value, ...swappedName(v.name, u.unit, kind.value) }))) kind.value = u.unit; };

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
  const buttons = (label: string, list: { text: string; act: string; on: boolean; run: () => void }[]) => {
    const g = el('span', 'seg kitchen-widths');
    g.setAttribute('role', 'group');
    g.setAttribute('aria-label', label);
    for (const x of list) {
      const b = button(x.text, x.act, () => { if (!x.on) x.run(); });
      b.classList.toggle('on', x.on);
      b.setAttribute('aria-pressed', String(x.on));
      g.append(b);
    }
    return row(label, g);
  };
  // a corner cabinet (#944): its fronts, its size along each wall, which wall a blind one stands along, and its end of the run
  const lead = run.floorRow.length ? run.floorRow : run.wallRow, corners = lead.filter((x) => isCorner(x.unit));
  const cornerRows = (): HTMLElement[] => {
    const fronts = cornerKind(v), base = u.unit === 'base_corner', all = CORNER_SIZES[base ? 'base' : 'wall'], [long, short] = [Math.max(u.w, u.d), Math.min(u.w, u.d)];
    const out = [buttons(t('Fronts'), (Object.keys(all) as CornerKind[]).map((k) => ({ text: t(CORNER_LABELS[k]), act: `corner-${k}`, on: k === fronts, run: () => turn({ op: 'kitchen.set', id: s.uid, corner: k }) }))),
      buttons(t('Size|corner cabinet'), [...all[fronts]!].sort((a, b) => a[0] - b[0]).map(([a, b]) => ({ text: `${cm(a)} × ${cm(b)}`, act: `size-${cm(a)}`, on: Math.abs(a - long) < 0.0005 && Math.abs(b - short) < 0.0005, run: () => turn({ op: 'kitchen.set', id: s.uid, w: a }) })))];
    if (fronts === 'blind') out.push(buttons(t('Stands along'), (['left', 'right'] as const).map((x) => ({ text: x === 'left' ? t('Left wall') : t('Right wall'), act: `long-${x}`, on: (x === 'left') === (u.w >= u.d), run: () => turn({ op: 'kitchen.set', id: s.uid, long: x }) }))));
    if (base && corners.length === 1 && lead.length > 1) {
      // which side of the longer leg it is at; the other button takes it, and what is past it, to the other end
      const onLeg = (k: number) => lead.filter((x) => x.leg === k && x !== u).length, right = onLeg(0) >= onLeg(1);
      out.push(buttons(t('End of the run'), (['left', 'right'] as const).map((x) => ({ text: x === 'left' ? t('Left') : t('Right'), act: `side-${x}`, on: (x === 'right') === right, run: () => turn({ op: 'kitchen.corner', id: s.uid, side: x }) }))));
    }
    return out;
  };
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
  if (isCorner(u.unit) && rowOf(u.unit) === 'floor') remove.title = t('Take the corner cabinet away: the cabinets stand in one straight row again');
  remove.classList.add('danger');

  const where = el('span', 'ro', t('{n} of {of}, {row}', { n: pos + 1, of: units.length, row: rowOf(u.unit) === 'floor' ? t('floor row') : t('wall row') }) + (corners.length && !isCorner(u.unit) ? ` · ${t('wall {n} of {of}|kitchen run', { n: u.leg + 1, of: corners.length + 1 })}` : ''));
  where.id = 'kitchen-run-place';
  const turnAt = (side: 'left' | 'right') => button(side === 'left' ? t('+ Corner left') : t('+ Corner right'), `corner-at-${side}`, () => turn({ op: 'kitchen.corner', run: run.name, floor: run.floor, side }),
    t('Put a corner cabinet at this end of the run: the cabinets added after it go along the next wall, under one worktop'));
  const turns = corners.length < 2 && run.floorRow.length ? (['left', 'right'] as const).filter((x) => !isCorner((x === 'left' ? lead[0]! : lead[lead.length - 1]!).unit)).map(turnAt) : [];
  const corner = isCorner(u.unit);
  const actions = (...b: HTMLElement[]) => { const a = el('div', 'actions kitchen-actions'); a.append(...b); return a; };
  add(t('Kitchen run') + ` · ${run.name}`,
    row(t('Kind'), kind),
    ...(corner ? cornerRows() : [row(t('Width'), seg), row(t('Other width'), unit, typed.nodes.at(-1)!)]),
    row(t('Place|in a row'), where),
    actions(...(corner ? [] : [left, right]), addLeft, addRight, ...turns),
    actions(remove));
  add(t('Parts list'), ...partsRows(ed, run, row));
}

/** What the run consists of: its length, the worktop and plinth, the cabinets counted and what is off. */
function partsRows(ed: Editor, run: KitchenRun, row: Row): HTMLElement[] {
  const parts = kitchenParts(ed.raw, run);
  const figure = (id: string, label: string, text: string) => { const e = el('span', 'ro', text); e.id = id; return row(label, e); };
  const along = (legs: number[]) => legs.map((x) => showLength(x)).join(' × ');
  const pieces = (list: Stretch[]) => (list.length > 1 ? ` (${t('{n} pieces|parts', { n: list.length })}: ${list.map((x) => (x.legs ? along(x.legs) : showLength(x.length))).join(' + ')})`
    : list[0]?.legs ? ` (${t('one piece, {n} along the walls', { n: along(list[0].legs) })})` : '');
  const list = el('ul', 'kitchen-parts');
  list.id = 'kitchen-parts';
  for (const c of parts.counts) {
    const one = isCorner(c.unit) ? parts.cabinets.find((x) => x.unit === c.unit && Math.abs(x.w - c.w) < 0.0005) : undefined;
    const li = el('li', '', `${c.n} × ${unitLabel(c.unit)} · ${one ? `${cm(one.w)} × ${cm(one.d)}` : cm(c.w)} cm`);
    li.dataset.unit = c.unit;
    list.append(li);
  }
  for (const c of parts.cutouts) {
    const li = el('li', '', t('Cut-out for the {what} · {w} × {d} cm, its middle {n} from the left end', { what: c.kind === 'sink' ? t('sink|cut-out') : t('hob|cut-out'), w: cm(c.w), d: cm(c.d), n: showLength(c.middle) })
      + (parts.legs.length > 1 ? ` (${t('wall {n}|kitchen run', { n: c.leg + 1 })})` : ''));
    li.dataset.cut = c.kind;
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
    figure('kitchen-run-length', t('Length'), parts.legs.length > 1 ? parts.legs.map((x) => showLength(x)).join(' + ') : showLength(parts.length)),
    parts.wallLength ? figure('kitchen-run-wall-length', t('Wall cabinets'), showLength(parts.wallLength)) : null,
    figure('kitchen-run-worktop', t('Worktop'), parts.worktopLength ? showLength(parts.worktopLength) + pieces(parts.worktop) : t('None')),
    figure('kitchen-run-plinth', t('Plinth'), parts.plinthLength ? showLength(parts.plinthLength) + pieces(parts.plinth) : t('None')),
    list,
    odd ? el('div', 'sub', odd === 1 ? t('1 cabinet is not a standard width.') : t('{n} cabinets are not a standard width.', { n: odd }), 'kitchenNote') : null,
    parts.tight.some((x) => x.why === 'cutout') ? el('div', 'err', t('A sink or hob is too close to the inner corner of the worktop.'), 'kitchenNote') : null,
    parts.tight.some((x) => x.why === 'handle') ? el('div', 'err', t('Doors and drawers beside the corner cabinet would hit its handles: make it wider.'), 'kitchenNote') : null,
    offLine ? el('div', 'err', t('Some cabinets are out of line with the run.'), 'kitchenNote') : null,
    (() => { const a = el('div', 'actions kitchen-actions'); a.append(...(offLine ? [lineUp] : []), copy); return a; })(),
  ];
  return out.filter((x): x is HTMLElement => !!x);
}

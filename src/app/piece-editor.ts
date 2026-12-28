// "Edit piece…" (#856): a piece of furniture opened in a window of its own, seen in 3D from every side, and changed
// part by part: shape, size, place, turn, rounding, material, the other side and copies. Beside "Create with AI"
// (ai-furniture.ts), without AI and without YAML. The window works on a copy; Save is one undo step in the house.
// Opening it from the house is piece-open.ts, the 3D view piece-editor-view.ts, the changes themselves are pure
// (core/piece-parts.ts, core/piece-save.ts).
import { fieldLength, showLength, displayUnits } from '../core/display-units.ts';
import { MODEL_LIMITS, type ModelPart, type ModelRole, type ModelSpec, type P3, type SpecMaterial } from '../core/model-spec.ts';
import { parseModelSpec } from '../core/model-spec-parse.ts';
import { lookOf, type Loss } from '../core/piece-from-item.ts';
import { asShape, copiesOf, finished, full, mm, movedBy, newPart, painted, partPlace, partSize, ROLE_LOOK, roundMost, separated, solidsOf, withCopies, withMirror, withPlace, withSize, withTurn, type Bounds, type Full, type NewShape } from '../core/piece-parts.ts';
import { buildModel, modelProblems } from '../geom/model-build.ts';
import { Materials } from '../geom/materials.ts';
import { askYes } from './ask-dialog.ts';
import { numberField, type Field, type NumberRule } from './controls.ts';
import type { Editor } from './editor.ts';
import { nextText, stepSize, type StepKind } from './field-step.ts';
import { icon } from './icons.ts';
import { msg, t, tn } from './i18n.ts';
import { materialField } from './materials-library.ts';
import { h } from './panel.ts';
import { PieceView, type Drag, type Side } from './piece-editor-view.ts';
import { written } from './shortcuts.ts';

export interface PieceResult {
  spec: ModelSpec;
  /** which of the first parts each part was, or null for a new one */
  from: (number | null)[];
  /** the piece is not as it was opened */
  changed: boolean;
  /** for the one thing only, though more are alike */
  alone: boolean;
  /** also in My furniture */
  keep: boolean;
}
export interface PieceTask {
  spec: ModelSpec;
  /** how many things in the house are alike, the opened one counted; asked about when more than one */
  alike: number;
  /** a model of the house is changed, not one of its things: there is no "this one only" */
  whole?: boolean;
  /** said above the parts */
  notes: string[];
  loses: Loss[];
  /** the thing's own colours are shown, over the model's */
  painted?: boolean;
  /** offer to keep it in My furniture; `known`: it is there already and is changed */
  keep?: 'new' | 'known';
  /** Save: null when it went through, else why not */
  save(r: PieceResult): string | null | Promise<string | null>;
}

const ROLES: [ModelRole, string][] = [
  ['frame', msg('Wood or paint')], ['frame_dark', msg('Wood, the darker tone')], ['fabric', msg('Fabric')], ['fabric_dark', msg('Fabric, the darker tone')], ['soft', msg('Bedding or porcelain')],
  ['metal', msg('Metal')], ['soft_metal', msg('Painted metal')], ['dark', msg('Dark metal or plastic')], ['glass', msg('Glass')], ['plant', msg('Plant')], ['lamp', msg('Lamp')],
];
const SHAPES: Record<ModelPart['shape'], string> = { box: msg('Box'), cylinder: msg('Cylinder'), ellipsoid: msg('Ball'), turned: msg('Turned part'), panel: msg('Panel') };
const LOSSES: Record<Loss, string> = {
  options: msg('Saved here, it is a piece of its own: the choices for this type in Properties (such as units, doors or roof) no longer change it.'),
  component: msg('Saved here, it no longer follows its component.'),
  screen: msg('Saved here, its screen no longer lights up while it plays.'),
  pattern: msg('A pattern on it, such as tiles or boards, is drawn as a plain colour.'),
};
const FULL: Record<Full, () => string> = {
  parts: () => t('A piece can have {n} parts at most.', { n: MODEL_LIMITS.parts }),
  solids: () => t('A piece can have {n} parts at most when mirrored parts and copies are counted.', { n: MODEL_LIMITS.solids }),
  materials: () => t('A piece can have {n} materials at most. Use one that another part has.', { n: MODEL_LIMITS.materials }),
};
/** The side in the pictures is seen from the front: to the right there is towards -x in the piece. */
const RIGHT = -1;

interface State { spec: ModelSpec; from: (number | null)[]; sel: number }
const boundsOf = (spec: ModelSpec): Bounds => buildModel(spec).bounds()!;
/** What a part is called: its shape and its number in the list. */
export const partName = (p: ModelPart, i: number): string => `${t(SHAPES[p.shape])} ${i + 1}`;

export const pieceEditorOpen = (): boolean => !!document.querySelector('dialog.piece-editor[open]');

export function openPieceEditor(ed: Editor, task: PieceTask): void {
  if (pieceEditorOpen()) return;
  const back = document.activeElement as HTMLElement | null;
  const first = task.spec, wasBounds = boundsOf(first);
  let steps: State[] = [{ spec: structuredClone(first), from: first.parts.map((_, i) => i), sel: 0 }], at = 0;
  let live: ModelSpec | null = null;                               // while something is dragged
  let group = '', groupAt = 0, busy = false, allAlike = false;
  const now = () => steps[at]!;
  const sel = () => now().spec.parts[now().sel];

  // --- the window -------------------------------------------------------------------------------------------------
  const btn = (label: string, run: () => void, attrs: Record<string, string> = {}, ic = '') => {
    const b = h('button', { type: 'button', ...attrs }, ...(ic ? [icon(ic)] : []), ...(label ? [h('span', {}, label)] : [])) as HTMLButtonElement;
    b.onclick = run;
    return b;
  };
  const undo = btn('', () => travel(-1), { class: 'ghost', 'aria-label': t('Undo'), title: `${t('Undo')} (${written('Mod+Z')})`, 'data-pe': 'undo' }, 'undo');
  const redo = btn('', () => travel(1), { class: 'ghost', 'aria-label': t('Redo'), title: `${t('Redo')} (${written('Shift+Mod+Z')})`, 'data-pe': 'redo' }, 'redo');
  const close = btn('×', () => void leave(), { class: 'ghost pe-close', 'aria-label': t('Close') });
  const name = h('input', { type: 'text', id: 'pe-name', maxlength: String(MODEL_LIMITS.name), 'aria-label': t('Name') }) as HTMLInputElement;
  const size = h('p', { class: 'pe-size', 'data-pe': 'size' });
  const stage = h('div', { class: 'pe-stage' });
  const views = h('div', { class: 'pe-views', role: 'group', 'aria-label': t('See it from') },
    ...([['corner', msg('Whole piece')], ['front', msg('Front|of a piece')], ['side', msg('Side|of a piece')], ['top', msg('Top|of a piece')]] as [Side, string][]).map(([id, label]) => btn(t(label), () => view?.look(id), { 'data-look': id })));
  const list = h('div', { class: 'pe-list', role: 'listbox', 'aria-label': t('Parts'), tabindex: '-1' });
  const count = h('span', { class: 'muted', 'data-pe': 'count' });
  const add = h('div', { class: 'pe-add', role: 'group', 'aria-label': t('Add a part') },
    ...(['box', 'cylinder', 'ellipsoid'] as NewShape[]).map((s) => btn(t(SHAPES[s]), () => addPart(s), { 'data-add': s }, 'plus')));
  const copy = btn(t('Duplicate'), () => duplicate(), { 'data-pe': 'duplicate', title: written('Mod+D') });
  const remove = btn(t('Delete'), () => deletePart(), { 'data-pe': 'delete', title: written('Del') }, 'trash');
  const fields = h('div', { class: 'pe-fields' });
  const error = h('p', { class: 'pe-error', role: 'alert' });
  const hint = h('p', { class: 'pe-hint muted', role: 'status' });
  const notes = h('div', { class: 'pe-notes' });
  const who = h('fieldset', { class: 'pe-who' });
  const keep = h('input', { type: 'checkbox', id: 'pe-keep' }) as HTMLInputElement;
  const keepRow = h('label', { class: 'pe-keep', for: 'pe-keep' }, keep, h('span', {}, task.keep === 'known' ? t('Also change it in My furniture') : t('Also keep it in My furniture')));
  keepRow.hidden = !task.keep;
  const cancel = btn(t('Cancel'), () => void leave(), { 'data-pe': 'cancel' });
  const save = btn(t('Save'), () => void store(), { class: 'primary', 'data-pe': 'save' });
  const parts = h('section', { class: 'pe-parts', 'aria-label': t('Parts') }, h('div', { class: 'pe-h' }, h('h4', {}, t('Parts')), count), list, add, h('div', { class: 'pe-acts' }, copy, remove));
  const dialog = h('dialog', { class: 'piece-editor', 'aria-labelledby': 'pe-title' },
    h('header', { class: 'pe-head' }, h('h3', { id: 'pe-title' }, t('Edit piece')), name, undo, redo, close),
    h('div', { class: 'pe-body' }, h('div', { class: 'pe-see' }, stage, views, size), h('div', { class: 'pe-side' }, notes, parts, fields)),
    h('footer', { class: 'pe-foot' }, who, keepRow, hint, error, h('div', { class: 'pe-end' }, cancel, save))) as HTMLDialogElement;

  let view: PieceView | null = null;
  try {
    view = new PieceView({
      pick: (part) => select(part ?? -1),
      drag: (d, done, fine) => dragged(d, done, fine),
      dropDrag: () => { live = null; draw(); },
    });
    stage.append(view.el);
  } catch { stage.textContent = t('No 3D picture here'); }

  name.value = first.name;
  notes.append(...task.notes.map((x) => h('p', {}, x)), ...task.loses.map((x) => h('p', { 'data-loses': x }, t(LOSSES[x]))));
  if (task.alike > 1 && !task.whole) {
    const choice = (value: string, label: string, on: boolean) => {
      const r = h('input', { type: 'radio', name: 'pe-who', value }) as HTMLInputElement;
      r.checked = on;
      r.onchange = () => { allAlike = value === 'all'; say(); };
      return h('label', {}, r, h('span', {}, label));
    };
    who.append(h('legend', {}, tn(task.alike, 'There is {n} of these in the house', 'There are {n} of these in the house')), choice('one', t('Change this one only'), true), choice('all', t('Change all {n}', { n: task.alike }), false));
  } else if (task.whole) who.append(h('p', {}, task.alike ? tn(task.alike, 'This changes the {n} in the house drawn with it.', 'This changes all {n} in the house drawn with it.') : t('Nothing in the house is drawn with it now.')));
  else who.hidden = true;

  // --- changing it ------------------------------------------------------------------------------------------------
  /** One step. `same`: steps of the same gesture (a held arrow key) are one. False, and said, when it cannot be. */
  function commit(spec: ModelSpec, o: { sel?: number; from?: (number | null)[]; same?: string } = {}): boolean {
    const why = full(spec.parts), r = why ? null : parseModelSpec(spec);
    if (why || !r!.ok) { error.textContent = why ? FULL[why]() : t('That does not work: {why}', { why: (r as { problems: string[] }).problems[0] ?? '' }); live = null; draw(); return false; }
    error.textContent = '';
    live = null;
    const next: State = { spec, from: o.from ?? now().from, sel: o.sel ?? now().sel };
    if (JSON.stringify(next.spec) !== JSON.stringify(now().spec)) {
      const joins = !!o.same && o.same === group && Date.now() - groupAt < 900 && at > 0;
      steps = [...steps.slice(0, joins ? at : at + 1), next];
      at = steps.length - 1;
      group = o.same ?? '';
      groupAt = Date.now();
    } else steps[at] = next;
    draw();
    return true;
  }
  function travel(by: 1 | -1): void {
    if (!steps[at + by]) return;
    at += by;
    group = '';
    live = null;
    error.textContent = '';
    draw();
  }
  function select(i: number): void {
    steps[at] = { ...now(), sel: i };
    group = '';
    error.textContent = '';
    draw();
  }
  const withPart = (p: ModelPart, spec = now().spec): ModelSpec => ({ ...spec, parts: spec.parts.map((x, i) => (i === now().sel ? p : x)) });
  /** Change the selected part. */
  const change = (fn: (p: ModelPart) => ModelPart, same?: string): boolean => { const p = sel(); return !!p && commit(withPart(fn(p)), { same }); };

  function append(more: ModelPart[]): void {
    const s = now();
    if (commit({ ...s.spec, parts: [...s.spec.parts, ...more] }, { from: [...s.from, ...more.map(() => null)], sel: s.spec.parts.length })) list.querySelector<HTMLElement>('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }
  const addPart = (shape: NewShape) => append([newPart(now().spec, shape, sel()?.material)]);
  /** A copy beside the part, to the right of it as seen from the front. */
  function duplicate(): void {
    const p = sel();
    if (p) append([movedBy(structuredClone(p), [RIGHT * mm(Math.min(0.3, partSize(p)[0] + 0.02)), 0, 0])]);
  }
  function deletePart(): void {
    const s = now();
    if (!sel()) return;
    if (s.spec.parts.length === 1) { error.textContent = t('A piece needs at least one part.'); return; }
    const parts = s.spec.parts.filter((_, i) => i !== s.sel), used = new Set(parts.map((p) => p.material)), gone = sel()!.material;
    const materials = Object.fromEntries(Object.entries(s.spec.materials).filter(([k]) => used.has(k) || k !== gone));
    commit({ ...s.spec, parts, materials }, { from: s.from.filter((_, i) => i !== s.sel), sel: Math.min(s.sel, parts.length - 1) });
  }
  /** The mirrored and repeated copies as parts that can each be changed. The part itself stays where it is in the list. */
  function separate(): void {
    const s = now(), p = sel();
    if (!p) return;
    const [one, ...others] = separated(p);
    commit({ ...s.spec, parts: [...s.spec.parts.map((x, i) => (i === s.sel ? one! : x)), ...others] }, { from: [...s.from, ...others.map(() => null)] });
  }

  function dragged(d: Drag, done: boolean, fine: boolean): void {
    const p = sel();
    if (!p) return;
    const unit = stepSize('length', displayUnits(), { fine }), snap = (v: number) => Math.round(v / unit) * unit;
    let q: ModelPart;
    if (d.kind === 'move') {
      const by = d.by.map(snap) as P3, low = partPlace(p)[2];
      if (d.by[2]) by[2] = Math.max(by[2], Math.min(0, -low));     // the floor stops it
      q = movedBy(p, by);
    } else q = withSize(p, d.axis, Math.max(0.005, partSize(p)[d.axis] + snap(d.by)), d.keep);
    if (done) return void commit(withPart(q));
    live = withPart(q);
    draw(false);
  }

  /** Give the part, or every part in its colour, another look. */
  let forAll = false;
  function paint(look: Partial<SpecMaterial>, same?: string): boolean {
    const p = sel(), spec = now().spec;
    if (!p) return false;
    const which = forAll ? spec.parts.flatMap((x, i) => (x.material === p.material ? [i] : [])) : [now().sel];
    const next = painted(spec, which, { ...spec.materials[p.material]!, ...look });
    if (!next) { error.textContent = FULL.materials(); draw(); return false; }
    return commit(next, { same });
  }

  // --- the fields of the selected part ----------------------------------------------------------------------------
  let shown = '', updates: (() => void)[] = [];
  const row = (label: string, ...nodes: Node[]) => h('div', { class: 'pe-row' }, h('span', { class: 'pe-label' }, label), h('div', { class: 'pe-vals' }, ...nodes));
  function num(id: string, label: string, short: string, get: (p: ModelPart) => number, set: (p: ModelPart, v: number) => ModelPart, rule: NumberRule): HTMLElement {
    const value = () => { const p = part(); return p ? String(Math.round(get(p) * 1e4) / 1e4) : ''; };
    const f: Field = numberField({ id: `pe-${id}`, label, value: value(), required: true, size: 6, ...rule,
      commit: (v) => (change((p) => set(p, v!), stepping === id ? id : undefined) ? undefined : { message: '', revert: true }) });
    updates.push(() => { const v = value(), text = rule.unit === 'm' && displayUnits() !== 'm' ? fieldLength(Number(v)) : v; if (f.input.value !== text) f.set(v); });
    return h('span', { class: 'pe-num' }, h('label', { for: `pe-${id}` }, short), ...f.nodes);
  }
  const select_ = (id: string, label: string, options: [string, string][], get: (p: ModelPart) => string, set: (v: string) => void) => {
    const s = h('select', { id: `pe-${id}`, 'aria-label': label }, ...options.map(([v, l]) => h('option', { value: v }, l))) as HTMLSelectElement;
    s.onchange = () => set(s.value);
    const show = () => { const p = part(); if (p) s.value = get(p); };
    show();
    updates.push(show);
    return s;
  };
  const part = (): ModelPart | undefined => (live ?? now().spec).parts[now().sel];
  let stepping = '';

  function drawFields(): void {
    const p = part();
    // rebuilt only when other fields are needed; else the values are changed in place, so the keyboard stays where it is
    const kind = p ? [now().sel, p.shape, !!p.repeat, copiesOf(p)].join() : 'none';
    if (kind === shown) return void updates.forEach((f) => f());
    const had = fields.contains(document.activeElement) ? document.activeElement!.id : '';
    shown = kind;
    updates = [];
    if (!p) { fields.replaceChildren(h('p', { class: 'muted' }, t('Click a part in the picture or in the list to change it.'))); return; }
    const M = { unit: 'm', min: 0.001, max: MODEL_LIMITS.max }, P = { unit: 'm', min: -MODEL_LIMITS.max, max: MODEL_LIMITS.max };
    const outline = p.shape === 'turned' || p.shape === 'panel';
    const shape = outline ? h('span', {}, t(SHAPES[p.shape])) : select_('shape', t('Shape'), (['box', 'cylinder', 'ellipsoid'] as const).map((s) => [s, t(SHAPES[s])]), (x) => x.shape, (v) => change((x) => asShape(x, v as NewShape)));
    const material = () => now().spec.materials[sel()!.material]!;
    const colour = h('input', { type: 'color', id: 'pe-colour', 'aria-label': t('Colour') }) as HTMLInputElement;
    colour.oninput = () => paint({ color: colour.value }, 'colour');
    const showColour = () => { if (sel() && colour.value !== material().color) colour.value = material().color; };
    showColour();
    updates.push(showColour);
    const role = select_('role', t('What it is'), ROLES.map(([k, l]) => [k, t(l)]), () => material().role, (v) => paint({ role: v as ModelRole, ...ROLE_LOOK[v as ModelRole] }));
    const like = materialField(ed, { id: 'pe-like', label: t('As a material of the house'), value: '', placeholder: t('As a material of the house'), commit: (ref) => {
      if (!ref) return;
      const look = lookOf(new Materials(ed.raw?.materials ?? {}, true).get(ref));
      if (!paint(look)) return { message: '', revert: true };
      queueMicrotask(() => like.set(''));
    } });
    const every = h('input', { type: 'checkbox', id: 'pe-every' }) as HTMLInputElement;
    every.checked = forAll;
    every.onchange = () => { forAll = every.checked; };
    const everyWords = h('span', {}), everyRow = h('label', { class: 'pe-every' }, every, everyWords);
    const showEvery = () => { const own = sel()?.material, n = now().spec.parts.filter((x) => x.material === own).length; everyRow.hidden = n < 2; everyWords.textContent = t('Change it on all {n} parts that have it', { n }); };
    showEvery();
    updates.push(showEvery);
    const step = (k: 0 | 1 | 2, sign = 1) => [(x: ModelPart) => sign * (x.repeat?.step[k] ?? 0), (x: ModelPart, v: number) => withCopies(x, x.repeat!.count, x.repeat!.step.map((s, i) => (i === k ? sign * v : s)) as P3)] as const;
    fields.replaceChildren(h('h4', {}, partName(p, now().sel)), row(t('Shape'), shape),
      ...(outline ? [h('p', { class: 'muted pe-small' }, t('The outline of this part cannot be drawn anew here. Its size, place, turn and material can be changed.'))] : []),
      row(t('Size'), num('w', t('Width'), t('W|width'), (x) => partSize(x)[0], (x, v) => withSize(x, 0, v), M), num('d', t('Depth'), t('D|depth'), (x) => partSize(x)[1], (x, v) => withSize(x, 1, v), M), num('h', t('Height'), t('H|height'), (x) => partSize(x)[2], (x, v) => withSize(x, 2, v), M)),
      row(t('Place'), num('x', t('To the right of the middle, seen from the front'), t('Right|from the middle'), (x) => RIGHT * partPlace(x)[0], (x, v) => withPlace(x, 0, RIGHT * v), P),
        num('y', t('Forward from the middle'), t('Forward|from the middle'), (x) => partPlace(x)[1], (x, v) => withPlace(x, 1, v), P), num('z', t('Above the floor'), t('Up|from the floor'), (x) => partPlace(x)[2], (x, v) => withPlace(x, 2, v), P)),
      row(t('Turned'), num('rz', t('Turned, seen from above'), t('Round'), (x) => x.rot?.[2] ?? 0, (x, v) => withTurn(x, 2, v), { unit: '°' }), num('rx', t('Leaning forward'), t('Forward|leaning'), (x) => -(x.rot?.[0] ?? 0) + 0, (x, v) => withTurn(x, 0, -v), { unit: '°' }),
        num('ry', t('Leaning to the right'), t('Right|leaning'), (x) => -(x.rot?.[1] ?? 0) + 0, (x, v) => withTurn(x, 1, -v), { unit: '°' })),
      ...(p.shape === 'box' ? [row(t('Rounded edges'), num('round', t('Rounded edges'), t('Radius'), (x) => (x.shape === 'box' ? x.round ?? 0 : 0), rounded, { unit: 'm', min: 0, max: MODEL_LIMITS.max / 2 }))] : []),
      ...(p.shape === 'cylinder' ? [row(t('Top|of a part'), num('top', t('Width of the top, per cent of the bottom'), t('Width'), (x) => (x.shape === 'cylinder' ? (x.top ?? 1) * 100 : 100), topped, { unit: '%', min: 0, max: 400 }))] : []),
      row(t('Material'), colour, role, ...like.nodes), everyRow,
      row(t('Also on'), select_('mirror', t('Also on the other side'), [['', t('Only here')], ['x', t('Left and right')], ['y', t('Front and back')], ['xy', t('All four corners')]], (x) => x.mirror ?? '', (v) => change((x) => withMirror(x, v as '' | 'x' | 'y' | 'xy')))),
      row(t('Copies'), num('count', t('How many in a row'), t('In a row'), (x) => x.repeat?.count ?? 1, (x, v) => withCopies(x, Math.round(v), x.repeat?.step ?? [RIGHT * mm(partSize(x)[0] + 0.1), 0, 0]), { min: 1, max: MODEL_LIMITS.solids }),
        ...(p.repeat ? [num('sx', t('To the right, from one to the next'), t('Right|from the middle'), ...step(0, RIGHT), P), num('sy', t('Forward, from one to the next'), t('Forward|from the middle'), ...step(1), P), num('sz', t('Up, from one to the next'), t('Up|from the floor'), ...step(2), P)] : [])),
      ...(copiesOf(p) > 1 ? [btn(t('Make the {n} into separate parts', { n: copiesOf(p) }), separate, { 'data-pe': 'separate', class: 'pe-wide' })] : []));
    if (had) document.getElementById(had)?.focus({ preventScroll: true });
  }
  const rounded = (p: ModelPart, v: number): ModelPart => {
    if (p.shape !== 'box') return p;
    const { round: _, ...rest } = p, r = Math.min(mm(v), roundMost(p));
    return r > 0 ? { ...rest, round: r } : rest;
  };
  const topped = (p: ModelPart, v: number): ModelPart => {
    if (p.shape !== 'cylinder') return p;
    const { top: _, ...rest } = p, k = mm(v / 100);
    return k === 1 ? rest : { ...rest, top: k };
  };

  // --- drawing ----------------------------------------------------------------------------------------------------
  function drawList(): void {
    const s = now(), had = list.contains(document.activeElement);
    count.textContent = t('{n} of {max}', { n: s.spec.parts.length, max: MODEL_LIMITS.parts });
    list.replaceChildren(...s.spec.parts.map((p, i) => {
      const n = copiesOf(p), chip = h('span', { class: 'swatch', 'aria-hidden': 'true' });
      chip.style.background = s.spec.materials[p.material]!.color;
      const b = btn('', () => select(i), { role: 'option', 'aria-selected': String(i === s.sel), 'data-part': String(i), tabindex: i === Math.max(0, s.sel) ? '0' : '-1' });
      b.append(chip, h('span', { class: 'pe-name' }, partName(p, i)), h('small', { class: 'muted' }, (n > 1 ? `${n} × ` : '') + partSize(p).map((v) => showLength(v, (m) => String(mm(m)))).join(' × ')));
      return b;
    }));
    if (had) list.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true });
  }
  function draw(all = true): void {
    const spec = live ?? now().spec;
    try { view?.show(spec, now().sel); } catch (e) { error.textContent = (e as Error).message; }
    drawFields();
    const b = boundsOf(spec);
    size.textContent = [0, 1, 2].map((k) => showLength(mm(b.max[k]! - b.min[k]!), (m) => `${mm(m)} m`)).join(' × ') + ' (' + t('width × depth × height') + ')';
    if (!all) return;
    drawList();
    undo.disabled = at === 0;
    redo.disabled = at === steps.length - 1;
    remove.disabled = copy.disabled = !sel();
    const room = MODEL_LIMITS.parts - spec.parts.length;
    for (const x of add.querySelectorAll('button')) x.disabled = room <= 0;
    copy.disabled ||= room <= 0;
    say();
  }
  /** What is worth knowing before saving: near a limit, a part in the air or under the floor. */
  function say(): void {
    const spec = now().spec, out: string[] = [], room = MODEL_LIMITS.parts - spec.parts.length;
    if (room <= 5) out.push(room > 0 ? tn(room, 'Room for {n} more part.', 'Room for {n} more parts.') : FULL.parts());
    if (MODEL_LIMITS.solids - solidsOf(spec.parts) <= 40 && room > 5) out.push(FULL.solids());
    for (const m of modelProblems({ ...spec, size: spanOf(spec) })) {
      const [, n] = /^part (\d+) /.exec(m) ?? [], p = n ? partName(spec.parts[Number(n) - 1]!, Number(n) - 1) : '';
      if (/below the floor/.test(m)) out.push(t('{part} goes below the floor.', { part: p }));
      else if (/floats/.test(m)) out.push(t('{part} touches nothing.', { part: p }));
      if (out.length > 2) break;
    }
    if (allAlike && task.painted && result().changed) out.push(t('The colours shown here are given to all of them. Those with colours of their own keep them.'));
    hint.textContent = out.join(' ');
  }
  const spanOf = (spec: ModelSpec): P3 => { const b = boundsOf(spec); return [0, 1, 2].map((k) => Math.max(MODEL_LIMITS.min, b.max[k]! - b.min[k]!)) as P3; };

  // --- leaving ----------------------------------------------------------------------------------------------------
  function result(): PieceResult {
    const s = now(), called = name.value.trim() || first.name;
    const spec = finished(first, wasBounds, { ...s.spec, name: called }, boundsOf(s.spec));
    const extra = spec.parts.length - s.from.length;               // halves of mirrored parts that were moved aside
    return { spec, from: [...s.from, ...Array.from({ length: extra }, () => null)], changed: JSON.stringify(spec) !== JSON.stringify(first), alone: !allAlike && !task.whole, keep: keep.checked && !!task.keep };
  }
  async function store(): Promise<void> {
    if (busy) return;
    (document.activeElement as HTMLElement | null)?.blur();        // a value still being typed counts
    if (dialog.querySelector('[aria-invalid=true]')) { dialog.querySelector<HTMLElement>('[aria-invalid=true]')!.focus(); return; }
    const r = result(), ok = parseModelSpec(r.spec), why = full(r.spec.parts);
    if (why) return void (error.textContent = FULL[why]());
    if (!ok.ok) return void (error.textContent = t('That does not work: {why}', { why: ok.problems[0] ?? '' }));
    busy = save.disabled = true;
    try {
      const refused = await task.save({ ...r, spec: ok.spec });
      if (refused) error.textContent = refused; else dialog.close();
    } finally { busy = save.disabled = false; }
  }
  async function leave(): Promise<void> {
    if (busy || (result().changed && !await askYes(t('Close without saving the changes to the piece?'), t('Close'), true))) return;
    dialog.close();
  }

  // --- the keyboard -----------------------------------------------------------------------------------------------
  // Arrow keys step a number field, as in Properties (field-step.ts); a held key is one undo step.
  fields.addEventListener('keydown', (e) => {
    const input = e.target as HTMLInputElement, kind = input.dataset?.step as StepKind | undefined;
    if (!kind || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.ctrlKey || e.metaKey) return;
    const limit = (v?: string) => (v === undefined ? undefined : Number(v));
    const next = nextText({ text: input.value, kind, dir: e.key === 'ArrowUp' ? 1 : -1, mods: { big: e.shiftKey, fine: e.altKey }, min: limit(input.dataset.min), max: limit(input.dataset.max) });
    e.preventDefault();
    if (next === null || next === input.value) return;
    input.value = next;
    stepping = input.id.slice(3);
    try { input.dispatchEvent(new Event('change', { bubbles: true })); } finally { stepping = ''; }
  });
  list.addEventListener('keydown', (e) => {
    const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0, n = now().spec.parts.length;
    const to = by ? Math.min(n - 1, Math.max(0, now().sel + by)) : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    select(to);
    list.querySelector<HTMLElement>('[aria-selected=true]')?.focus();
  });
  view?.canvas.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || !sel()) return;
    const d = stepSize('length', displayUnits(), { big: e.shiftKey, fine: e.altKey }), { right, away } = view!.ways();
    const way: P3 | null = e.key === 'ArrowRight' ? right : e.key === 'ArrowLeft' ? (right.map((v) => -v) as P3) : e.key === 'ArrowUp' ? away : e.key === 'ArrowDown' ? (away.map((v) => -v) as P3) : e.key === 'PageUp' ? [0, 0, 1] : e.key === 'PageDown' ? [0, 0, -1] : null;
    if (!way) return;
    e.preventDefault();
    change((p) => movedBy(p, way.map((v, k) => (k === 2 && v < 0 ? Math.max(-d, Math.min(0, -partPlace(p)[2])) : v * d)) as P3), 'nudge');
  });
  dialog.addEventListener('keydown', (e) => {
    e.stopPropagation();                                           // the editor's own shortcuts stay out of it
    const typing = e.target instanceof HTMLInputElement && e.target.type === 'text', key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (key === 'z' || key === 'y')) {
      if (typing && (e.target as HTMLInputElement) === name) return;   // the name's own undo
      e.preventDefault();
      travel(key === 'y' || e.shiftKey ? 1 : -1);
    } else if ((e.ctrlKey || e.metaKey) && key === 'd' && !typing) { e.preventDefault(); duplicate(); }
    else if ((e.ctrlKey || e.metaKey) && key === 's') { e.preventDefault(); void store(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && (list.contains(e.target as Node) || e.target === view?.canvas)) { e.preventDefault(); deletePart(); }
    else if (e.key === 'Enter' && e.target === name) { e.preventDefault(); name.blur(); }
  });
  dialog.addEventListener('keyup', (e) => e.stopPropagation());
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); if (e.target === dialog && !view?.escape()) void leave(); });
  dialog.addEventListener('close', (e) => {
    if (e.target !== dialog) return;
    view?.dispose();
    dialog.remove();
    // the button that opened it may have been drawn anew meanwhile
    const to = back?.isConnected && back !== document.body ? back : document.querySelector<HTMLElement>('[data-act=edit-piece]') ?? ed.vp.renderer.domElement;
    to.focus({ preventScroll: true });
  });
  document.body.append(dialog);
  dialog.showModal();
  draw();
  (view?.canvas ?? list.querySelector<HTMLElement>('[tabindex="0"]'))?.focus({ preventScroll: true });
}
